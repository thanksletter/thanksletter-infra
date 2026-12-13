import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { ServiceEnvironmentSpec, ServiceSpec } from "./spec";

const FARGATE = "FARGATE";
const AWSVPC = "awsvpc";
const LINUX = "LINUX";
const X86_64 = "X86_64";
const TCP_PROTOCOL = "tcp";
const HTTP_PROTOCOL = "HTTP";
const HTTPS_PORT = 443;
const ANY_IPV4 = "0.0.0.0/0";
const IP_TARGET = "ip";
const FORWARD_ACTION = "forward";
const HEALTHY_STATUS = "200";
const HEALTH_CHECK = { interval: 30, timeout: 5, healthyThreshold: 2, unhealthyThreshold: 3 };
const DEREGISTRATION_DELAY_SECONDS = 30;
const HEALTH_CHECK_GRACE_PERIOD_SECONDS = 60;
const DEPLOYMENT_PERCENT = { minimumHealthy: 100, maximum: 200 };
const LOG_DRIVER = "awslogs";
const PORT_VARIABLE = "PORT";
const LOG_GROUP_PREFIX = "/ecs/";
const ECS_TASKS_SERVICE = "ecs-tasks.amazonaws.com";
const EXECUTION_POLICY_ARN = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy";
const PROPAGATE_FROM_SERVICE = "SERVICE";
const IGNORED_SERVICE_CHANGES = ["taskDefinition"];

export interface ExecutionRoleTrustPolicyDocument {
  Version: "2012-10-17";
  Statement: {
    Effect: "Allow";
    Principal: { Service: string };
    Action: "sts:AssumeRole";
  }[];
}

export interface PortMapping {
  containerPort: number;
  protocol: typeof TCP_PROTOCOL;
}

export interface EnvironmentVariable {
  name: string;
  value: string;
}

export interface ContainerDefinition {
  name: string;
  image: string;
  essential: true;
  portMappings: PortMapping[];
  environment: EnvironmentVariable[];
  logConfiguration: {
    logDriver: typeof LOG_DRIVER;
    options: { "awslogs-group": string; "awslogs-region": string; "awslogs-stream-prefix": string };
  };
}

export function executionRolePolicyDocument(): ExecutionRoleTrustPolicyDocument {
  return {
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { Service: ECS_TASKS_SERVICE }, Action: "sts:AssumeRole" }],
  };
}

export function logGroupName(serviceName: string): string {
  return `${LOG_GROUP_PREFIX}${serviceName}`;
}

export interface OriginVerify {
  header: string;
  token: pulumi.Input<string>;
}

export interface FargateServiceArgs
  extends Omit<ServiceSpec, "repository" | "loadBalancer" | "subnetGroup" | "environments">,
    ServiceEnvironmentSpec {
  serviceName: string;
  containerName: string;
  region: string;
  clusterArn: pulumi.Input<string>;
  vpcId: pulumi.Input<string>;
  subnetIds: pulumi.Input<string>[];
  loadBalancerSecurityGroupId: pulumi.Input<string>;
  listenerArn: pulumi.Input<string>;
  repositoryUrl: pulumi.Input<string>;
  initialImageTag: string;
  containerPort: pulumi.Input<number>;
  originVerify: OriginVerify | null;
}

export class FargateService extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:containerService:FargateService";

  readonly logGroup: aws.cloudwatch.LogGroup;
  readonly executionRole: aws.iam.Role;
  readonly executionPolicyAttachment: aws.iam.RolePolicyAttachment;
  readonly securityGroup: aws.ec2.SecurityGroup;
  readonly ingressRule: aws.vpc.SecurityGroupIngressRule;
  readonly egressRule: aws.vpc.SecurityGroupEgressRule;
  readonly taskDefinition: aws.ecs.TaskDefinition;
  readonly targetGroup: aws.lb.TargetGroup;
  readonly listenerRule: aws.lb.ListenerRule;
  readonly service: aws.ecs.Service;
  readonly serviceName: pulumi.Output<string>;
  readonly serviceArn: pulumi.Output<string>;
  readonly taskDefinitionFamily: pulumi.Output<string>;
  readonly executionRoleArn: pulumi.Output<string>;

  constructor(name: string, args: FargateServiceArgs, opts?: pulumi.ComponentResourceOptions) {
    super(FargateService.TYPE, name, {}, opts);
    const child = { parent: this };
    const protectedChild = { parent: this, protect: args.protect };

    this.logGroup = new aws.cloudwatch.LogGroup(
      `${name}-logs`,
      {
        name: logGroupName(args.serviceName),
        retentionInDays: args.logRetentionDays,
        tags: { Name: args.serviceName },
      },
      protectedChild,
    );

    this.executionRole = new aws.iam.Role(
      `${name}-execution`,
      {
        assumeRolePolicy: JSON.stringify(executionRolePolicyDocument()),
        tags: { Name: `${args.serviceName}-execution` },
      },
      child,
    );
    this.executionPolicyAttachment = new aws.iam.RolePolicyAttachment(
      `${name}-execution-policy`,
      { role: this.executionRole.name, policyArn: EXECUTION_POLICY_ARN },
      child,
    );

    this.securityGroup = new aws.ec2.SecurityGroup(
      `${name}-sg`,
      {
        vpcId: args.vpcId,
        description: `${args.serviceName} tasks`,
        tags: { Name: `${args.serviceName}-sg` },
      },
      child,
    );
    this.ingressRule = new aws.vpc.SecurityGroupIngressRule(
      `${name}-sg-in-lb`,
      {
        securityGroupId: this.securityGroup.id,
        referencedSecurityGroupId: args.loadBalancerSecurityGroupId,
        ipProtocol: TCP_PROTOCOL,
        fromPort: args.containerPort,
        toPort: args.containerPort,
      },
      child,
    );
    this.egressRule = new aws.vpc.SecurityGroupEgressRule(
      `${name}-sg-out-https`,
      {
        securityGroupId: this.securityGroup.id,
        ipProtocol: TCP_PROTOCOL,
        fromPort: HTTPS_PORT,
        toPort: HTTPS_PORT,
        cidrIpv4: ANY_IPV4,
      },
      child,
    );

    const containerDefinitions = pulumi.all([args.repositoryUrl, args.containerPort]).apply(([repositoryUrl, port]) => {
      const container: ContainerDefinition = {
        name: args.containerName,
        image: `${repositoryUrl}:${args.initialImageTag}`,
        essential: true,
        portMappings: [{ containerPort: port, protocol: TCP_PROTOCOL }],
        environment: [{ name: PORT_VARIABLE, value: String(port) }],
        logConfiguration: {
          logDriver: LOG_DRIVER,
          options: {
            "awslogs-group": logGroupName(args.serviceName),
            "awslogs-region": args.region,
            "awslogs-stream-prefix": args.containerName,
          },
        },
      };
      return JSON.stringify([container]);
    });

    this.taskDefinition = new aws.ecs.TaskDefinition(
      `${name}-task`,
      {
        family: args.serviceName,
        requiresCompatibilities: [FARGATE],
        networkMode: AWSVPC,
        cpu: String(args.cpu),
        memory: String(args.memory),
        runtimePlatform: { operatingSystemFamily: LINUX, cpuArchitecture: X86_64 },
        executionRoleArn: this.executionRole.arn,
        containerDefinitions,
        tags: { Name: args.serviceName },
      },
      { parent: this, dependsOn: [this.logGroup] },
    );

    this.targetGroup = new aws.lb.TargetGroup(
      `${name}-tg`,
      {
        vpcId: args.vpcId,
        targetType: IP_TARGET,
        port: args.containerPort,
        protocol: HTTP_PROTOCOL,
        deregistrationDelay: DEREGISTRATION_DELAY_SECONDS,
        healthCheck: {
          path: args.healthCheckPath,
          matcher: HEALTHY_STATUS,
          interval: HEALTH_CHECK.interval,
          timeout: HEALTH_CHECK.timeout,
          healthyThreshold: HEALTH_CHECK.healthyThreshold,
          unhealthyThreshold: HEALTH_CHECK.unhealthyThreshold,
        },
        tags: { Name: `${args.serviceName}-tg` },
      },
      child,
    );

    this.listenerRule = new aws.lb.ListenerRule(
      `${name}-rule`,
      {
        listenerArn: args.listenerArn,
        priority: args.listenerPriority,
        conditions: [
          { hostHeader: { values: args.hosts } },
          ...(args.originVerify === null
            ? []
            : [{ httpHeader: { httpHeaderName: args.originVerify.header, values: [args.originVerify.token] } }]),
        ],
        actions: [{ type: FORWARD_ACTION, targetGroupArn: this.targetGroup.arn }],
        tags: { Name: `${args.serviceName}-rule` },
      },
      child,
    );

    this.service = new aws.ecs.Service(
      name,
      {
        name: args.serviceName,
        cluster: args.clusterArn,
        taskDefinition: this.taskDefinition.arn,
        desiredCount: args.desiredCount,
        launchType: FARGATE,
        networkConfiguration: {
          subnets: args.subnetIds,
          securityGroups: [this.securityGroup.id],
          assignPublicIp: false,
        },
        loadBalancers: [
          {
            targetGroupArn: this.targetGroup.arn,
            containerName: args.containerName,
            containerPort: args.containerPort,
          },
        ],
        healthCheckGracePeriodSeconds: HEALTH_CHECK_GRACE_PERIOD_SECONDS,
        deploymentCircuitBreaker: { enable: true, rollback: true },
        deploymentMinimumHealthyPercent: DEPLOYMENT_PERCENT.minimumHealthy,
        deploymentMaximumPercent: DEPLOYMENT_PERCENT.maximum,
        propagateTags: PROPAGATE_FROM_SERVICE,
        tags: { Name: args.serviceName },
      },
      {
        parent: this,
        protect: args.protect,
        dependsOn: [this.listenerRule, this.executionPolicyAttachment],
        ignoreChanges: IGNORED_SERVICE_CHANGES,
      },
    );

    this.serviceName = this.service.name;
    this.serviceArn = this.service.arn;
    this.taskDefinitionFamily = this.taskDefinition.family;
    this.executionRoleArn = this.executionRole.arn;
    this.registerOutputs({
      serviceName: this.serviceName,
      serviceArn: this.serviceArn,
      taskDefinitionFamily: this.taskDefinitionFamily,
      executionRoleArn: this.executionRoleArn,
    });
  }
}

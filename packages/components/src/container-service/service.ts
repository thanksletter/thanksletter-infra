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
const HEALTH_CHECK = { interval: 20, timeout: 5, healthyThreshold: 2, unhealthyThreshold: 3 };
const DEREGISTRATION_DELAY_SECONDS = 30;
const HEALTH_CHECK_GRACE_PERIOD_SECONDS = 180;
const DEPLOYMENT_PERCENT = { minimumHealthy: 100, maximum: 200 };
const LOG_DRIVER = "awslogs";
const PORT_VARIABLE = "PORT";
const LOG_GROUP_PREFIX = "/ecs/";
const ECS_TASKS_SERVICE = "ecs-tasks.amazonaws.com";
const EXECUTION_POLICY_ARN = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy";
const PROPAGATE_FROM_SERVICE = "SERVICE";
const IGNORED_SERVICE_CHANGES = ["taskDefinition"];
const IGNORED_BLUE_GREEN_SERVICE_CHANGES = ["taskDefinition", "loadBalancers"];
const IGNORED_BLUE_GREEN_RULE_CHANGES = ["actions"];
const BLUE_GREEN = "blueGreen";
const BLUE_GREEN_STRATEGY = "BLUE_GREEN";
const TARGET_GROUP_NAME_LIMIT = 32;
const PRODUCTION_WEIGHT = 100;
const STANDBY_WEIGHT = 0;
const ECS_SERVICE = "ecs.amazonaws.com";
const INFRASTRUCTURE_POLICY_ARN = "arn:aws:iam::aws:policy/AmazonECSInfrastructureRolePolicyForLoadBalancers";
const SECRET_RECOVERY_DAYS = 30;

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

export interface SecretVariable {
  name: string;
  valueFrom: string;
}

export interface ContainerDefinition {
  name: string;
  image: string;
  essential: true;
  portMappings: PortMapping[];
  environment: EnvironmentVariable[];
  secrets: SecretVariable[];
  logConfiguration: {
    logDriver: typeof LOG_DRIVER;
    options: { "awslogs-group": string; "awslogs-region": string; "awslogs-stream-prefix": string };
  };
}

export function executionRolePolicyDocument(): ExecutionRoleTrustPolicyDocument {
  return trustPolicyDocument(ECS_TASKS_SERVICE);
}

export function infrastructureRolePolicyDocument(): ExecutionRoleTrustPolicyDocument {
  return trustPolicyDocument(ECS_SERVICE);
}

function trustPolicyDocument(service: string): ExecutionRoleTrustPolicyDocument {
  return {
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { Service: service }, Action: "sts:AssumeRole" }],
  };
}

export interface SecretReadPolicyDocument {
  Version: "2012-10-17";
  Statement: { Effect: "Allow"; Action: string[]; Resource: string[] }[];
}

export function secretReadPolicyDocument(secretArns: string[]): SecretReadPolicyDocument {
  return {
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Action: ["secretsmanager:GetSecretValue"], Resource: secretArns }],
  };
}

export function secretVariableValueFrom(secretArn: string, name: string): string {
  return `${secretArn}:${name}::`;
}

export interface BucketAccessPolicyDocument {
  Version: "2012-10-17";
  Statement: { Effect: "Allow"; Action: string[]; Resource: string[] }[];
}

export function bucketAccessPolicyDocument(bucketArns: string[]): BucketAccessPolicyDocument {
  return {
    Version: "2012-10-17",
    Statement: [
      { Effect: "Allow", Action: ["s3:ListBucket"], Resource: bucketArns },
      {
        Effect: "Allow",
        Action: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
        Resource: bucketArns.map((arn) => `${arn}/*`),
      },
    ],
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
  environmentVariables: pulumi.Input<Record<string, string>>;
  secretArnVariables: Record<string, pulumi.Input<string>>;
  redeployTriggers: Record<string, pulumi.Input<string>>;
  bucketArns: pulumi.Input<string>[];
}

export class FargateService extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:containerService:FargateService";

  readonly securityGroupId: pulumi.Output<string>;
  readonly serviceName: pulumi.Output<string>;
  readonly serviceArn: pulumi.Output<string>;
  readonly taskDefinitionFamily: pulumi.Output<string>;
  readonly executionRoleArn: pulumi.Output<string>;
  readonly taskRoleArn: pulumi.Output<string>;
  readonly variablesSecretArn: pulumi.Output<string> | null;
  readonly targetGroupArns: pulumi.Output<string>[];

  constructor(name: string, args: FargateServiceArgs, opts?: pulumi.ComponentResourceOptions) {
    if (args.deploymentStrategy === BLUE_GREEN && `${args.serviceName}-tg2`.length > TARGET_GROUP_NAME_LIMIT) {
      throw new Error(`${args.serviceName} 서비스 이름이 길어 대상 그룹 이름 제한(${TARGET_GROUP_NAME_LIMIT}자)을 넘습니다.`);
    }
    super(FargateService.TYPE, name, {}, opts);
    const child = { parent: this };
    const protectedChild = { parent: this, protect: args.protect };

    const logGroup = new aws.cloudwatch.LogGroup(
      `${name}-logs`,
      {
        name: logGroupName(args.serviceName),
        retentionInDays: args.logRetentionDays,
        tags: { Name: args.serviceName },
      },
      protectedChild,
    );

    const executionRole = new aws.iam.Role(
      `${name}-execution`,
      {
        assumeRolePolicy: JSON.stringify(executionRolePolicyDocument()),
        tags: { Name: `${args.serviceName}-execution` },
      },
      child,
    );
    const executionPolicyAttachment = new aws.iam.RolePolicyAttachment(
      `${name}-execution-policy`,
      { role: executionRole.name, policyArn: EXECUTION_POLICY_ARN },
      child,
    );

    const taskRole = new aws.iam.Role(
      `${name}-task-role`,
      {
        assumeRolePolicy: JSON.stringify(executionRolePolicyDocument()),
        tags: { Name: `${args.serviceName}-task` },
      },
      child,
    );
    const taskPolicies =
      args.bucketArns.length === 0
        ? []
        : [
            new aws.iam.RolePolicy(
              `${name}-task-buckets`,
              {
                role: taskRole.name,
                policy: pulumi.all(args.bucketArns).apply((arns) => JSON.stringify(bucketAccessPolicyDocument(arns))),
              },
              child,
            ),
          ];

    const variablesSecret =
      args.secretVariables.length === 0
        ? null
        : new aws.secretsmanager.Secret(
            `${name}-variables`,
            {
              name: `${args.serviceName}-variables`,
              description: `${args.serviceName} 비밀 환경 변수 (${args.secretVariables.join(", ")})`,
              recoveryWindowInDays: SECRET_RECOVERY_DAYS,
              tags: { Name: `${args.serviceName}-variables` },
            },
            protectedChild,
          );
    const secretSources = [
      ...Object.entries(args.secretArnVariables).map(
        ([variable, secretArn]) => [variable, pulumi.output(secretArn), null] as const,
      ),
      ...(variablesSecret === null
        ? []
        : args.secretVariables.map((variable) => [variable, variablesSecret.arn, variable] as const)),
    ];
    const secretVariables = pulumi.all(
      secretSources.map(([variable, secretArn, key]) =>
        secretArn.apply(
          (arn): SecretVariable => ({ name: variable, valueFrom: key === null ? arn : secretVariableValueFrom(arn, key) }),
        ),
      ),
    );
    const secretPolicies =
      secretSources.length === 0
        ? []
        : [
            new aws.iam.RolePolicy(
              `${name}-execution-secrets`,
              {
                role: executionRole.name,
                policy: pulumi
                  .all(secretSources.map(([, secretArn]) => secretArn))
                  .apply((arns) => JSON.stringify(secretReadPolicyDocument([...new Set(arns)]))),
              },
              child,
            ),
          ];

    const securityGroup = new aws.ec2.SecurityGroup(
      `${name}-sg`,
      {
        vpcId: args.vpcId,
        description: `${args.serviceName} tasks`,
        tags: { Name: `${args.serviceName}-sg` },
      },
      child,
    );
    new aws.vpc.SecurityGroupIngressRule(
      `${name}-sg-in-lb`,
      {
        securityGroupId: securityGroup.id,
        referencedSecurityGroupId: args.loadBalancerSecurityGroupId,
        ipProtocol: TCP_PROTOCOL,
        fromPort: args.containerPort,
        toPort: args.containerPort,
      },
      child,
    );
    new aws.vpc.SecurityGroupEgressRule(
      `${name}-sg-out-https`,
      {
        securityGroupId: securityGroup.id,
        ipProtocol: TCP_PROTOCOL,
        fromPort: HTTPS_PORT,
        toPort: HTTPS_PORT,
        cidrIpv4: ANY_IPV4,
      },
      child,
    );

    const containerDefinitions = pulumi
      .all([args.repositoryUrl, args.containerPort, args.environmentVariables, secretVariables])
      .apply(([repositoryUrl, port, variables, secrets]) => {
        const container: ContainerDefinition = {
          name: args.containerName,
          image: `${repositoryUrl}:${args.initialImageTag}`,
          essential: true,
          portMappings: [{ containerPort: port, protocol: TCP_PROTOCOL }],
          environment: [
            { name: PORT_VARIABLE, value: String(port) },
            ...Object.entries(variables).map(([variableName, value]) => ({ name: variableName, value })),
          ],
          secrets,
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

    const taskDefinition = new aws.ecs.TaskDefinition(
      `${name}-task`,
      {
        family: args.serviceName,
        requiresCompatibilities: [FARGATE],
        networkMode: AWSVPC,
        cpu: String(args.cpu),
        memory: String(args.memory),
        runtimePlatform: { operatingSystemFamily: LINUX, cpuArchitecture: X86_64 },
        executionRoleArn: executionRole.arn,
        taskRoleArn: taskRole.arn,
        containerDefinitions,
        tags: { Name: args.serviceName },
      },
      { parent: this, dependsOn: [logGroup, ...secretPolicies, ...taskPolicies] },
    );

    const blueGreen = args.deploymentStrategy === BLUE_GREEN;
    const targetGroupArgs: aws.lb.TargetGroupArgs = {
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
    };
    const targetGroup = new aws.lb.TargetGroup(
      `${name}-tg`,
      { ...targetGroupArgs, tags: { Name: `${args.serviceName}-tg` } },
      child,
    );
    const standbyTargetGroup = blueGreen
      ? new aws.lb.TargetGroup(
          `${name}-tg2`,
          { ...targetGroupArgs, name: `${args.serviceName}-tg2`, tags: { Name: `${args.serviceName}-tg2` } },
          child,
        )
      : null;

    const listenerRule = new aws.lb.ListenerRule(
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
        actions: [
          standbyTargetGroup === null
            ? { type: FORWARD_ACTION, targetGroupArn: targetGroup.arn }
            : {
                type: FORWARD_ACTION,
                forward: {
                  targetGroups: [
                    { arn: targetGroup.arn, weight: PRODUCTION_WEIGHT },
                    { arn: standbyTargetGroup.arn, weight: STANDBY_WEIGHT },
                  ],
                },
              },
        ],
        tags: { Name: `${args.serviceName}-rule` },
      },
      { parent: this, ignoreChanges: blueGreen ? IGNORED_BLUE_GREEN_RULE_CHANGES : [] },
    );

    const infrastructureRole = blueGreen
      ? new aws.iam.Role(
          `${name}-infrastructure`,
          {
            assumeRolePolicy: JSON.stringify(infrastructureRolePolicyDocument()),
            tags: { Name: `${args.serviceName}-infrastructure` },
          },
          child,
        )
      : null;
    const infrastructurePolicyAttachment =
      infrastructureRole === null
        ? null
        : new aws.iam.RolePolicyAttachment(
            `${name}-infrastructure-policy`,
            { role: infrastructureRole.name, policyArn: INFRASTRUCTURE_POLICY_ARN },
            child,
          );

    const service = new aws.ecs.Service(
      name,
      {
        name: args.serviceName,
        cluster: args.clusterArn,
        taskDefinition: taskDefinition.arn,
        desiredCount: args.desiredCount,
        launchType: FARGATE,
        networkConfiguration: {
          subnets: args.subnetIds,
          securityGroups: [securityGroup.id],
          assignPublicIp: false,
        },
        loadBalancers: [
          {
            targetGroupArn: targetGroup.arn,
            containerName: args.containerName,
            containerPort: args.containerPort,
            advancedConfiguration:
              standbyTargetGroup === null || infrastructureRole === null
                ? undefined
                : {
                    alternateTargetGroupArn: standbyTargetGroup.arn,
                    productionListenerRule: listenerRule.arn,
                    roleArn: infrastructureRole.arn,
                  },
          },
        ],
        deploymentConfiguration: blueGreen
          ? { strategy: BLUE_GREEN_STRATEGY, bakeTimeInMinutes: String(args.bakeTimeMinutes) }
          : undefined,
        healthCheckGracePeriodSeconds: HEALTH_CHECK_GRACE_PERIOD_SECONDS,
        deploymentCircuitBreaker: { enable: true, rollback: true },
        deploymentMinimumHealthyPercent: DEPLOYMENT_PERCENT.minimumHealthy,
        deploymentMaximumPercent: DEPLOYMENT_PERCENT.maximum,
        propagateTags: PROPAGATE_FROM_SERVICE,
        forceNewDeployment: Object.keys(args.redeployTriggers).length > 0,
        triggers: args.redeployTriggers,
        tags: { Name: args.serviceName },
      },
      {
        parent: this,
        protect: args.protect,
        dependsOn: [
          listenerRule,
          executionPolicyAttachment,
          ...(infrastructurePolicyAttachment === null ? [] : [infrastructurePolicyAttachment]),
        ],
        ignoreChanges: blueGreen ? IGNORED_BLUE_GREEN_SERVICE_CHANGES : IGNORED_SERVICE_CHANGES,
      },
    );

    this.securityGroupId = securityGroup.id;
    this.serviceName = service.name;
    this.serviceArn = service.arn;
    this.taskDefinitionFamily = taskDefinition.family;
    this.executionRoleArn = executionRole.arn;
    this.taskRoleArn = taskRole.arn;
    this.variablesSecretArn = variablesSecret === null ? null : variablesSecret.arn;
    this.targetGroupArns = [targetGroup.arn, ...(standbyTargetGroup === null ? [] : [standbyTargetGroup.arn])];
    this.registerOutputs({
      securityGroupId: this.securityGroupId,
      serviceName: this.serviceName,
      serviceArn: this.serviceArn,
      taskDefinitionFamily: this.taskDefinitionFamily,
      executionRoleArn: this.executionRoleArn,
    });
  }
}

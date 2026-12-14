import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { Env } from "../env";
import type { MemoryInstanceSpec, MemorySecretSpec, MemorySpec } from "./spec";
import { memoryUserData } from "./user-data";

const TCP_PROTOCOL = "tcp";
const HTTPS_PORT = 443;
const ANY_IPV4 = "0.0.0.0/0";
const EC2_SERVICE = "ec2.amazonaws.com";
const SSM_POLICY_ARN = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore";
const LOG_GROUP_PREFIX = "/ec2/";
const VOLUME_TYPE = "gp3";
const REQUIRED_TOKENS = "required";
const ENABLED = "enabled";
const IMDS_HOP_LIMIT = 1;
const STANDARD_CPU_CREDITS = "standard";
const DEFAULT_AUTO_RECOVERY = "default";
const STOP_ON_SHUTDOWN = "stop";
const SECRET_RECOVERY_DAYS = 30;
const IGNORED_INSTANCE_CHANGES = ["ami"];
const ANY_RESOURCE = "*";

export interface InstanceRoleTrustPolicyDocument {
  Version: "2012-10-17";
  Statement: {
    Effect: "Allow";
    Principal: { Service: string };
    Action: "sts:AssumeRole";
  }[];
}

export interface MemoryPolicyStatement {
  Effect: "Allow";
  Action: string[];
  Resource: string | string[];
}

export interface MemoryPolicyDocument {
  Version: "2012-10-17";
  Statement: MemoryPolicyStatement[];
}

export function instanceRoleTrustPolicyDocument(): InstanceRoleTrustPolicyDocument {
  return {
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { Service: EC2_SERVICE }, Action: "sts:AssumeRole" }],
  };
}

export function memoryPolicyDocument(secretArns: string[], logGroupArn: string): MemoryPolicyDocument {
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Action: [
          "secretsmanager:GetSecretValue",
          "secretsmanager:ListSecretVersionIds",
          "secretsmanager:PutSecretValue",
        ],
        Resource: secretArns,
      },
      { Effect: "Allow", Action: ["secretsmanager:GetRandomPassword"], Resource: ANY_RESOURCE },
      {
        Effect: "Allow",
        Action: ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"],
        Resource: [logGroupArn, `${logGroupArn}:*`],
      },
    ],
  };
}

export function memoryLogGroupName(name: string): string {
  return `${LOG_GROUP_PREFIX}${name}`;
}

export function requireMemoryInstance(settings: MemorySecretSpec, env: Env): MemoryInstanceSpec {
  const instance = settings.environments[env];
  if (instance === undefined) {
    throw new Error(`${env} 환경의 Redis 설정이 없습니다.`);
  }
  return instance;
}

export interface MemoryClientRules {
  ingress: aws.vpc.SecurityGroupIngressRule;
  egress: aws.vpc.SecurityGroupEgressRule;
}

export interface MemoryServerArgs extends Omit<MemorySpec, "subnetGroup" | "az" | "clients"> {
  name: string;
  region: string;
  amiId: pulumi.Input<string>;
  vpcId: pulumi.Input<string>;
  subnetId: pulumi.Input<string>;
  settings: pulumi.Input<MemorySecretSpec>;
}

export class MemoryServer extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:memory:MemoryServer";

  readonly instance: aws.ec2.Instance;
  readonly role: aws.iam.Role;
  readonly policy: aws.iam.RolePolicy;
  readonly secrets: Partial<Record<Env, aws.secretsmanager.Secret>>;
  readonly securityGroupId: pulumi.Output<string>;
  readonly endpoint: pulumi.Output<string>;
  readonly secretArns: Partial<Record<Env, pulumi.Output<string>>>;
  private readonly resourceName: string;
  private readonly settings: pulumi.Output<MemorySecretSpec>;

  constructor(name: string, args: MemoryServerArgs, opts?: pulumi.ComponentResourceOptions) {
    super(MemoryServer.TYPE, name, {}, opts);
    const child = { parent: this };
    const settings = pulumi.secret(pulumi.output(args.settings));
    this.resourceName = name;
    this.settings = settings;
    const protectedChild = { parent: this, protect: args.protect };

    const logGroup = new aws.cloudwatch.LogGroup(
      `${name}-logs`,
      {
        name: memoryLogGroupName(args.name),
        retentionInDays: args.logRetentionDays,
        tags: { Name: args.name },
      },
      protectedChild,
    );

    const secrets = args.environments.map(
      (env) =>
        [
          env,
          new aws.secretsmanager.Secret(
            `${name}-${env}-password`,
            {
              name: `${args.name}-${env}-password`,
              description: `${args.name} ${env} 접속 비밀번호`,
              recoveryWindowInDays: SECRET_RECOVERY_DAYS,
              tags: { Name: `${args.name}-${env}-password` },
            },
            protectedChild,
          ),
        ] as const,
    );
    this.secrets = Object.fromEntries(secrets);
    const secretArns = pulumi.all(secrets.map(([, secret]) => secret.arn));

    this.role = new aws.iam.Role(
      `${name}-role`,
      {
        assumeRolePolicy: JSON.stringify(instanceRoleTrustPolicyDocument()),
        tags: { Name: `${args.name}-role` },
      },
      child,
    );
    const ssmAttachment = new aws.iam.RolePolicyAttachment(
      `${name}-ssm`,
      { role: this.role.name, policyArn: SSM_POLICY_ARN },
      child,
    );
    this.policy = new aws.iam.RolePolicy(
      `${name}-policy`,
      {
        role: this.role.name,
        policy: pulumi
          .all([secretArns, logGroup.arn])
          .apply(([arns, logGroupArn]) => JSON.stringify(memoryPolicyDocument(arns, logGroupArn))),
      },
      child,
    );
    const instanceProfile = new aws.iam.InstanceProfile(
      `${name}-profile`,
      { role: this.role.name, tags: { Name: `${args.name}-profile` } },
      child,
    );

    const securityGroup = new aws.ec2.SecurityGroup(
      `${name}-sg`,
      {
        vpcId: args.vpcId,
        description: `${args.name} memory`,
        tags: { Name: `${args.name}-sg` },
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
    const userData = pulumi.all([secretArns, settings]).apply(([arns, value]) =>
      memoryUserData({
        region: args.region,
        logGroupName: memoryLogGroupName(args.name),
        swapMb: value.swapMb,
        instances: args.environments.map((env, index) => ({
          ...requireMemoryInstance(value, env),
          env,
          secretArn: arns[index],
        })),
      }),
    );

    this.instance = new aws.ec2.Instance(
      name,
      {
        ami: args.amiId,
        instanceType: args.instanceType,
        subnetId: args.subnetId,
        vpcSecurityGroupIds: [securityGroup.id],
        iamInstanceProfile: instanceProfile.name,
        associatePublicIpAddress: false,
        userData,
        userDataReplaceOnChange: false,
        metadataOptions: {
          httpEndpoint: ENABLED,
          httpTokens: REQUIRED_TOKENS,
          httpPutResponseHopLimit: IMDS_HOP_LIMIT,
        },
        rootBlockDevice: {
          volumeType: VOLUME_TYPE,
          volumeSize: args.volumeSize,
          encrypted: true,
          deleteOnTermination: !args.protect,
          tags: { Name: args.name },
        },
        creditSpecification: { cpuCredits: STANDARD_CPU_CREDITS },
        maintenanceOptions: { autoRecovery: DEFAULT_AUTO_RECOVERY },
        instanceInitiatedShutdownBehavior: STOP_ON_SHUTDOWN,
        disableApiTermination: args.protect,
        monitoring: false,
        tags: { Name: args.name },
      },
      {
        parent: this,
        protect: args.protect,
        ignoreChanges: IGNORED_INSTANCE_CHANGES,
        dependsOn: [ssmAttachment, this.policy, logGroup],
      },
    );

    this.securityGroupId = securityGroup.id;
    this.endpoint = this.instance.privateIp;
    this.secretArns = Object.fromEntries(secrets.map(([env, secret]) => [env, secret.arn]));
    this.registerOutputs({
      securityGroupId: this.securityGroupId,
      endpoint: this.endpoint,
      secretArns: this.secretArns,
    });
  }

  port(env: Env): pulumi.Output<number> {
    return this.settings.apply((value) => requireMemoryInstance(value, env).port);
  }

  allowClient(env: Env, client: string, clientSecurityGroupId: pulumi.Input<string>): MemoryClientRules {
    const port = this.port(env);
    const child = { parent: this };
    const ingress = new aws.vpc.SecurityGroupIngressRule(
      `${this.resourceName}-${env}-sg-in-${client}`,
      {
        securityGroupId: this.securityGroupId,
        referencedSecurityGroupId: clientSecurityGroupId,
        ipProtocol: TCP_PROTOCOL,
        fromPort: port,
        toPort: port,
      },
      child,
    );
    const egress = new aws.vpc.SecurityGroupEgressRule(
      `${this.resourceName}-${env}-out-${client}`,
      {
        securityGroupId: clientSecurityGroupId,
        referencedSecurityGroupId: this.securityGroupId,
        ipProtocol: TCP_PROTOCOL,
        fromPort: port,
        toPort: port,
      },
      child,
    );
    return { ingress, egress };
  }
}

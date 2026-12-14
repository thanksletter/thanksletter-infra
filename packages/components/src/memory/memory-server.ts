import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { MemorySecretSpec, MemorySpec } from "./spec";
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

export function memoryPolicyDocument(secretArn: string, logGroupArn: string): MemoryPolicyDocument {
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
        Resource: secretArn,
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

export interface MemoryServerArgs extends Omit<MemorySpec, "subnetGroup" | "az" | "clients"> {
  name: string;
  region: string;
  amiId: pulumi.Input<string>;
  vpcId: pulumi.Input<string>;
  subnetId: pulumi.Input<string>;
  clientSecurityGroupIds: pulumi.Input<string>[];
  settings: pulumi.Input<MemorySecretSpec>;
}

export class MemoryServer extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:memory:MemoryServer";

  readonly instance: aws.ec2.Instance;
  readonly role: aws.iam.Role;
  readonly policy: aws.iam.RolePolicy;
  readonly secret: aws.secretsmanager.Secret;
  readonly securityGroupId: pulumi.Output<string>;
  readonly endpoint: pulumi.Output<string>;
  readonly secretArn: pulumi.Output<string>;

  constructor(name: string, args: MemoryServerArgs, opts?: pulumi.ComponentResourceOptions) {
    super(MemoryServer.TYPE, name, {}, opts);
    const child = { parent: this };
    const settings = pulumi.secret(pulumi.output(args.settings));
    const port = settings.apply((value) => value.port);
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

    this.secret = new aws.secretsmanager.Secret(
      `${name}-password`,
      {
        name: `${args.name}-password`,
        description: `${args.name} 접속 비밀번호`,
        recoveryWindowInDays: SECRET_RECOVERY_DAYS,
        tags: { Name: `${args.name}-password` },
      },
      protectedChild,
    );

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
          .all([this.secret.arn, logGroup.arn])
          .apply(([secretArn, logGroupArn]) => JSON.stringify(memoryPolicyDocument(secretArn, logGroupArn))),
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
    args.clientSecurityGroupIds.forEach((clientSecurityGroupId, index) => {
      new aws.vpc.SecurityGroupIngressRule(
        `${name}-sg-in-${index}`,
        {
          securityGroupId: securityGroup.id,
          referencedSecurityGroupId: clientSecurityGroupId,
          ipProtocol: TCP_PROTOCOL,
          fromPort: port,
          toPort: port,
        },
        child,
      );
      new aws.vpc.SecurityGroupEgressRule(
        `${name}-client-out-${index}`,
        {
          securityGroupId: clientSecurityGroupId,
          referencedSecurityGroupId: securityGroup.id,
          ipProtocol: TCP_PROTOCOL,
          fromPort: port,
          toPort: port,
        },
        child,
      );
    });

    const userData = pulumi.all([this.secret.arn, settings]).apply(([secretArn, value]) =>
      memoryUserData({
        region: args.region,
        secretArn,
        logGroupName: memoryLogGroupName(args.name),
        port: value.port,
        containerMemoryMb: value.containerMemoryMb,
        swapMb: value.swapMb,
        redisConfig: value.redisConfig,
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
    this.secretArn = this.secret.arn;
    this.registerOutputs({
      securityGroupId: this.securityGroupId,
      endpoint: this.endpoint,
      secretArn: this.secretArn,
    });
  }
}

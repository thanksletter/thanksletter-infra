import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import * as random from "@pulumi/random";
import type { Env } from "../env";
import type { MemoryInstanceSpec, MemorySecretSpec, MemorySpec } from "./spec";
import { memoryUserData } from "./user-data";

const TCP_PROTOCOL = "tcp";
const HTTPS_PORT = 443;
const EC2_SERVICE = "ec2.amazonaws.com";
const SSM_POLICY_ARN = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore";
const GATEWAY_ENDPOINT = "Gateway";
const INTERFACE_ENDPOINT = "Interface";
const AL2023_REPOSITORY_BUCKET_SUFFIX = "de612dc2";
export const ARTIFACT_PREFIX = "redis";
const VOLUME_TYPE = "gp3";
const REQUIRED_TOKENS = "required";
const ENABLED = "enabled";
const IMDS_HOP_LIMIT = 1;
const STANDARD_CPU_CREDITS = "standard";
const DEFAULT_AUTO_RECOVERY = "default";
const STOP_ON_SHUTDOWN = "stop";
const SECRET_RECOVERY_DAYS = 30;
const PASSWORD_LENGTH = 40;
const DEFAULT_PASSWORD_VERSION = 1;
const IGNORED_INSTANCE_CHANGES = ["ami"];
const SECURE_STRING = "SecureString";

export interface MemoryConnection {
  host: string;
  port: number;
}

export function connectionParameterName(name: string, env: Env): string {
  return `/${name}/${env}/connection`;
}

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

export interface S3EndpointPolicyDocument {
  Version: "2012-10-17";
  Statement: { Effect: "Allow"; Principal: "*"; Action: string[]; Resource: string[] }[];
}

export function al2023RepositoryBucketArn(region: string): string {
  return `arn:aws:s3:::al2023-repos-${region}-${AL2023_REPOSITORY_BUCKET_SUFFIX}`;
}

export function s3EndpointPolicyDocument(region: string, artifactBucketArn: string): S3EndpointPolicyDocument {
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: "*",
        Action: ["s3:GetObject"],
        Resource: [`${al2023RepositoryBucketArn(region)}/*`, `${artifactBucketArn}/${ARTIFACT_PREFIX}/*`],
      },
    ],
  };
}

export function memoryPolicyDocument(secretArns: string[], artifactBucketArn: string): MemoryPolicyDocument {
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Action: ["secretsmanager:GetSecretValue"],
        Resource: secretArns,
      },
      { Effect: "Allow", Action: ["s3:GetObject"], Resource: [`${artifactBucketArn}/${ARTIFACT_PREFIX}/*`] },
    ],
  };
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

export interface MemoryServerArgs extends Omit<MemorySpec, "subnetGroup" | "az" | "clients" | "artifactBucket"> {
  name: string;
  region: string;
  amiId: pulumi.Input<string>;
  vpcId: pulumi.Input<string>;
  subnetId: pulumi.Input<string>;
  routeTableIds: pulumi.Input<string>[];
  artifactBucketName: pulumi.Input<string>;
  artifactBucketArn: pulumi.Input<string>;
  settings: pulumi.Input<MemorySecretSpec>;
}

export class MemoryServer extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:memory:MemoryServer";

  readonly instance: aws.ec2.Instance;
  readonly role: aws.iam.Role;
  readonly policy: aws.iam.RolePolicy;
  readonly s3Endpoint: aws.ec2.VpcEndpoint;
  readonly secretsEndpoint: aws.ec2.VpcEndpoint;
  readonly secrets: Partial<Record<Env, aws.secretsmanager.Secret>>;
  readonly securityGroupId: pulumi.Output<string>;
  readonly endpoint: pulumi.Output<string>;
  readonly secretArns: Partial<Record<Env, pulumi.Output<string>>>;
  readonly secretVersionIds: Partial<Record<Env, pulumi.Output<string>>>;
  readonly connectionParameters: Partial<Record<Env, aws.ssm.Parameter>>;
  private readonly resourceName: string;
  private readonly settings: pulumi.Output<MemorySecretSpec>;

  constructor(name: string, args: MemoryServerArgs, opts?: pulumi.ComponentResourceOptions) {
    super(MemoryServer.TYPE, name, {}, opts);
    const child = { parent: this };
    const settings = pulumi.secret(pulumi.output(args.settings));
    this.resourceName = name;
    this.settings = settings;
    const protectedChild = { parent: this, protect: args.protect };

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
    const versions = secrets.map(
      ([env, secret]) =>
        [
          env,
          new aws.secretsmanager.SecretVersion(
            `${name}-${env}-password`,
            {
              secretId: secret.id,
              secretString: new random.RandomPassword(
                `${name}-${env}-password`,
                {
                  length: PASSWORD_LENGTH,
                  special: false,
                  minUpper: 1,
                  minLower: 1,
                  minNumeric: 1,
                  keepers: { version: String(args.passwordVersions[env] ?? DEFAULT_PASSWORD_VERSION) },
                },
                protectedChild,
              ).result,
            },
            protectedChild,
          ),
        ] as const,
    );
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
          .all([secretArns, args.artifactBucketArn])
          .apply(([arns, bucketArn]) => JSON.stringify(memoryPolicyDocument(arns, bucketArn))),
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
    this.s3Endpoint = new aws.ec2.VpcEndpoint(
      `${name}-s3-endpoint`,
      {
        vpcId: args.vpcId,
        serviceName: `com.amazonaws.${args.region}.s3`,
        vpcEndpointType: GATEWAY_ENDPOINT,
        routeTableIds: args.routeTableIds,
        policy: pulumi
          .output(args.artifactBucketArn)
          .apply((bucketArn) => JSON.stringify(s3EndpointPolicyDocument(args.region, bucketArn))),
        tags: { Name: `${args.name}-s3` },
      },
      child,
    );
    const endpointSecurityGroup = new aws.ec2.SecurityGroup(
      `${name}-endpoint-sg`,
      {
        vpcId: args.vpcId,
        description: `${args.name} secrets manager endpoint`,
        tags: { Name: `${args.name}-endpoint-sg` },
      },
      child,
    );
    new aws.vpc.SecurityGroupIngressRule(
      `${name}-endpoint-sg-in-memory`,
      {
        securityGroupId: endpointSecurityGroup.id,
        referencedSecurityGroupId: securityGroup.id,
        ipProtocol: TCP_PROTOCOL,
        fromPort: HTTPS_PORT,
        toPort: HTTPS_PORT,
      },
      child,
    );
    this.secretsEndpoint = new aws.ec2.VpcEndpoint(
      `${name}-secrets-endpoint`,
      {
        vpcId: args.vpcId,
        serviceName: `com.amazonaws.${args.region}.secretsmanager`,
        vpcEndpointType: INTERFACE_ENDPOINT,
        subnetIds: [args.subnetId],
        securityGroupIds: [endpointSecurityGroup.id],
        privateDnsEnabled: false,
        tags: { Name: `${args.name}-secretsmanager` },
      },
      child,
    );
    new aws.vpc.SecurityGroupEgressRule(
      `${name}-sg-out-s3`,
      {
        securityGroupId: securityGroup.id,
        ipProtocol: TCP_PROTOCOL,
        fromPort: HTTPS_PORT,
        toPort: HTTPS_PORT,
        prefixListId: this.s3Endpoint.prefixListId,
      },
      child,
    );
    new aws.vpc.SecurityGroupEgressRule(
      `${name}-sg-out-secrets`,
      {
        securityGroupId: securityGroup.id,
        ipProtocol: TCP_PROTOCOL,
        fromPort: HTTPS_PORT,
        toPort: HTTPS_PORT,
        referencedSecurityGroupId: endpointSecurityGroup.id,
      },
      child,
    );
    const secretsEndpointUrl = this.secretsEndpoint.dnsEntries.apply(
      (entries) => `https://${entries[0].dnsName}`,
    );
    const userData = pulumi
      .all([secretArns, settings, args.artifactBucketName, secretsEndpointUrl])
      .apply(([arns, value, bucketName, endpointUrl]) =>
      memoryUserData({
        region: args.region,
        artifactBucket: bucketName,
        secretsEndpointUrl: endpointUrl,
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
        dependsOn: [ssmAttachment, this.policy, this.s3Endpoint, this.secretsEndpoint, ...versions.map(([, version]) => version)],
      },
    );

    this.securityGroupId = securityGroup.id;
    this.endpoint = this.instance.privateIp;
    this.secretArns = Object.fromEntries(secrets.map(([env, secret]) => [env, secret.arn]));
    this.secretVersionIds = Object.fromEntries(versions.map(([env, version]) => [env, version.versionId]));
    this.connectionParameters = Object.fromEntries(
      args.environments.map((env) => [
        env,
        new aws.ssm.Parameter(
          `${name}-${env}-connection`,
          {
            name: connectionParameterName(args.name, env),
            description: `${args.name} ${env} 접속 주소`,
            type: SECURE_STRING,
            value: pulumi
              .all([this.endpoint, this.port(env)])
              .apply(([host, port]) => JSON.stringify({ host, port } satisfies MemoryConnection)),
            tags: { Name: `${args.name}-${env}-connection` },
          },
          child,
        ),
      ]),
    );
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

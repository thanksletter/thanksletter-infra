import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import * as random from "@pulumi/random";
import { secretReadPolicyDocument } from "../container-service";
import { instanceRoleTrustPolicyDocument } from "../memory";
import { compressUserData } from "./user-data";

const TCP_PROTOCOL = "tcp";
const HTTPS_PORT = 443;
const ANY_IPV4 = "0.0.0.0/0";
const SSM_POLICY_ARN = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore";
const VOLUME_TYPE = "gp3";
const REQUIRED_TOKENS = "required";
const ENABLED = "enabled";
const IMDS_HOP_LIMIT = 1;
const STANDARD_CPU_CREDITS = "standard";
const STOP_ON_SHUTDOWN = "stop";
const IGNORED_INSTANCE_CHANGES = ["ami"];
const SECRET_RECOVERY_DAYS = 0;
const PASSWORD_LENGTH = 40;

export interface PrivateServerArgs {
  name: string;
  amiId: pulumi.Input<string>;
  vpcId: pulumi.Input<string>;
  subnetId: pulumi.Input<string>;
  protect: boolean;
}

export interface StoredSecret {
  arn: pulumi.Output<string>;
  version: aws.secretsmanager.SecretVersion;
}

export interface PolicyStatement {
  Effect: "Allow";
  Action: string[];
  Resource: string[] | "*";
}

export interface PrivateInstanceArgs {
  instanceType: string;
  volumeSize: number;
  secrets: StoredSecret[];
  policyStatements?: PolicyStatement[];
  securityGroupId: pulumi.Input<string>;
  bootScript: pulumi.Input<string>;
}

export abstract class PrivateServer extends pulumi.ComponentResource {
  protected readonly resourceName: string;
  private readonly server: PrivateServerArgs;

  protected constructor(type: string, name: string, server: PrivateServerArgs, opts?: pulumi.ComponentResourceOptions) {
    super(type, name, {}, opts);
    this.resourceName = name;
    this.server = server;
  }

  protected allowConnection(
    names: { ingress: string; egress: string },
    clientSecurityGroupId: pulumi.Input<string>,
    serverSecurityGroupId: pulumi.Input<string>,
    port: number,
  ): void {
    new aws.vpc.SecurityGroupIngressRule(
      names.ingress,
      {
        securityGroupId: serverSecurityGroupId,
        referencedSecurityGroupId: clientSecurityGroupId,
        ipProtocol: TCP_PROTOCOL,
        fromPort: port,
        toPort: port,
      },
      { parent: this },
    );
    new aws.vpc.SecurityGroupEgressRule(
      names.egress,
      {
        securityGroupId: clientSecurityGroupId,
        referencedSecurityGroupId: serverSecurityGroupId,
        ipProtocol: TCP_PROTOCOL,
        fromPort: port,
        toPort: port,
      },
      { parent: this },
    );
  }

  protected createPassword(key: string): pulumi.Output<string> {
    return new random.RandomPassword(
      `${this.resourceName}-${key}`,
      { length: PASSWORD_LENGTH, special: false, minUpper: 1, minLower: 1, minNumeric: 1 },
      { parent: this },
    ).result;
  }

  protected createSecret(key: string, value: pulumi.Input<string>): StoredSecret {
    const secretName = `${this.server.name}-${key}`;
    const secret = new aws.secretsmanager.Secret(
      `${this.resourceName}-${key}`,
      {
        name: secretName,
        description: `${secretName} 접속 비밀번호`,
        recoveryWindowInDays: SECRET_RECOVERY_DAYS,
        tags: { Name: secretName },
      },
      { parent: this },
    );
    const version = new aws.secretsmanager.SecretVersion(
      `${this.resourceName}-${key}`,
      { secretId: secret.id, secretString: value },
      { parent: this },
    );
    return { arn: secret.arn, version };
  }

  protected createSecurityGroup(role: string): pulumi.Output<string> {
    const securityGroup = new aws.ec2.SecurityGroup(
      `${this.resourceName}-${role}-sg`,
      {
        vpcId: this.server.vpcId,
        description: `${this.server.name} ${role}`,
        tags: { Name: `${this.server.name}-${role}-sg` },
      },
      { parent: this },
    );
    new aws.vpc.SecurityGroupEgressRule(
      `${this.resourceName}-${role}-sg-out-https`,
      {
        securityGroupId: securityGroup.id,
        ipProtocol: TCP_PROTOCOL,
        fromPort: HTTPS_PORT,
        toPort: HTTPS_PORT,
        cidrIpv4: ANY_IPV4,
      },
      { parent: this },
    );
    return securityGroup.id;
  }

  protected createInstance(role: string, instance: PrivateInstanceArgs): aws.ec2.Instance {
    const name = `${this.resourceName}-${role}`;
    const tagName = `${this.server.name}-${role}`;
    const child = { parent: this };
    const iamRole = new aws.iam.Role(
      `${name}-role`,
      { assumeRolePolicy: JSON.stringify(instanceRoleTrustPolicyDocument()), tags: { Name: `${tagName}-role` } },
      child,
    );
    const ssmAttachment = new aws.iam.RolePolicyAttachment(
      `${name}-ssm`,
      { role: iamRole.name, policyArn: SSM_POLICY_ARN },
      child,
    );
    const policy = new aws.iam.RolePolicy(
      `${name}-policy`,
      {
        role: iamRole.name,
        policy: pulumi.all(instance.secrets.map(({ arn }) => arn)).apply((arns) => {
          const document = secretReadPolicyDocument(arns);
          return JSON.stringify({ ...document, Statement: [...document.Statement, ...(instance.policyStatements ?? [])] });
        }),
      },
      child,
    );
    const instanceProfile = new aws.iam.InstanceProfile(
      `${name}-profile`,
      { role: iamRole.name, tags: { Name: `${tagName}-profile` } },
      child,
    );
    return new aws.ec2.Instance(
      name,
      {
        ami: this.server.amiId,
        instanceType: instance.instanceType,
        subnetId: this.server.subnetId,
        vpcSecurityGroupIds: [instance.securityGroupId],
        iamInstanceProfile: instanceProfile.name,
        associatePublicIpAddress: false,
        userDataBase64: pulumi.output(instance.bootScript).apply(compressUserData),
        userDataReplaceOnChange: true,
        metadataOptions: {
          httpEndpoint: ENABLED,
          httpTokens: REQUIRED_TOKENS,
          httpPutResponseHopLimit: IMDS_HOP_LIMIT,
        },
        rootBlockDevice: {
          volumeType: VOLUME_TYPE,
          volumeSize: instance.volumeSize,
          encrypted: true,
          deleteOnTermination: true,
          tags: { Name: tagName },
        },
        creditSpecification: { cpuCredits: STANDARD_CPU_CREDITS },
        instanceInitiatedShutdownBehavior: STOP_ON_SHUTDOWN,
        disableApiTermination: this.server.protect,
        monitoring: false,
        tags: { Name: tagName },
      },
      {
        parent: this,
        protect: this.server.protect,
        ignoreChanges: IGNORED_INSTANCE_CHANGES,
        dependsOn: [ssmAttachment, policy, ...instance.secrets.map(({ version }) => version)],
      },
    );
  }
}

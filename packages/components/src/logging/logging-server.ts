import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import * as random from "@pulumi/random";
import { secretReadPolicyDocument } from "../container-service";
import type { Env } from "../env";
import { instanceRoleTrustPolicyDocument } from "../memory";
import type { LoggingSpec } from "./spec";
import { compressUserData, elkBootScript, KAFKA_CLIENT_PORT, kafkaBootScript, logProducerName } from "./user-data";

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
const CLUSTER_ID_BYTES = 16;

export interface LoggingServerArgs extends Omit<LoggingSpec, "subnetGroup" | "az" | "clients"> {
  name: string;
  region: string;
  amiId: pulumi.Input<string>;
  vpcId: pulumi.Input<string>;
  subnetId: pulumi.Input<string>;
}

export interface StoredSecret {
  arn: pulumi.Output<string>;
  version: aws.secretsmanager.SecretVersion;
}

interface InstanceArgs {
  instanceType: string;
  volumeSize: number;
  secrets: StoredSecret[];
  securityGroupId: pulumi.Input<string>;
  bootScript: pulumi.Input<string>;
}

export class LoggingServer extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:logging:LoggingServer";

  readonly kafka: aws.ec2.Instance;
  readonly elk: aws.ec2.Instance;
  readonly kafkaSecurityGroupId: pulumi.Output<string>;
  readonly elkSecurityGroupId: pulumi.Output<string>;
  readonly bootstrapServers: pulumi.Output<string>;
  readonly producerSecrets: ReadonlyMap<Env, StoredSecret>;
  private readonly resourceName: string;
  private readonly args: LoggingServerArgs;

  constructor(name: string, args: LoggingServerArgs, opts?: pulumi.ComponentResourceOptions) {
    super(LoggingServer.TYPE, name, {}, opts);
    this.resourceName = name;
    this.args = args;
    const { environments } = args;

    const producers = environments.map((env) => {
      const key = logProducerName(env);
      return this.createSecret(key, this.createPassword(key));
    });
    const consumer = this.createSecret("consumer", this.createPassword("consumer"));
    const elkSecret = this.createSecret(
      "elk",
      pulumi.jsonStringify({
        elastic: this.createPassword("elastic"),
        kibanaSystem: this.createPassword("kibana-system"),
        logstashWriter: this.createPassword("logstash-writer"),
        kibanaUser: this.createPassword("kibana-user"),
        kibanaEncryptionKey: this.createPassword("kibana-encryption-key"),
      }),
    );
    const clusterId = new random.RandomId(`${name}-cluster-id`, { byteLength: CLUSTER_ID_BYTES }, { parent: this });

    this.kafkaSecurityGroupId = this.createSecurityGroup("kafka");
    this.elkSecurityGroupId = this.createSecurityGroup("elk");
    this.allowKafkaClient("elk", this.elkSecurityGroupId);

    this.kafka = this.createInstance("kafka", {
      ...args.kafka,
      secrets: [...producers, consumer],
      securityGroupId: this.kafkaSecurityGroupId,
      bootScript: pulumi
        .all([clusterId.b64Url, pulumi.all(producers.map(({ arn }) => arn)), consumer.arn])
        .apply(([id, producerSecretArns, consumerSecretArn]) =>
          kafkaBootScript({
            ...args.kafka,
            region: args.region,
            clusterId: id,
            environments,
            producerSecretArns,
            consumerSecretArn,
          }),
        ),
    });
    this.bootstrapServers = pulumi.interpolate`${this.kafka.privateIp}:${KAFKA_CLIENT_PORT}`;
    this.elk = this.createInstance("elk", {
      ...args.elk,
      secrets: [consumer, elkSecret],
      securityGroupId: this.elkSecurityGroupId,
      bootScript: pulumi
        .all([this.bootstrapServers, consumer.arn, elkSecret.arn])
        .apply(([bootstrapServers, consumerSecretArn, elkSecretArn]) =>
          elkBootScript({ ...args.elk, region: args.region, bootstrapServers, environments, consumerSecretArn, elkSecretArn }),
        ),
    });

    this.producerSecrets = new Map(environments.map((env, index) => [env, producers[index]]));
    this.registerOutputs({
      bootstrapServers: this.bootstrapServers,
      kafkaInstanceId: this.kafka.id,
      elkInstanceId: this.elk.id,
    });
  }

  allowKafkaClient(client: string, clientSecurityGroupId: pulumi.Input<string>): void {
    new aws.vpc.SecurityGroupIngressRule(
      `${this.resourceName}-kafka-sg-in-${client}`,
      {
        securityGroupId: this.kafkaSecurityGroupId,
        referencedSecurityGroupId: clientSecurityGroupId,
        ipProtocol: TCP_PROTOCOL,
        fromPort: KAFKA_CLIENT_PORT,
        toPort: KAFKA_CLIENT_PORT,
      },
      { parent: this },
    );
    new aws.vpc.SecurityGroupEgressRule(
      `${this.resourceName}-kafka-out-${client}`,
      {
        securityGroupId: clientSecurityGroupId,
        referencedSecurityGroupId: this.kafkaSecurityGroupId,
        ipProtocol: TCP_PROTOCOL,
        fromPort: KAFKA_CLIENT_PORT,
        toPort: KAFKA_CLIENT_PORT,
      },
      { parent: this },
    );
  }

  private createPassword(key: string): pulumi.Output<string> {
    return new random.RandomPassword(
      `${this.resourceName}-${key}`,
      { length: PASSWORD_LENGTH, special: false, minUpper: 1, minLower: 1, minNumeric: 1 },
      { parent: this },
    ).result;
  }

  private createSecret(key: string, value: pulumi.Input<string>): StoredSecret {
    const secretName = `${this.args.name}-${key}`;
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

  private createSecurityGroup(role: string): pulumi.Output<string> {
    const securityGroup = new aws.ec2.SecurityGroup(
      `${this.resourceName}-${role}-sg`,
      {
        vpcId: this.args.vpcId,
        description: `${this.args.name} ${role}`,
        tags: { Name: `${this.args.name}-${role}-sg` },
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

  private createInstance(role: string, instance: InstanceArgs): aws.ec2.Instance {
    const name = `${this.resourceName}-${role}`;
    const tagName = `${this.args.name}-${role}`;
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
        policy: pulumi
          .all(instance.secrets.map(({ arn }) => arn))
          .apply((arns) => JSON.stringify(secretReadPolicyDocument(arns))),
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
        ami: this.args.amiId,
        instanceType: instance.instanceType,
        subnetId: this.args.subnetId,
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
        disableApiTermination: this.args.protect,
        monitoring: false,
        tags: { Name: tagName },
      },
      {
        parent: this,
        protect: this.args.protect,
        ignoreChanges: IGNORED_INSTANCE_CHANGES,
        dependsOn: [ssmAttachment, policy, ...instance.secrets.map(({ version }) => version)],
      },
    );
  }
}

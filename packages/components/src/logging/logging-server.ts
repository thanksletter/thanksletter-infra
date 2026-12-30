import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import * as random from "@pulumi/random";
import type { Env } from "../env";
import { PrivateServer, type StoredSecret } from "../server";
import type { LoggingSpec } from "./spec";
import { elkBootScript, KAFKA_CLIENT_PORT, kafkaBootScript, logProducerName } from "./user-data";

const CLUSTER_ID_BYTES = 16;

export interface LoggingServerArgs extends Omit<LoggingSpec, "subnetGroup" | "az" | "clients"> {
  name: string;
  region: string;
  amiId: pulumi.Input<string>;
  vpcId: pulumi.Input<string>;
  subnetId: pulumi.Input<string>;
}

export class LoggingServer extends PrivateServer {
  static readonly TYPE = "thanksletter:logging:LoggingServer";

  readonly kafka: aws.ec2.Instance;
  readonly elk: aws.ec2.Instance;
  readonly kafkaSecurityGroupId: pulumi.Output<string>;
  readonly elkSecurityGroupId: pulumi.Output<string>;
  readonly bootstrapServers: pulumi.Output<string>;
  readonly producerSecrets: ReadonlyMap<Env, StoredSecret>;
  readonly consumerSecret: StoredSecret;

  constructor(name: string, args: LoggingServerArgs, opts?: pulumi.ComponentResourceOptions) {
    super(LoggingServer.TYPE, name, args, opts);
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

    this.consumerSecret = consumer;
    this.producerSecrets = new Map(environments.map((env, index) => [env, producers[index]]));
    this.registerOutputs({
      bootstrapServers: this.bootstrapServers,
      kafkaInstanceId: this.kafka.id,
      elkInstanceId: this.elk.id,
    });
  }

  allowKafkaClient(client: string, clientSecurityGroupId: pulumi.Input<string>): void {
    this.allowConnection(
      { ingress: `${this.resourceName}-kafka-sg-in-${client}`, egress: `${this.resourceName}-kafka-out-${client}` },
      clientSecurityGroupId,
      this.kafkaSecurityGroupId,
      KAFKA_CLIENT_PORT,
    );
  }
}

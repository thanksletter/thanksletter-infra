import type * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { LoggingServer } from "../logging";
import { type PolicyStatement, PrivateServer } from "../server";
import type { MonitoringSpec } from "./spec";
import { METRICS_PORT, type MonitoredService, monitoringBootScript } from "./user-data";

const ROLE = "grafana";
const DISCOVERY_ACTIONS = [
  "ecs:DescribeClusters",
  "ecs:DescribeContainerInstances",
  "ecs:DescribeServices",
  "ecs:DescribeTasks",
  "ecs:ListClusters",
  "ecs:ListServices",
  "ecs:ListTasks",
  "ec2:DescribeInstances",
  "ec2:DescribeNetworkInterfaces",
];

export interface MonitoringServerArgs
  extends Omit<MonitoringSpec, "subnetGroup" | "az" | "clients" | "environments" | "logging"> {
  name: string;
  region: string;
  amiId: pulumi.Input<string>;
  vpcId: pulumi.Input<string>;
  subnetId: pulumi.Input<string>;
  clusterArn: pulumi.Input<string>;
  services: MonitoredService[];
  logging: Pick<LoggingServer, "allowKafkaClient" | "bootstrapServers" | "consumerSecret">;
}

export function discoveryPolicyStatement(): PolicyStatement {
  return { Effect: "Allow", Action: DISCOVERY_ACTIONS, Resource: "*" };
}

export class MonitoringServer extends PrivateServer {
  static readonly TYPE = "thanksletter:monitoring:MonitoringServer";

  readonly instance: aws.ec2.Instance;
  readonly securityGroupId: pulumi.Output<string>;

  constructor(name: string, args: MonitoringServerArgs, opts?: pulumi.ComponentResourceOptions) {
    super(MonitoringServer.TYPE, name, args, opts);
    const { logging } = args;
    const grafanaSecret = this.createSecret(ROLE, this.createPassword(ROLE));

    this.securityGroupId = this.createSecurityGroup(ROLE);
    logging.allowKafkaClient(args.name, this.securityGroupId);
    this.instance = this.createInstance(ROLE, {
      instanceType: args.instanceType,
      volumeSize: args.volumeSize,
      secrets: [logging.consumerSecret, grafanaSecret],
      policyStatements: [discoveryPolicyStatement()],
      securityGroupId: this.securityGroupId,
      bootScript: pulumi
        .all([args.clusterArn, logging.bootstrapServers, logging.consumerSecret.arn, grafanaSecret.arn])
        .apply(([clusterArn, bootstrapServers, consumerSecretArn, grafanaSecretArn]) =>
          monitoringBootScript({ ...args, clusterArn, bootstrapServers, consumerSecretArn, grafanaSecretArn }),
        ),
    });
    this.registerOutputs({ instanceId: this.instance.id });
  }

  allowMetrics(service: string, serviceSecurityGroupId: pulumi.Input<string>): void {
    this.allowConnection(
      { ingress: `${this.resourceName}-metrics-in-${service}`, egress: `${this.resourceName}-metrics-out-${service}` },
      this.securityGroupId,
      serviceSecurityGroupId,
      METRICS_PORT,
    );
  }
}

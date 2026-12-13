import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

const CONTAINER_INSIGHTS = "containerInsights";
const ENABLED = "enabled";
const DISABLED = "disabled";

export interface ClusterArgs {
  clusterName: string;
  containerInsights: boolean;
}

export class Cluster extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:containerService:Cluster";

  readonly cluster: aws.ecs.Cluster;
  readonly arn: pulumi.Output<string>;
  readonly clusterName: pulumi.Output<string>;

  constructor(name: string, args: ClusterArgs, opts?: pulumi.ComponentResourceOptions) {
    super(Cluster.TYPE, name, {}, opts);

    this.cluster = new aws.ecs.Cluster(
      name,
      {
        name: args.clusterName,
        settings: [{ name: CONTAINER_INSIGHTS, value: args.containerInsights ? ENABLED : DISABLED }],
        tags: { Name: args.clusterName },
      },
      { parent: this },
    );

    this.arn = this.cluster.arn;
    this.clusterName = this.cluster.name;
    this.registerOutputs({ arn: this.arn, clusterName: this.clusterName });
  }
}

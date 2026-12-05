import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface NatGatewayArgs {
  subnetId: pulumi.Input<string>;
  allocationId: pulumi.Input<string>;
}

export function createNatGateway(
  name: string,
  args: NatGatewayArgs,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.NatGateway {
  return new aws.ec2.NatGateway(
    name,
    {
      subnetId: args.subnetId,
      allocationId: args.allocationId,
      tags: { Name: name },
    },
    opts,
  );
}

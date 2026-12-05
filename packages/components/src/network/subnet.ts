import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface SubnetArgs {
  vpcId: pulumi.Input<string>;
  az: string;
  cidr: string;
  mapPublicIpOnLaunch?: boolean;
}

export function createSubnet(
  name: string,
  args: SubnetArgs,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.Subnet {
  return new aws.ec2.Subnet(
    name,
    {
      vpcId: args.vpcId,
      availabilityZone: args.az,
      cidrBlock: args.cidr,
      mapPublicIpOnLaunch: args.mapPublicIpOnLaunch ?? false,
      tags: { Name: name },
    },
    opts,
  );
}

import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface SubnetArgs {
  vpcId: pulumi.Input<string>;
  az: string;
  cidr: string;
  /** public 서브넷이면 인스턴스에 공인 IP를 자동으로 붙인다. */
  public: boolean;
}

/** 서브넷 1개 (public/private 공용) */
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
      mapPublicIpOnLaunch: args.public,
      tags: { Name: name },
    },
    opts,
  );
}

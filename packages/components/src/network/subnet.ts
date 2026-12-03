import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface SubnetArgs {
  vpcId: pulumi.Input<string>;
  az: string;
  cidr: string;
  /**
   * 이 서브넷에서 띄우는 인스턴스에 공인 IP를 자동으로 붙일지 여부 (기본값 false).
   * public 서브넷 여부(라우팅)와는 별개로 정한다.
   */
  mapPublicIpOnLaunch?: boolean;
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
      mapPublicIpOnLaunch: args.mapPublicIpOnLaunch ?? false,
      tags: { Name: name },
    },
    opts,
  );
}

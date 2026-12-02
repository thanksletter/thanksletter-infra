import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface NatGatewayArgs {
  /** NAT를 둘 public 서브넷 */
  subnetId: pulumi.Input<string>;
  /** createElasticIp()로 만든 EIP의 allocationId */
  allocationId: pulumi.Input<string>;
}

/** NAT Gateway: private 서브넷에서 인터넷으로 나가는 전용 출구 */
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

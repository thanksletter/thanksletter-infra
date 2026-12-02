import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface InternetGatewayArgs {
  vpcId: pulumi.Input<string>;
}

/** Internet Gateway: VPC와 인터넷을 잇는 출입구 */
export function createInternetGateway(
  name: string,
  args: InternetGatewayArgs,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.InternetGateway {
  return new aws.ec2.InternetGateway(
    name,
    {
      vpcId: args.vpcId,
      tags: { Name: name },
    },
    opts,
  );
}

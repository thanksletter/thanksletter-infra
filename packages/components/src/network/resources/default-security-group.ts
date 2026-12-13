import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface DefaultSecurityGroupArgs {
  vpcId: pulumi.Input<string>;
}

export function manageDefaultSecurityGroup(
  name: string,
  args: DefaultSecurityGroupArgs,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.DefaultSecurityGroup {
  return new aws.ec2.DefaultSecurityGroup(
    name,
    {
      vpcId: args.vpcId,
      ingress: [],
      egress: [],
      tags: { Name: name },
    },
    opts,
  );
}

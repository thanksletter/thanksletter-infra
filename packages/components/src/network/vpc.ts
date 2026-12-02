import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface VpcArgs {
  cidr: string;
}

/** VPC: DNS 이름 해석을 켜 둔다(ECS Service Connect, RDS 엔드포인트에 필요). */
export function createVpc(
  name: string,
  args: VpcArgs,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.Vpc {
  return new aws.ec2.Vpc(
    name,
    {
      cidrBlock: args.cidr,
      enableDnsSupport: true,
      enableDnsHostnames: true,
      tags: { Name: name },
    },
    opts,
  );
}

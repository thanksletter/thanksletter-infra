import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

/** Elastic IP: NAT Gateway에 붙일 고정 공인 IP */
export function createElasticIp(
  name: string,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.Eip {
  return new aws.ec2.Eip(
    name,
    {
      domain: "vpc",
      tags: { Name: name },
    },
    opts,
  );
}

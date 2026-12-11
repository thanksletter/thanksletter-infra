import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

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

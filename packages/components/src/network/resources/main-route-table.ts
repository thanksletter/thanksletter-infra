import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface MainRouteTableArgs {
  defaultRouteTableId: pulumi.Input<string>;
}

export function manageMainRouteTable(
  name: string,
  args: MainRouteTableArgs,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.DefaultRouteTable {
  return new aws.ec2.DefaultRouteTable(
    name,
    {
      defaultRouteTableId: args.defaultRouteTableId,
      routes: [],
      tags: { Name: name },
    },
    opts,
  );
}

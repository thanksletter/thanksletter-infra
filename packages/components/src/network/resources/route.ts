import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

const ANYWHERE = "0.0.0.0/0";

export type DefaultRouteTarget =
  | { internetGatewayId: pulumi.Input<string> }
  | { natGatewayId: pulumi.Input<string> };

export interface DefaultRouteArgs {
  routeTableId: pulumi.Input<string>;
  target: DefaultRouteTarget;
}

export function createDefaultRoute(
  name: string,
  args: DefaultRouteArgs,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.Route {
  const target =
    "internetGatewayId" in args.target
      ? { gatewayId: args.target.internetGatewayId }
      : { natGatewayId: args.target.natGatewayId };

  return new aws.ec2.Route(
    name,
    {
      routeTableId: args.routeTableId,
      destinationCidrBlock: ANYWHERE,
      ...target,
    },
    opts,
  );
}

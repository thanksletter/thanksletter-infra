import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

const ANYWHERE = "0.0.0.0/0";

/** 기본 경로를 보낼 대상: Internet Gateway 또는 NAT Gateway 중 하나 */
export type DefaultRouteTarget =
  | { internetGatewayId: pulumi.Input<string> }
  | { natGatewayId: pulumi.Input<string> };

export interface DefaultRouteArgs {
  routeTableId: pulumi.Input<string>;
  target: DefaultRouteTarget;
}

/** 0.0.0.0/0(인터넷 전체)으로 가는 기본 경로 */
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

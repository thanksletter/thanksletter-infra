import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface RouteTableArgs {
  vpcId: pulumi.Input<string>;
}

/** 라우트 테이블: 서브넷의 트래픽을 어디로 보낼지 정하는 표 */
export function createRouteTable(
  name: string,
  args: RouteTableArgs,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.RouteTable {
  return new aws.ec2.RouteTable(
    name,
    {
      vpcId: args.vpcId,
      tags: { Name: name },
    },
    opts,
  );
}

export interface RouteTableAssociationArgs {
  subnetId: pulumi.Input<string>;
  routeTableId: pulumi.Input<string>;
}

/** 서브넷에 라우트 테이블을 연결한다. */
export function associateRouteTable(
  name: string,
  args: RouteTableAssociationArgs,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.RouteTableAssociation {
  return new aws.ec2.RouteTableAssociation(
    name,
    {
      subnetId: args.subnetId,
      routeTableId: args.routeTableId,
    },
    opts,
  );
}

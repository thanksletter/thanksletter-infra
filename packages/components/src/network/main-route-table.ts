import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface MainRouteTableArgs {
  /** vpc.defaultRouteTableId */
  defaultRouteTableId: pulumi.Input<string>;
}

/**
 * VPC를 만들 때 AWS가 자동으로 만드는 메인 라우트 테이블을 Pulumi 관리로 가져온다.
 *
 * 명시적으로 연결되지 않은 서브넷은 메인 라우트 테이블을 따른다. 연결이 빠지거나
 * 콘솔에서 경로가 추가되어도 의도치 않게 외부로 열리지 않도록 local 경로만 남긴다.
 * (새 테이블을 만들지 않으며, 스택을 지워도 실제 테이블은 VPC와 함께 지워진다.)
 */
export function manageMainRouteTable(
  name: string,
  args: MainRouteTableArgs,
  opts?: pulumi.CustomResourceOptions,
): aws.ec2.DefaultRouteTable {
  return new aws.ec2.DefaultRouteTable(
    name,
    {
      defaultRouteTableId: args.defaultRouteTableId,
      // 빈 목록 = local 외의 경로를 모두 제거한다.
      routes: [],
      tags: { Name: name },
    },
    opts,
  );
}

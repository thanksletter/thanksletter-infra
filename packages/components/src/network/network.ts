import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import { createElasticIp } from "./elastic-ip";
import { createInternetGateway } from "./internet-gateway";
import { createNatGateway } from "./nat-gateway";
import { createDefaultRoute } from "./route";
import { associateRouteTable, createRouteTable } from "./route-table";
import { createSubnet } from "./subnet";
import {
  azSuffix,
  type NameFn,
  type NatGatewayMode,
  type SubnetGroupSpec,
  subnetSuffixes,
} from "./types";
import { createVpc } from "./vpc";

export interface NetworkArgs {
  /** 리소스 이름 생성 함수. 예: (n) => envName("dev", n) */
  naming: NameFn;
  vpcCidr: string;
  natGateways: NatGatewayMode;
  subnetGroups: SubnetGroupSpec[];
}

/**
 * VPC 한 벌을 조립한다.
 *
 * - public 서브넷: 라우트 테이블 1개 → Internet Gateway
 * - private 서브넷: AZ마다 라우트 테이블 1개 → NAT Gateway(natGateways에 따라)
 *   - none   : 기본 경로 없음(외부 인터넷 불가)
 *   - single : 첫 번째 AZ의 NAT 1개를 모든 AZ가 공유
 *   - perAz  : AZ마다 자기 NAT 사용
 *
 * private 라우트 테이블을 처음부터 AZ마다 두기 때문에, natGateways를 바꿔도
 * 서브넷이나 라우트 테이블은 다시 만들어지지 않고 NAT와 경로만 늘거나 줄어든다.
 */
export class Network extends pulumi.ComponentResource {
  readonly vpcId: pulumi.Output<string>;
  /** 그룹 이름 → 서브넷 ID 목록 (예: subnetIds.app) */
  readonly subnetIds: Record<string, pulumi.Output<string>[]>;
  readonly natGatewayIds: pulumi.Output<string>[];

  constructor(
    name: string,
    args: NetworkArgs,
    opts?: pulumi.ComponentResourceOptions,
  ) {
    super("thanksletter:network:Network", name, {}, opts);
    const { naming } = args;
    const child = { parent: this };

    const vpc = createVpc(naming("vpc"), { cidr: args.vpcCidr }, child);
    const igw = createInternetGateway(naming("igw"), { vpcId: vpc.id }, child);

    // public 라우트 테이블 (모든 public 서브넷이 공유)
    const publicRouteTable = createRouteTable(
      naming("public-rt"),
      { vpcId: vpc.id },
      child,
    );
    createDefaultRoute(
      naming("public-default-route"),
      { routeTableId: publicRouteTable.id, target: { internetGatewayId: igw.id } },
      child,
    );

    // 서브넷 생성
    const subnetIds: Record<string, pulumi.Output<string>[]> = {};
    const publicSubnetByAz = new Map<string, aws.ec2.Subnet>();
    const privateSubnets: { name: string; az: string; subnet: aws.ec2.Subnet }[] = [];

    for (const group of args.subnetGroups) {
      subnetIds[group.name] = [];
      const suffixes = subnetSuffixes(group.subnets);
      for (const [i, spec] of group.subnets.entries()) {
        const subnetName = naming(`${group.name}-${suffixes[i]}`);
        const subnet = createSubnet(
          subnetName,
          { vpcId: vpc.id, az: spec.az, cidr: spec.cidr, mapPublicIpOnLaunch: group.mapPublicIpOnLaunch },
          child,
        );
        subnetIds[group.name].push(subnet.id);

        if (group.public) {
          associateRouteTable(
            `${subnetName}-rta`,
            { subnetId: subnet.id, routeTableId: publicRouteTable.id },
            child,
          );
          if (!publicSubnetByAz.has(spec.az)) {
            publicSubnetByAz.set(spec.az, subnet);
          }
        } else {
          privateSubnets.push({ name: subnetName, az: spec.az, subnet });
        }
      }
    }

    // NAT Gateway
    const privateAzs = [...new Set(privateSubnets.map((s) => s.az))];
    const natAzs = selectNatAzs(args.natGateways, privateAzs, [
      ...publicSubnetByAz.keys(),
    ]);
    const natByAz = new Map<string, aws.ec2.NatGateway>();
    for (const az of natAzs) {
      const suffix = azSuffix(az);
      const eip = createElasticIp(naming(`nat-eip-${suffix}`), child);
      const nat = createNatGateway(
        naming(`nat-${suffix}`),
        {
          subnetId: publicSubnetByAz.get(az)!.id,
          allocationId: eip.allocationId,
        },
        { ...child, dependsOn: [igw] },
      );
      natByAz.set(az, nat);
    }

    // private 라우트 테이블 (AZ마다 1개)
    const privateRouteTableByAz = new Map<string, aws.ec2.RouteTable>();
    for (const az of privateAzs) {
      const suffix = azSuffix(az);
      const routeTable = createRouteTable(
        naming(`private-rt-${suffix}`),
        { vpcId: vpc.id },
        child,
      );
      privateRouteTableByAz.set(az, routeTable);

      const nat =
        args.natGateways === "perAz" ? natByAz.get(az) : natByAz.values().next().value;
      if (nat) {
        createDefaultRoute(
          naming(`private-default-route-${suffix}`),
          { routeTableId: routeTable.id, target: { natGatewayId: nat.id } },
          child,
        );
      }
    }

    for (const { name: subnetName, az, subnet } of privateSubnets) {
      associateRouteTable(
        `${subnetName}-rta`,
        { subnetId: subnet.id, routeTableId: privateRouteTableByAz.get(az)!.id },
        child,
      );
    }

    this.vpcId = vpc.id;
    this.subnetIds = subnetIds;
    this.natGatewayIds = [...natByAz.values()].map((nat) => nat.id);

    this.registerOutputs({
      vpcId: this.vpcId,
      subnetIds: this.subnetIds,
      natGatewayIds: this.natGatewayIds,
    });
  }
}

/** NAT를 둘 AZ 목록을 고른다. NAT는 같은 AZ의 public 서브넷에 만들어진다. */
function selectNatAzs(
  mode: NatGatewayMode,
  privateAzs: string[],
  publicAzs: string[],
): string[] {
  if (mode === "none" || privateAzs.length === 0) {
    return [];
  }
  if (publicAzs.length === 0) {
    throw new Error("NAT Gateway를 두려면 public 서브넷이 하나 이상 필요합니다.");
  }
  if (mode === "single") {
    return [publicAzs[0]];
  }
  const missing = privateAzs.filter((az) => !publicAzs.includes(az));
  if (missing.length > 0) {
    throw new Error(
      `natGateways: perAz 에는 AZ마다 public 서브넷이 필요합니다. 없는 AZ: ${missing.join(", ")}`,
    );
  }
  return privateAzs;
}

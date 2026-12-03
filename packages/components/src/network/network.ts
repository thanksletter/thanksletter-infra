import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import { createElasticIp } from "./elastic-ip";
import { createInternetGateway } from "./internet-gateway";
import { manageMainRouteTable } from "./main-route-table";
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
import { validateNetworkSpec } from "./validate";
import { createVpc } from "./vpc";

export interface NetworkArgs {
  /** 리소스 이름 생성 함수. 예: (n) => envName("dev", n) */
  naming: NameFn;
  vpcCidr: string;
  natGateways: NatGatewayMode;
  /** natGateways가 single일 때 NAT를 둘 AZ (예: ap-northeast-2a). 그 AZ에 public 서브넷이 있어야 한다. */
  natGatewayAz?: string;
  subnetGroups: SubnetGroupSpec[];
  /**
   * true면 한 번 만들면 거의 바뀌지 않는 리소스(VPC, 서브넷, IGW, 라우트 테이블, NAT, EIP)에
   * Pulumi protect를 건다. 삭제·교체하려면 먼저 false로 바꿔 pulumi up 해야 한다.
   */
  protect?: boolean;
}

/**
 * VPC 한 벌을 조립한다.
 *
 * - 메인 라우트 테이블: local 경로만 유지(연결이 빠진 서브넷의 안전한 기본값)
 * - public 서브넷: 라우트 테이블 1개 → Internet Gateway
 * - private 서브넷: AZ마다 라우트 테이블 1개 → NAT Gateway(natGateways에 따라)
 *   - none   : 기본 경로 없음(외부 인터넷 불가)
 *   - single : natGatewayAz에 둔 NAT 1개를 모든 AZ가 공유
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
    // 리소스를 하나도 만들기 전에 설정값을 검사한다.
    validateNetworkSpec(args, aws.config.region);
    super("thanksletter:network:Network", name, {}, opts);
    const { naming } = args;
    const child = { parent: this };
    // 경로·연결처럼 NAT 설정에 따라 늘고 줄어드는 리소스는 child, 기반 리소스는 protected
    const protectedChild = { parent: this, protect: args.protect ?? false };

    const vpc = createVpc(naming("vpc"), { cidr: args.vpcCidr }, protectedChild);
    // 메인 라우트 테이블은 local 경로만 두어, 연결이 빠진 서브넷이 외부로 열리지 않게 한다.
    manageMainRouteTable(
      naming("main-rt"),
      { defaultRouteTableId: vpc.defaultRouteTableId },
      protectedChild,
    );
    const igw = createInternetGateway(naming("igw"), { vpcId: vpc.id }, protectedChild);

    // public 라우트 테이블 (모든 public 서브넷이 공유)
    const publicRouteTable = createRouteTable(
      naming("public-rt"),
      { vpcId: vpc.id },
      protectedChild,
    );
    createDefaultRoute(
      naming("public-default-route"),
      { routeTableId: publicRouteTable.id, target: { internetGatewayId: igw.id } },
      child,
    );

    // 서브넷 생성
    const subnetIds: Record<string, pulumi.Output<string>[]> = {};
    const publicSubnetsByAz = new Map<string, aws.ec2.Subnet[]>();
    const privateSubnets: { name: string; az: string; subnet: aws.ec2.Subnet }[] = [];

    for (const group of args.subnetGroups) {
      subnetIds[group.name] = [];
      const suffixes = subnetSuffixes(group.subnets);
      for (const [i, spec] of group.subnets.entries()) {
        const subnetName = naming(`${group.name}-${suffixes[i]}`);
        const subnet = createSubnet(
          subnetName,
          { vpcId: vpc.id, az: spec.az, cidr: spec.cidr, mapPublicIpOnLaunch: group.mapPublicIpOnLaunch },
          protectedChild,
        );
        subnetIds[group.name].push(subnet.id);

        if (group.public) {
          associateRouteTable(
            `${subnetName}-rta`,
            { subnetId: subnet.id, routeTableId: publicRouteTable.id },
            child,
          );
          publicSubnetsByAz.set(spec.az, [
            ...(publicSubnetsByAz.get(spec.az) ?? []),
            subnet,
          ]);
        } else {
          privateSubnets.push({ name: subnetName, az: spec.az, subnet });
        }
      }
    }

    // NAT Gateway
    const privateAzs = [...new Set(privateSubnets.map((s) => s.az))];
    const natAzs = selectNatAzs(args.natGateways, args.natGatewayAz, privateAzs, [
      ...publicSubnetsByAz.keys(),
    ]);
    const natByAz = new Map<string, aws.ec2.NatGateway>();
    for (const az of natAzs) {
      const suffix = azSuffix(az);
      // 선언 순서에 따라 NAT 서브넷이 바뀌지 않도록, NAT를 둘 AZ의 public 서브넷은 1개여야 한다.
      const publicSubnets = getOrThrow(
        publicSubnetsByAz,
        az,
        `NAT Gateway를 둘 ${az}에 public 서브넷이 없습니다.`,
      );
      if (publicSubnets.length > 1) {
        throw new Error(
          `NAT Gateway를 둘 ${az}에 public 서브넷이 ${publicSubnets.length}개 있습니다. 1개만 두세요.`,
        );
      }
      const eip = createElasticIp(naming(`nat-eip-${suffix}`), protectedChild);
      const nat = createNatGateway(
        naming(`nat-${suffix}`),
        {
          subnetId: publicSubnets[0].id,
          allocationId: eip.allocationId,
        },
        { ...protectedChild, dependsOn: [igw] },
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
        protectedChild,
      );
      privateRouteTableByAz.set(az, routeTable);

      // none이면 기본 경로 없음. single/perAz인데 NAT가 없으면 경로를 조용히 빠뜨리지 않고 오류를 낸다.
      if (args.natGateways !== "none") {
        const natAz = args.natGateways === "perAz" ? az : natAzs[0];
        const nat = getOrThrow(
          natByAz,
          natAz,
          `${az}의 private 라우트 테이블이 쓸 NAT Gateway(${natAz})가 없습니다.`,
        );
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
        {
          subnetId: subnet.id,
          routeTableId: getOrThrow(
            privateRouteTableByAz,
            az,
            `${subnetName}이 연결될 ${az}의 private 라우트 테이블이 없습니다.`,
          ).id,
        },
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
  natGatewayAz: string | undefined,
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
    // 선언 순서에 기대지 않고 AZ를 명시적으로 받는다. 순서만 바꿔도 NAT·EIP가 교체되는 것을 막는다.
    if (!natGatewayAz) {
      throw new Error("natGateways: single 에는 natGatewayAz(NAT를 둘 AZ)가 필요합니다.");
    }
    if (!publicAzs.includes(natGatewayAz)) {
      throw new Error(`natGatewayAz(${natGatewayAz})에 public 서브넷이 없습니다.`);
    }
    return [natGatewayAz];
  }
  const missing = privateAzs.filter((az) => !publicAzs.includes(az));
  if (missing.length > 0) {
    throw new Error(
      `natGateways: perAz 에는 AZ마다 public 서브넷이 필요합니다. 없는 AZ: ${missing.join(", ")}`,
    );
  }
  return privateAzs;
}


function getOrThrow<K, V>(map: Map<K, V>, key: K, message: string): V {
  const value = map.get(key);
  if (value === undefined) {
    throw new Error(message);
  }
  return value;
}

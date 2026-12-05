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
  naming: NameFn;
  vpcCidr: string;
  natGateways: NatGatewayMode;
  natGatewayAz?: string;
  subnetGroups: SubnetGroupSpec[];
  protect?: boolean;
}

export class Network extends pulumi.ComponentResource {
  readonly vpcId: pulumi.Output<string>;
  readonly subnetIds: Record<string, pulumi.Output<string>[]>;
  readonly natGatewayIds: pulumi.Output<string>[];

  constructor(
    name: string,
    args: NetworkArgs,
    opts?: pulumi.ComponentResourceOptions,
  ) {
    validateNetworkSpec(args, aws.config.region);
    super("thanksletter:network:Network", name, {}, opts);
    const { naming } = args;
    const child = { parent: this };
    const protectedChild = { parent: this, protect: args.protect ?? false };

    const vpc = createVpc(naming("vpc"), { cidr: args.vpcCidr }, protectedChild);
    manageMainRouteTable(
      naming("main-rt"),
      { defaultRouteTableId: vpc.defaultRouteTableId },
      protectedChild,
    );
    const igw = createInternetGateway(naming("igw"), { vpcId: vpc.id }, protectedChild);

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

    const privateAzs = [...new Set(privateSubnets.map((s) => s.az))];
    const natAzs = selectNatAzs(args.natGateways, args.natGatewayAz, privateAzs, [
      ...publicSubnetsByAz.keys(),
    ]);
    const natByAz = new Map<string, aws.ec2.NatGateway>();
    for (const az of natAzs) {
      const suffix = azSuffix(az);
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

    const privateRouteTableByAz = new Map<string, aws.ec2.RouteTable>();
    for (const az of privateAzs) {
      const suffix = azSuffix(az);
      const routeTable = createRouteTable(
        naming(`private-rt-${suffix}`),
        { vpcId: vpc.id },
        protectedChild,
      );
      privateRouteTableByAz.set(az, routeTable);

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

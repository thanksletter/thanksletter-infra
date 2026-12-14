import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import { planNetwork, type SubnetPlan } from "./plan";
import {
  associateRouteTable,
  createDefaultRoute,
  createElasticIp,
  createInternetGateway,
  createNatGateway,
  createRouteTable,
  createSubnet,
  createVpc,
  manageDefaultSecurityGroup,
  manageMainRouteTable,
} from "./resources";
import type { NetworkSpec } from "./spec";
import { parseNetworkSpec, subnetSuffix, validateNetworkSpec } from "./validate";

export type NetworkArgs = NetworkSpec;

export class Network extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:network:Network";

  readonly vpcId: pulumi.Output<string>;
  readonly subnetIds: Record<string, Record<string, pulumi.Output<string>>>;
  readonly natGatewayIds: pulumi.Output<string>[];
  private readonly subnetIdsByAz: Map<string, pulumi.Output<string>>;
  private readonly routeTableIdsByGroup = new Map<string, pulumi.Output<string>[]>();

  constructor(name: string, args: NetworkArgs, opts?: pulumi.ComponentResourceOptions) {
    const spec = parseNetworkSpec(args, name);
    validateNetworkSpec(spec, aws.config.region);

    const plan = planNetwork(name, spec);
    super(Network.TYPE, name, {}, opts);
    const child = { parent: this };
    const protectedChild = { parent: this, protect: spec.protect };

    const vpc = createVpc(plan.vpcName, { cidr: spec.vpcCidr }, protectedChild);
    manageMainRouteTable(
      plan.mainRouteTableName,
      { defaultRouteTableId: vpc.defaultRouteTableId },
      protectedChild,
    );
    manageDefaultSecurityGroup(plan.defaultSecurityGroupName, { vpcId: vpc.id }, protectedChild);
    const igw = createInternetGateway(plan.internetGatewayName, { vpcId: vpc.id }, protectedChild);

    const subnets = new Map<SubnetPlan, aws.ec2.Subnet>();
    for (const subnet of plan.subnets) {
      subnets.set(
        subnet,
        createSubnet(
          subnet.name,
          {
            vpcId: vpc.id,
            az: subnet.spec.az,
            cidr: subnet.spec.cidr,
            mapPublicIpOnLaunch: subnet.group.mapPublicIpOnLaunch,
          },
          protectedChild,
        ),
      );
    }

    const natGateways = new Map<string, aws.ec2.NatGateway>();
    for (const nat of plan.natGateways) {
      const eip = createElasticIp(nat.eipName, protectedChild);
      natGateways.set(
        nat.az,
        createNatGateway(
          nat.name,
          {
            subnetId: required(subnets, nat.subnet, nat.subnet.name).id,
            allocationId: eip.allocationId,
          },
          { ...protectedChild, dependsOn: [igw] },
        ),
      );
    }

    for (const routeTable of plan.routeTables) {
      const table = createRouteTable(routeTable.name, { vpcId: vpc.id }, protectedChild);
      for (const group of new Set(routeTable.subnets.map((subnet) => subnet.group.name))) {
        this.routeTableIdsByGroup.set(group, [...(this.routeTableIdsByGroup.get(group) ?? []), table.id]);
      }
      for (const subnet of routeTable.subnets) {
        associateRouteTable(
          subnet.associationName,
          { subnetId: required(subnets, subnet, subnet.name).id, routeTableId: table.id },
          child,
        );
      }
      const route = routeTable.defaultRoute;
      if (route) {
        createDefaultRoute(
          route.name,
          {
            routeTableId: table.id,
            target:
              route.target === "internet"
                ? { internetGatewayId: igw.id }
                : {
                    natGatewayId: required(natGateways, route.natAz, `NAT Gateway(${route.natAz})`)
                      .id,
                  },
          },
          child,
        );
      }
    }

    this.vpcId = vpc.id;
    this.subnetIds = Object.fromEntries(
      spec.subnetGroups.map((group) => [
        group.name,
        Object.fromEntries(
          plan.subnets
            .filter((s) => s.group === group)
            .map((s) => [subnetSuffix(s.spec), required(subnets, s, s.name).id]),
        ),
      ]),
    );
    this.subnetIdsByAz = new Map(
      plan.subnets.map((s) => [subnetAzKey(s.group.name, s.spec.az), required(subnets, s, s.name).id]),
    );
    this.natGatewayIds = [...natGateways.values()].map((nat) => nat.id);

    this.registerOutputs({
      vpcId: this.vpcId,
      subnetIds: this.subnetIds,
      natGatewayIds: this.natGatewayIds,
    });
  }

  routeTableIdsIn(group: string): pulumi.Output<string>[] {
    const ids = this.routeTableIdsByGroup.get(group);
    if (ids === undefined) {
      throw new Error(`${group} 서브넷 그룹의 라우팅 테이블이 없습니다.`);
    }
    return ids;
  }

  subnetIdIn(group: string, az: string): pulumi.Output<string> {
    const id = this.subnetIdsByAz.get(subnetAzKey(group, az));
    if (id === undefined) {
      throw new Error(`${group} 서브넷 그룹에 ${az} 서브넷이 없습니다.`);
    }
    return id;
  }
}

function subnetAzKey(group: string, az: string): string {
  return `${group}/${az}`;
}

function required<K, V>(map: Map<K, V>, key: K, label: string): V {
  const value = map.get(key);
  if (value === undefined) {
    throw new Error(`네트워크 계획에 없는 항목을 참조했습니다: ${label}`);
  }
  return value;
}

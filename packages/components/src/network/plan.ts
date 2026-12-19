import type { NetworkSpec, SubnetGroupSpec, SubnetSpec } from "./spec";
import { azSuffix, internetSubnets, natGatewayAzs, subnetSuffix } from "./validate";

export interface SubnetPlan {
  name: string;
  associationName: string;
  group: SubnetGroupSpec;
  spec: SubnetSpec;
}

export interface NatGatewayPlan {
  name: string;
  eipName: string;
  az: string;
  subnet: SubnetPlan;
}

export type DefaultRoutePlan =
  | { name: string; target: "internet" }
  | { name: string; target: "nat"; natAz: string };

export interface RouteTablePlan {
  name: string;
  subnets: SubnetPlan[];
  defaultRoute: DefaultRoutePlan | null;
}

export interface NetworkPlan {
  vpcName: string;
  mainRouteTableName: string;
  defaultSecurityGroupName: string;
  internetGatewayName: string;
  subnets: SubnetPlan[];
  natGateways: NatGatewayPlan[];
  routeTables: RouteTablePlan[];
}

export function planNetwork(name: string, spec: NetworkSpec): NetworkPlan {
  const subnets = spec.subnetGroups.flatMap((group) =>
    group.subnets.map((subnetSpec) => {
      const subnetName = `${name}-${group.name}-${subnetSuffix(subnetSpec)}`;
      return { name: subnetName, associationName: `${subnetName}-rta`, group, spec: subnetSpec };
    }),
  );

  const natGateways = natGatewayAzs(spec).map((az) => {
    const [hostSpec] = internetSubnets(spec, az);
    const subnet = subnets.find((s) => s.spec === hostSpec);
    if (!subnet) {
      throw new Error(`NAT Gateway를 배치할 ${az}의 egress: internet 서브넷이 없습니다`);
    }
    const suffix = azSuffix(az);
    return { name: `${name}-nat-${suffix}`, eipName: `${name}-nat-eip-${suffix}`, az, subnet };
  });

  const routeTables = spec.subnetGroups.flatMap((group) =>
    planGroupRouteTables(name, spec, group, subnets.filter((s) => s.group === group)),
  );

  const plan: NetworkPlan = {
    vpcName: `${name}-vpc`,
    mainRouteTableName: `${name}-main-rt`,
    defaultSecurityGroupName: `${name}-default-sg`,
    internetGatewayName: `${name}-igw`,
    subnets,
    natGateways,
    routeTables,
  };
  checkDuplicateNames(plan);
  return plan;
}

function planGroupRouteTables(
  name: string,
  spec: NetworkSpec,
  group: SubnetGroupSpec,
  subnets: SubnetPlan[],
): RouteTablePlan[] {
  const azs = [...new Set(subnets.map((s) => s.spec.az))];
  return azs.map((az) => {
    const suffix = azSuffix(az);
    return {
      name: `${name}-${group.name}-rt-${suffix}`,
      subnets: subnets.filter((s) => s.spec.az === az),
      defaultRoute: planDefaultRoute(spec, group, az, `${name}-${group.name}-default-route-${suffix}`),
    };
  });
}

function planDefaultRoute(
  spec: NetworkSpec,
  group: SubnetGroupSpec,
  az: string,
  routeName: string,
): DefaultRoutePlan | null {
  if (group.egress === "none") {
    return null;
  }
  if (group.egress === "internet") {
    return { name: routeName, target: "internet" };
  }
  const natAz = spec.natGateways === "perAz" ? az : spec.natGatewayAz;
  if (natAz === null) {
    throw new Error(`${group.name}의 ${az} 라우트 테이블이 사용할 NAT Gateway가 없습니다`);
  }
  return { name: routeName, target: "nat", natAz };
}

function checkDuplicateNames(plan: NetworkPlan): void {
  const namesByType: Record<string, string[]> = {
    Subnet: plan.subnets.map((s) => s.name),
    RouteTableAssociation: plan.subnets.map((s) => s.associationName),
    RouteTable: plan.routeTables.map((rt) => rt.name),
    Route: plan.routeTables.flatMap((rt) => (rt.defaultRoute ? [rt.defaultRoute.name] : [])),
    NatGateway: plan.natGateways.map((n) => n.name),
    Eip: plan.natGateways.map((n) => n.eipName),
  };
  const errors = Object.entries(namesByType).flatMap(([type, names]) =>
    [...new Set(names.filter((n, i) => names.indexOf(n) !== i))].map(
      (n) => `${type} 이름이 중복됩니다: ${n} (그룹 이름과 서브넷 name의 조합을 변경해 주세요)`,
    ),
  );
  if (errors.length > 0) {
    throw new Error(`네트워크 리소스 이름 검증 실패:\n${errors.map((e) => `  - ${e}`).join("\n")}`);
  }
}

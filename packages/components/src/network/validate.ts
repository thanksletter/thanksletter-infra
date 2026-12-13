import { cidrContains, cidrOverlaps, type Ipv4Cidr, parseCidr } from "./cidr";
import { ConfigErrors, FieldReader } from "../validation";
import {
  NAT_GATEWAY_MODES,
  type NetworkSpec,
  SUBNET_EGRESS,
  type SubnetGroupSpec,
  type SubnetSpec,
} from "./spec";

const MIN_PREFIX = 16;
const MAX_PREFIX = 28;
const AZ_NAME_PATTERN = /^[a-z]{2}(-[a-z]+)+-\d+[a-z]$/;
const NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const RESERVED_VPC_CIDRS = ["0.0.0.0/8", "127.0.0.0/8", "169.254.0.0/16", "224.0.0.0/4"];
const VALIDATE_ERROR_TITLE = "네트워크 설정 검증 실패";
const PARSE_ERROR_TITLE = "네트워크 설정 형식이 올바르지 않습니다";
const DEFAULT_PROTECT = false;
const DEFAULT_MAP_PUBLIC_IP = false;
const NETWORK_KEYS = ["vpcCidr", "natGateways", "natGatewayAz", "subnetGroups", "protect"];
const SUBNET_GROUP_KEYS = ["name", "egress", "mapPublicIpOnLaunch", "subnets"];
const SUBNET_KEYS = ["az", "cidr", "name"];

export function parseNetworkSpec(value: unknown, path = "network"): NetworkSpec {
  const reader = FieldReader.root(value, path, NETWORK_KEYS, PARSE_ERROR_TITLE);
  const subnetGroups: SubnetGroupSpec[] = [];
  reader.list("subnetGroups", 1).forEach((group, i) => {
    const parsed = parseSubnetGroup(group, `${reader.at("subnetGroups")}[${i}]`, reader.errors);
    if (parsed !== null) {
      subnetGroups.push(parsed);
    }
  });
  const spec: NetworkSpec = {
    vpcCidr: reader.string("vpcCidr"),
    natGateways: reader.oneOf("natGateways", NAT_GATEWAY_MODES),
    natGatewayAz: reader.optionalString("natGatewayAz"),
    subnetGroups,
    protect: reader.boolean("protect", DEFAULT_PROTECT),
  };
  reader.errors.throwIfAny(PARSE_ERROR_TITLE);
  return spec;
}

function parseSubnetGroup(value: unknown, path: string, errors: ConfigErrors): SubnetGroupSpec | null {
  const reader = FieldReader.of(value, path, SUBNET_GROUP_KEYS, errors);
  if (reader === null) {
    return null;
  }
  const subnets: SubnetSpec[] = [];
  reader.list("subnets", 1).forEach((subnet, i) => {
    const subnetReader = FieldReader.of(subnet, `${reader.at("subnets")}[${i}]`, SUBNET_KEYS, errors);
    if (subnetReader !== null) {
      subnets.push({
        az: subnetReader.string("az"),
        cidr: subnetReader.string("cidr"),
        name: subnetReader.optionalString("name"),
      });
    }
  });
  return {
    name: reader.string("name"),
    egress: reader.oneOf("egress", SUBNET_EGRESS),
    mapPublicIpOnLaunch: reader.boolean("mapPublicIpOnLaunch", DEFAULT_MAP_PUBLIC_IP),
    subnets,
  };
}

export function validateNetworkSpec(spec: NetworkSpec, region?: string): void {
  const errors = new ConfigErrors();

  const vpc = checkCidr(spec.vpcCidr, "vpcCidr", errors);
  if (vpc) {
    for (const reserved of RESERVED_VPC_CIDRS) {
      const range = parseCidr(reserved);
      if (range && cidrOverlaps(vpc, range)) {
        errors.add(`vpcCidr(${spec.vpcCidr})가 AWS에서 사용할 수 없는 대역 ${reserved}와 겹칩니다`);
      }
    }
  }
  if (spec.subnetGroups.length === 0) {
    errors.add("서브넷 그룹이 하나 이상 있어야 합니다");
  }
  const groupNames = new Set<string>();
  const checked: { label: string; cidr: Ipv4Cidr }[] = [];

  for (const group of spec.subnetGroups) {
    if (!NAME_PATTERN.test(group.name)) {
      errors.add(`서브넷 그룹 이름은 영문 소문자, 숫자, 하이픈만 사용할 수 있습니다: ${group.name}`);
    }
    if (groupNames.has(group.name)) {
      errors.add(`서브넷 그룹 이름이 중복됩니다: ${group.name}`);
    }
    groupNames.add(group.name);
    if (group.subnets.length === 0) {
      errors.add(`${group.name}: 서브넷이 하나 이상 있어야 합니다`);
    }

    const suffixes = new Set<string>();
    const azs = new Set<string>();
    for (const subnet of group.subnets) {
      const label = `${group.name}(${subnet.az}, ${subnet.cidr})`;

      if (!isAzName(subnet.az)) {
        errors.add(`${label}: AZ 이름 형식이 올바르지 않습니다 (예: ap-northeast-2a)`);
      } else {
        if (region && !isAzInRegion(subnet.az, region)) {
          errors.add(`${label}: AZ가 스택 리전(${region})에 속하지 않습니다`);
        }
        const suffix = subnetSuffix(subnet);
        if (azs.has(subnet.az) && subnet.name === null) {
          errors.add(`${label}: 같은 AZ의 두 번째 서브넷부터는 name 을 지정해야 합니다`);
        } else if (subnet.name !== null && !NAME_PATTERN.test(subnet.name)) {
          errors.add(`${label}: 서브넷 이름은 영문 소문자, 숫자, 하이픈만 사용할 수 있습니다`);
        } else if (suffixes.has(suffix)) {
          errors.add(
            `${label}: 그룹 내에서 서브넷 이름 "${suffix}"이 중복됩니다. 같은 AZ에 서브넷을 추가로 생성하려면 name을 지정해 주세요`,
          );
        }
        suffixes.add(suffix);
        azs.add(subnet.az);
      }

      const cidr = checkCidr(subnet.cidr, label, errors);
      if (!cidr) {
        continue;
      }
      if (vpc && !cidrContains(vpc, cidr)) {
        errors.add(`${label}: 서브넷 CIDR이 VPC CIDR(${spec.vpcCidr}) 범위를 벗어납니다`);
      }
      for (const other of checked) {
        if (cidrOverlaps(other.cidr, cidr)) {
          errors.add(`${label}: 서브넷 CIDR이 ${other.label}와 겹칩니다`);
        }
      }
      checked.push({ label, cidr });
    }
  }

  if (spec.natGatewayAz !== null) {
    if (!isAzName(spec.natGatewayAz)) {
      errors.add(`natGatewayAz 형식이 올바르지 않습니다: ${spec.natGatewayAz}`);
    } else if (region && !isAzInRegion(spec.natGatewayAz, region)) {
      errors.add(`natGatewayAz가 스택 리전(${region})에 속하지 않습니다: ${spec.natGatewayAz}`);
    }
  }

  checkNatPlacement(spec, errors);

  errors.throwIfAny(VALIDATE_ERROR_TITLE);
}

function checkNatPlacement(spec: NetworkSpec, errors: ConfigErrors): void {
  const natGroups = spec.subnetGroups.filter((g) => g.egress === "nat");
  if (natGroups.length === 0) {
    return;
  }
  if (spec.natGateways === "none") {
    errors.add(
      `egress: nat 인 서브넷 그룹(${natGroups.map((g) => g.name).join(", ")})이 있으면 natGateways 는 single 또는 perAz 여야 합니다`,
    );
    return;
  }
  if (spec.natGateways === "single" && spec.natGatewayAz === null) {
    errors.add("natGateways: single 에는 natGatewayAz(NAT Gateway를 배치할 AZ)가 필요합니다");
    return;
  }
  for (const az of natGatewayAzs(spec)) {
    const count = internetSubnets(spec, az).length;
    if (count !== 1) {
      errors.add(
        `NAT Gateway를 배치할 ${az}에 egress: internet 서브넷이 ${count}개 있습니다. 1개여야 합니다`,
      );
    }
  }
}

export function natGatewayAzs(spec: NetworkSpec): string[] {
  const natAzs = [
    ...new Set(
      spec.subnetGroups.filter((g) => g.egress === "nat").flatMap((g) => g.subnets.map((s) => s.az)),
    ),
  ];
  if (spec.natGateways === "none" || natAzs.length === 0) {
    return [];
  }
  if (spec.natGateways === "single") {
    return spec.natGatewayAz === null ? [] : [spec.natGatewayAz];
  }
  return natAzs;
}

export function internetSubnets(spec: NetworkSpec, az: string): SubnetSpec[] {
  return spec.subnetGroups
    .filter((g) => g.egress === "internet")
    .flatMap((g) => g.subnets.filter((s) => s.az === az));
}

export function isAzName(az: string): boolean {
  return AZ_NAME_PATTERN.test(az);
}

export function azSuffix(az: string): string {
  if (!isAzName(az)) {
    throw new Error(`AZ 이름 형식이 올바르지 않습니다 (예: ap-northeast-2a): "${az}"`);
  }
  return az.slice(-1);
}

export function subnetSuffix(subnet: SubnetSpec): string {
  return subnet.name ?? azSuffix(subnet.az);
}

function checkCidr(value: string, label: string, errors: ConfigErrors): Ipv4Cidr | null {
  const cidr = parseCidr(value);
  if (!cidr) {
    errors.add(`${label}: CIDR 형식이 올바르지 않습니다 (예: 10.0.1.0/24, 호스트 비트는 0)`);
    return null;
  }
  if (cidr.prefix < MIN_PREFIX || cidr.prefix > MAX_PREFIX) {
    errors.add(`${label}: CIDR 크기는 /${MIN_PREFIX}~/${MAX_PREFIX} 사이여야 합니다`);
    return null;
  }
  return cidr;
}

function isAzInRegion(az: string, region: string): boolean {
  return az.length === region.length + 1 && az.startsWith(region);
}


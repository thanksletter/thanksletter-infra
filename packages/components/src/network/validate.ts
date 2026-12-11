import { cidrContains, cidrOverlaps, type Ipv4Cidr, parseCidr } from "./cidr";
import {
  isNatGatewayMode,
  isSubnetEgress,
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
const NETWORK_KEYS = ["vpcCidr", "natGateways", "natGatewayAz", "subnetGroups", "protect"];
const SUBNET_GROUP_KEYS = ["name", "egress", "mapPublicIpOnLaunch", "subnets"];
const SUBNET_KEYS = ["az", "cidr", "name"];

type Fields = Record<string, unknown>;

export function parseNetworkSpec(value: unknown, path = "network"): NetworkSpec {
  const errors: string[] = [];
  if (!isFields(value)) {
    throw new Error(`${path}: 객체여야 합니다`);
  }
  checkKeys(value, NETWORK_KEYS, path, errors);

  const vpcCidr = readString(value, "vpcCidr", path, errors);
  const natGateways = value.natGateways;
  if (!isNatGatewayMode(natGateways)) {
    errors.push(`${path}.natGateways: ${NAT_GATEWAY_MODES.join(", ")} 중 하나여야 합니다`);
  }
  const natGatewayAz = readOptionalString(value, "natGatewayAz", path, errors);
  const protect = readOptionalBoolean(value, "protect", path, errors);

  const subnetGroups: SubnetGroupSpec[] = [];
  if (!Array.isArray(value.subnetGroups) || value.subnetGroups.length === 0) {
    errors.push(`${path}.subnetGroups: 서브넷 그룹이 하나 이상 있어야 합니다`);
  } else {
    value.subnetGroups.forEach((group, i) => {
      const parsed = parseSubnetGroup(group, `${path}.subnetGroups[${i}]`, errors);
      if (parsed) {
        subnetGroups.push(parsed);
      }
    });
  }

  if (errors.length > 0 || vpcCidr === undefined || !isNatGatewayMode(natGateways)) {
    throw new Error(formatErrors("네트워크 설정 형식이 올바르지 않습니다", errors));
  }
  return { vpcCidr, natGateways, natGatewayAz, subnetGroups, protect };
}

function parseSubnetGroup(
  value: unknown,
  path: string,
  errors: string[],
): SubnetGroupSpec | undefined {
  if (!isFields(value)) {
    errors.push(`${path}: 객체여야 합니다`);
    return undefined;
  }
  checkKeys(value, SUBNET_GROUP_KEYS, path, errors);
  const name = readString(value, "name", path, errors);
  const egress = value.egress;
  if (!isSubnetEgress(egress)) {
    errors.push(`${path}.egress: ${SUBNET_EGRESS.join(", ")} 중 하나여야 합니다`);
  }
  const mapPublicIpOnLaunch = readOptionalBoolean(value, "mapPublicIpOnLaunch", path, errors);

  const subnets: SubnetSpec[] = [];
  if (!Array.isArray(value.subnets) || value.subnets.length === 0) {
    errors.push(`${path}.subnets: 서브넷이 하나 이상 있어야 합니다`);
  } else {
    value.subnets.forEach((subnet, i) => {
      const subnetPath = `${path}.subnets[${i}]`;
      if (!isFields(subnet)) {
        errors.push(`${subnetPath}: 객체여야 합니다`);
        return;
      }
      checkKeys(subnet, SUBNET_KEYS, subnetPath, errors);
      const az = readString(subnet, "az", subnetPath, errors);
      const cidr = readString(subnet, "cidr", subnetPath, errors);
      const subnetName = readOptionalString(subnet, "name", subnetPath, errors);
      if (az !== undefined && cidr !== undefined) {
        subnets.push({ az, cidr, name: subnetName });
      }
    });
  }

  if (name === undefined || !isSubnetEgress(egress)) {
    return undefined;
  }
  return { name, egress, mapPublicIpOnLaunch, subnets };
}

export function validateNetworkSpec(spec: NetworkSpec, region?: string): void {
  const errors: string[] = [];

  const vpc = checkCidr(spec.vpcCidr, "vpcCidr", errors);
  if (vpc) {
    for (const reserved of RESERVED_VPC_CIDRS) {
      const range = parseCidr(reserved);
      if (range && cidrOverlaps(vpc, range)) {
        errors.push(`vpcCidr(${spec.vpcCidr})가 AWS에서 사용할 수 없는 대역 ${reserved}와 겹칩니다`);
      }
    }
  }
  if (spec.subnetGroups.length === 0) {
    errors.push("서브넷 그룹이 하나 이상 있어야 합니다");
  }
  const groupNames = new Set<string>();
  const checked: { label: string; cidr: Ipv4Cidr }[] = [];

  for (const group of spec.subnetGroups) {
    if (!NAME_PATTERN.test(group.name)) {
      errors.push(`서브넷 그룹 이름은 영문 소문자, 숫자, 하이픈만 사용할 수 있습니다: ${group.name}`);
    }
    if (groupNames.has(group.name)) {
      errors.push(`서브넷 그룹 이름이 중복됩니다: ${group.name}`);
    }
    groupNames.add(group.name);
    if (group.subnets.length === 0) {
      errors.push(`${group.name}: 서브넷이 하나 이상 있어야 합니다`);
    }

    const suffixes = new Set<string>();
    const azs = new Set<string>();
    for (const subnet of group.subnets) {
      const label = `${group.name}(${subnet.az}, ${subnet.cidr})`;

      if (!isAzName(subnet.az)) {
        errors.push(`${label}: AZ 이름 형식이 올바르지 않습니다 (예: ap-northeast-2a)`);
      } else {
        if (region && !isAzInRegion(subnet.az, region)) {
          errors.push(`${label}: AZ가 스택 리전(${region})에 속하지 않습니다`);
        }
        const suffix = subnetSuffix(subnet);
        if (azs.has(subnet.az) && subnet.name === undefined) {
          errors.push(`${label}: 같은 AZ의 두 번째 서브넷부터는 name 을 지정해야 합니다`);
        } else if (subnet.name !== undefined && !NAME_PATTERN.test(subnet.name)) {
          errors.push(`${label}: 서브넷 이름은 영문 소문자, 숫자, 하이픈만 사용할 수 있습니다`);
        } else if (suffixes.has(suffix)) {
          errors.push(
            `${label}: 그룹 안에서 서브넷 이름 "${suffix}"이 중복됩니다. 같은 AZ에 서브넷을 더 두려면 name 을 지정하세요`,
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
        errors.push(`${label}: 서브넷 CIDR이 VPC CIDR(${spec.vpcCidr}) 범위를 벗어납니다`);
      }
      for (const other of checked) {
        if (cidrOverlaps(other.cidr, cidr)) {
          errors.push(`${label}: 서브넷 CIDR이 ${other.label}와 겹칩니다`);
        }
      }
      checked.push({ label, cidr });
    }
  }

  if (spec.natGatewayAz !== undefined) {
    if (!isAzName(spec.natGatewayAz)) {
      errors.push(`natGatewayAz 형식이 올바르지 않습니다: ${spec.natGatewayAz}`);
    } else if (region && !isAzInRegion(spec.natGatewayAz, region)) {
      errors.push(`natGatewayAz가 스택 리전(${region})에 속하지 않습니다: ${spec.natGatewayAz}`);
    }
  }

  checkNatPlacement(spec, errors);

  if (errors.length > 0) {
    throw new Error(formatErrors("네트워크 설정 검증 실패", errors));
  }
}

function checkNatPlacement(spec: NetworkSpec, errors: string[]): void {
  const natGroups = spec.subnetGroups.filter((g) => g.egress === "nat");
  if (natGroups.length === 0) {
    return;
  }
  if (spec.natGateways === "none") {
    errors.push(
      `egress: nat 인 서브넷 그룹(${natGroups.map((g) => g.name).join(", ")})이 있으면 natGateways 는 single 또는 perAz 여야 합니다`,
    );
    return;
  }
  if (spec.natGateways === "single" && spec.natGatewayAz === undefined) {
    errors.push("natGateways: single 에는 natGatewayAz(NAT를 둘 AZ)가 필요합니다");
    return;
  }
  for (const az of natGatewayAzs(spec)) {
    const count = internetSubnets(spec, az).length;
    if (count !== 1) {
      errors.push(
        `NAT Gateway를 둘 ${az}에 egress: internet 서브넷이 ${count}개 있습니다. 1개여야 합니다`,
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
    return spec.natGatewayAz === undefined ? [] : [spec.natGatewayAz];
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

function checkCidr(value: string, label: string, errors: string[]): Ipv4Cidr | undefined {
  const cidr = parseCidr(value);
  if (!cidr) {
    errors.push(`${label}: CIDR 형식이 올바르지 않습니다 (예: 10.0.1.0/24, 호스트 비트는 0)`);
    return undefined;
  }
  if (cidr.prefix < MIN_PREFIX || cidr.prefix > MAX_PREFIX) {
    errors.push(`${label}: CIDR 크기는 /${MIN_PREFIX}~/${MAX_PREFIX} 사이여야 합니다`);
    return undefined;
  }
  return cidr;
}

function isAzInRegion(az: string, region: string): boolean {
  return az.length === region.length + 1 && az.startsWith(region);
}

function checkKeys(fields: Fields, allowed: string[], path: string, errors: string[]): void {
  for (const key of Object.keys(fields)) {
    if (!allowed.includes(key)) {
      errors.push(`${path}.${key}: 알 수 없는 설정입니다 (사용할 수 있는 키: ${allowed.join(", ")})`);
    }
  }
}

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(
  fields: Fields,
  key: string,
  path: string,
  errors: string[],
): string | undefined {
  const value = fields[key];
  if (typeof value !== "string" || value === "") {
    errors.push(`${path}.${key}: 값이 필요합니다`);
    return undefined;
  }
  return value;
}

function readOptionalString(
  fields: Fields,
  key: string,
  path: string,
  errors: string[],
): string | undefined {
  const value = fields[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || value === "") {
    errors.push(`${path}.${key}: 문자열이어야 합니다`);
    return undefined;
  }
  return value;
}

function readOptionalBoolean(
  fields: Fields,
  key: string,
  path: string,
  errors: string[],
): boolean | undefined {
  const value = fields[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    errors.push(`${path}.${key}: true 또는 false 여야 합니다`);
    return undefined;
  }
  return value;
}

function formatErrors(title: string, errors: string[]): string {
  return `${title}:\n${errors.map((e) => `  - ${e}`).join("\n")}`;
}

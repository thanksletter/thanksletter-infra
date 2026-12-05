import { cidrContains, cidrOverlaps, type Ipv4Cidr, parseCidr } from "./cidr";
import { isAzName, type NatGatewayMode, type SubnetGroupSpec } from "./types";

const MIN_PREFIX = 16;
const MAX_PREFIX = 28;

export interface NetworkSpec {
  vpcCidr: string;
  natGateways: NatGatewayMode;
  natGatewayAz?: string;
  subnetGroups: SubnetGroupSpec[];
}

export function validateNetworkSpec(spec: NetworkSpec, region?: string): void {
  const errors: string[] = [];

  const vpc = checkCidr(spec.vpcCidr, "vpcCidr", errors);

  const groupNames = new Set<string>();
  const subnets: { label: string; cidr: Ipv4Cidr }[] = [];

  for (const group of spec.subnetGroups) {
    if (groupNames.has(group.name)) {
      errors.push(`서브넷 그룹 이름이 중복됩니다: ${group.name}`);
    }
    groupNames.add(group.name);

    for (const subnet of group.subnets) {
      const label = `${group.name}(${subnet.az}, ${subnet.cidr})`;

      if (!isAzName(subnet.az)) {
        errors.push(`${label}: AZ 이름 형식이 올바르지 않습니다 (예: ap-northeast-2a)`);
      } else if (region && !isAzInRegion(subnet.az, region)) {
        errors.push(`${label}: AZ가 스택 리전(${region})에 속하지 않습니다`);
      }

      const cidr = checkCidr(subnet.cidr, label, errors);
      if (!cidr) {
        continue;
      }
      if (vpc && !cidrContains(vpc, cidr)) {
        errors.push(`${label}: 서브넷 CIDR이 VPC CIDR(${spec.vpcCidr}) 범위를 벗어납니다`);
      }
      for (const other of subnets) {
        if (cidrOverlaps(other.cidr, cidr)) {
          errors.push(`${label}: 서브넷 CIDR이 ${other.label}와 겹칩니다`);
        }
      }
      subnets.push({ label, cidr });
    }
  }

  if (spec.natGatewayAz !== undefined) {
    if (!isAzName(spec.natGatewayAz)) {
      errors.push(`natGatewayAz 형식이 올바르지 않습니다: ${spec.natGatewayAz}`);
    } else if (region && !isAzInRegion(spec.natGatewayAz, region)) {
      errors.push(`natGatewayAz가 스택 리전(${region})에 속하지 않습니다: ${spec.natGatewayAz}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`네트워크 설정 검증 실패:\n${errors.map((e) => `  - ${e}`).join("\n")}`);
  }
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

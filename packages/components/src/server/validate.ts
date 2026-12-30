import { ENVS, type Env, isEnv } from "../env";
import type { NetworkSpec } from "../network";
import type { ConfigErrors, FieldReader } from "../validation";

const ARM_INSTANCE_TYPE_PATTERN = /^[a-z][0-9]+g[a-z]*\.[a-z0-9]+$/;
const NAT_EGRESS = "nat";
const MIN_ITEMS = 1;

export interface PlacementSpec {
  subnetGroup: string;
  az: string;
}

export function parseInstanceType(reader: FieldReader): string {
  const value = reader.string("instanceType");
  if (value !== "" && !ARM_INSTANCE_TYPE_PATTERN.test(value)) {
    reader.errors.add(`${reader.at("instanceType")}: ${value} 는 ARM(Graviton) 인스턴스 유형이 아닙니다.`);
  }
  return value;
}

export function parseEnvironments(reader: FieldReader): Env[] {
  const environments: Env[] = [];
  reader.stringList("environments", MIN_ITEMS).forEach((env, index) => {
    if (!isEnv(env)) {
      reader.errors.add(`${reader.at("environments")}[${index}]: 환경 이름은 ${ENVS.join(", ")} 중 하나여야 합니다.`);
    } else if (environments.includes(env)) {
      reader.errors.add(`${reader.at("environments")}[${index}]: ${env} 환경이 중복되었습니다.`);
    } else {
      environments.push(env);
    }
  });
  return environments;
}

export function validatePlacement(errors: ConfigErrors, at: string, spec: PlacementSpec, network: NetworkSpec): void {
  const group = network.subnetGroups.find((candidate) => candidate.name === spec.subnetGroup);
  if (group === undefined) {
    errors.add(`${at}.subnetGroup: ${spec.subnetGroup} 서브넷 그룹이 없습니다.`);
  } else {
    if (group.egress !== NAT_EGRESS) {
      errors.add(`${at}.subnetGroup: egress가 ${NAT_EGRESS}인 서브넷 그룹에만 배치할 수 있습니다.`);
    }
    if (!group.subnets.some((subnet) => subnet.az === spec.az)) {
      errors.add(`${at}.az: ${spec.subnetGroup} 서브넷 그룹에 ${spec.az} 서브넷이 없습니다.`);
    }
  }
}

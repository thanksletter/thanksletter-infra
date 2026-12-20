import type { DatabasesSpec } from "../database";
import type { MemoriesSpec } from "../memory";
import type { NetworkSpec } from "../network";
import { ConfigErrors, parseNamedSpecs } from "../validation";
import type { BastionSpec, BastionsSpec } from "./spec";

const ERROR_TITLE = "bastion 설정이 올바르지 않습니다";
const ARM_INSTANCE_TYPE_PATTERN = /^[a-z][0-9]+g[a-z]*\.[a-z0-9]+$/;
const VOLUME_SIZE = { min: 8, max: 64, fallback: 8 };
const OPTIONAL_LIST = 0;
const NAT_EGRESS = "nat";
const DEFAULT_PROTECT = false;

const BASTION_KEY = {
  instanceType: "instanceType",
  subnetGroup: "subnetGroup",
  az: "az",
  volumeSize: "volumeSize",
  databases: "databases",
  memories: "memories",
  protect: "protect",
} as const satisfies { [K in keyof BastionSpec]-?: K };
const BASTION_KEYS: readonly string[] = Object.values(BASTION_KEY);

export function parseBastionsSpec(value: unknown, path = "bastions"): BastionsSpec {
  return parseNamedSpecs(value, path, BASTION_KEYS, ERROR_TITLE, (reader) => {
    const instanceType = reader.string(BASTION_KEY.instanceType);
    if (instanceType !== "" && !ARM_INSTANCE_TYPE_PATTERN.test(instanceType)) {
      reader.errors.add(`${reader.at(BASTION_KEY.instanceType)}: ${instanceType} 는 ARM(Graviton) 인스턴스 유형이 아닙니다.`);
    }
    const databases = reader.stringList(BASTION_KEY.databases, OPTIONAL_LIST);
    const memories = reader.stringList(BASTION_KEY.memories, OPTIONAL_LIST);
    if (databases.length + memories.length === 0) {
      reader.errors.add(`${reader.path}: databases, memories 중 접속할 대상을 하나 이상 지정해야 합니다.`);
    }
    return {
      instanceType,
      subnetGroup: reader.string(BASTION_KEY.subnetGroup),
      az: reader.string(BASTION_KEY.az),
      volumeSize: reader.integer(BASTION_KEY.volumeSize, VOLUME_SIZE),
      databases,
      memories,
      protect: reader.boolean(BASTION_KEY.protect, DEFAULT_PROTECT),
    };
  });
}

export interface BastionReferences {
  network: NetworkSpec;
  databases: DatabasesSpec;
  memories: MemoriesSpec;
}

export function validateBastionsSpec(specs: BastionsSpec, references: BastionReferences, path = "bastions"): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(specs)) {
    const at = `${path}.${name}`;
    const group = references.network.subnetGroups.find((candidate) => candidate.name === spec.subnetGroup);
    if (group === undefined) {
      errors.add(`${at}.${BASTION_KEY.subnetGroup}: ${spec.subnetGroup} 서브넷 그룹이 없습니다.`);
    } else {
      if (group.egress !== NAT_EGRESS) {
        errors.add(`${at}.${BASTION_KEY.subnetGroup}: egress가 ${NAT_EGRESS}인 서브넷 그룹에만 배치할 수 있습니다.`);
      }
      if (!group.subnets.some((subnet) => subnet.az === spec.az)) {
        errors.add(`${at}.${BASTION_KEY.az}: ${spec.subnetGroup} 서브넷 그룹에 ${spec.az} 서브넷이 없습니다.`);
      }
    }
    for (const database of spec.databases) {
      if (!(database in references.databases)) {
        errors.add(`${at}.${BASTION_KEY.databases}: ${database} 데이터베이스가 없습니다.`);
      }
    }
    for (const memory of spec.memories) {
      if (!(memory in references.memories)) {
        errors.add(`${at}.${BASTION_KEY.memories}: ${memory} 메모리 저장소가 없습니다.`);
      }
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}

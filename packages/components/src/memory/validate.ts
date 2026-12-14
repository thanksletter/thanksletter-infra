import { LOG_RETENTION_DAYS, type ServicesSpec } from "../container-service";
import type { NetworkSpec } from "../network";
import { ConfigErrors, FieldReader, isFields, readNamedEntries } from "../validation";
import {
  MAX_MEMORY_POLICIES,
  type MemoriesSpec,
  type MemorySecretSpec,
  type MemorySecretsSpec,
  type MemorySpec,
} from "./spec";

const ERROR_TITLE = "메모리 저장소 설정이 올바르지 않습니다";
const SECRET_ERROR_TITLE = "메모리 저장소 비밀 설정이 올바르지 않습니다";
const ARM_INSTANCE_TYPE_PATTERN = /^[a-z][0-9]+g[a-z]*\.[a-z0-9]+$/;
const REDIS_CONFIG_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;
const MAX_MEMORY_PATTERN = /^([0-9]+)mb$/;
const LINE_BREAK_PATTERN = /[\r\n]/;
const VOLUME_SIZE = { min: 8, max: 64, fallback: 8 };
const CONTAINER_MEMORY_MB = { min: 64, max: 131072, fallback: 64 };
const SWAP_MB = { min: 0, max: 8192, fallback: 0 };
const MEMORY_PORT = { min: 1024, max: 65535, fallback: 1024 };
const ANY_DAYS = { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 7 };
const OPTIONAL_LIST = 0;
const OUTBOUND_EGRESS = "nat";
const FORK_MEMORY_RATIO = 2;
const DEFAULT_PROTECT = false;
const MAX_MEMORY_NAME = "maxmemory";
const MAX_MEMORY_POLICY_NAME = "maxmemory-policy";
const RESERVED_REDIS_CONFIG_NAMES = ["port", "aclfile", "requirepass", "user", "include", "rename-command"];

const MEMORY_KEY = {
  instanceType: "instanceType",
  subnetGroup: "subnetGroup",
  az: "az",
  volumeSize: "volumeSize",
  logRetentionDays: "logRetentionDays",
  clients: "clients",
  protect: "protect",
} as const satisfies { [K in keyof MemorySpec]-?: K };
const MEMORY_KEYS: readonly string[] = Object.values(MEMORY_KEY);

const SECRET_KEY = {
  port: "port",
  containerMemoryMb: "containerMemoryMb",
  swapMb: "swapMb",
  redisConfig: "redisConfig",
} as const satisfies { [K in keyof MemorySecretSpec]-?: K };
const SECRET_KEYS: readonly string[] = Object.values(SECRET_KEY);

function parseInstanceType(reader: FieldReader): string {
  const value = reader.string(MEMORY_KEY.instanceType);
  if (value !== "" && !ARM_INSTANCE_TYPE_PATTERN.test(value)) {
    reader.errors.add(`${reader.at(MEMORY_KEY.instanceType)}: ${value} 는 ARM(Graviton) 인스턴스 유형이 아닙니다.`);
  }
  return value;
}

function parseLogRetentionDays(reader: FieldReader): number {
  const days = reader.integer(MEMORY_KEY.logRetentionDays, ANY_DAYS);
  if (!LOG_RETENTION_DAYS.includes(days)) {
    reader.errors.add(`${reader.at(MEMORY_KEY.logRetentionDays)}: ${LOG_RETENTION_DAYS.join(", ")} 중 하나여야 합니다.`);
  }
  return days;
}

export function parseMemoriesSpec(value: unknown, path = "memories"): MemoriesSpec {
  const errors = new ConfigErrors();
  const specs: MemoriesSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, MEMORY_KEYS, errors);
    if (reader === null) {
      continue;
    }
    specs[name] = {
      instanceType: parseInstanceType(reader),
      subnetGroup: reader.string(MEMORY_KEY.subnetGroup),
      az: reader.string(MEMORY_KEY.az),
      volumeSize: reader.integer(MEMORY_KEY.volumeSize, VOLUME_SIZE),
      logRetentionDays: parseLogRetentionDays(reader),
      clients: reader.stringList(MEMORY_KEY.clients, OPTIONAL_LIST),
      protect: reader.boolean(MEMORY_KEY.protect, DEFAULT_PROTECT),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

export interface MemoryReferences {
  network: NetworkSpec;
  services: ServicesSpec;
}

export function validateMemoriesSpec(specs: MemoriesSpec, references: MemoryReferences, path = "memories"): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(specs)) {
    const at = `${path}.${name}`;
    const group = references.network.subnetGroups.find((g) => g.name === spec.subnetGroup);
    if (group === undefined) {
      errors.add(`${at}.${MEMORY_KEY.subnetGroup}: ${spec.subnetGroup} 서브넷 그룹이 없습니다.`);
    } else {
      if (group.egress !== OUTBOUND_EGRESS) {
        errors.add(`${at}.${MEMORY_KEY.subnetGroup}: egress가 ${OUTBOUND_EGRESS}인 서브넷 그룹에만 배치할 수 있습니다.`);
      }
      if (!group.subnets.some((subnet) => subnet.az === spec.az)) {
        errors.add(`${at}.${MEMORY_KEY.az}: ${spec.subnetGroup} 서브넷 그룹에 ${spec.az} 서브넷이 없습니다.`);
      }
    }
    for (const client of spec.clients) {
      if (!(client in references.services)) {
        errors.add(`${at}.${MEMORY_KEY.clients}: ${client} 서비스가 없습니다.`);
      }
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}

function requireInteger(reader: FieldReader, key: string, rule: { min: number; max: number; fallback: number }): number {
  if (!reader.has(key)) {
    reader.errors.add(`${reader.at(key)}: 값을 지정해야 합니다.`);
  }
  return reader.integer(key, rule);
}

function parseRedisConfig(reader: FieldReader, value: unknown): Record<string, string> {
  const at = reader.at(SECRET_KEY.redisConfig);
  if (!isFields(value)) {
    reader.errors.add(`${at}: 이름: 값 형태로 지정해야 합니다.`);
    return {};
  }
  const config: Record<string, string> = {};
  for (const [name, setting] of Object.entries(value)) {
    if (!REDIS_CONFIG_NAME_PATTERN.test(name)) {
      reader.errors.add(`${at}.${name}: 설정 이름은 영문 소문자, 숫자, 하이픈만 사용할 수 있습니다.`);
      continue;
    }
    if (RESERVED_REDIS_CONFIG_NAMES.includes(name)) {
      reader.errors.add(`${at}.${name}: 접속 정보와 관련된 설정은 지정할 수 없습니다.`);
      continue;
    }
    if (typeof setting !== "string" || setting === "" || LINE_BREAK_PATTERN.test(setting)) {
      reader.errors.add(`${at}.${name}: 값을 한 줄 문자열로 지정해야 합니다.`);
      continue;
    }
    config[name] = setting;
  }
  if (config[MAX_MEMORY_NAME] === undefined || !MAX_MEMORY_PATTERN.test(config[MAX_MEMORY_NAME])) {
    reader.errors.add(`${at}.${MAX_MEMORY_NAME}: MB 단위로 지정해야 합니다.`);
  }
  const policy = config[MAX_MEMORY_POLICY_NAME];
  if (policy !== undefined && !MAX_MEMORY_POLICIES.some((candidate) => candidate === policy)) {
    reader.errors.add(`${at}.${MAX_MEMORY_POLICY_NAME}: ${MAX_MEMORY_POLICIES.join(", ")} 중 하나여야 합니다.`);
  }
  return config;
}

export function redisMaxMemoryMb(redisConfig: Record<string, string>): number {
  const match = MAX_MEMORY_PATTERN.exec(redisConfig[MAX_MEMORY_NAME] ?? "");
  return match === null ? 0 : Number(match[1]);
}

export function parseMemorySecretsSpec(value: unknown, path = "memorySecrets"): MemorySecretsSpec {
  const errors = new ConfigErrors();
  const specs: MemorySecretsSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, SECRET_KEYS, errors);
    if (reader === null || !isFields(entry)) {
      continue;
    }
    const containerMemoryMb = requireInteger(reader, SECRET_KEY.containerMemoryMb, CONTAINER_MEMORY_MB);
    const redisConfig = parseRedisConfig(reader, entry[SECRET_KEY.redisConfig]);
    if (containerMemoryMb < redisMaxMemoryMb(redisConfig) * FORK_MEMORY_RATIO) {
      errors.add(
        `${reader.at(SECRET_KEY.containerMemoryMb)}: Redis 최대 메모리의 ${FORK_MEMORY_RATIO}배 이상이어야 합니다.`,
      );
    }
    specs[name] = {
      port: requireInteger(reader, SECRET_KEY.port, MEMORY_PORT),
      containerMemoryMb,
      swapMb: requireInteger(reader, SECRET_KEY.swapMb, SWAP_MB),
      redisConfig,
    };
  }
  errors.throwIfAny(SECRET_ERROR_TITLE);
  return specs;
}

export function validateMemorySecretsSpec(
  secrets: MemorySecretsSpec,
  memories: MemoriesSpec,
  path = "memorySecrets",
): void {
  const errors = new ConfigErrors();
  for (const name of Object.keys(memories)) {
    if (!(name in secrets)) {
      errors.add(`${path}.${name}: ${name} 메모리 저장소의 비밀 설정을 지정해야 합니다.`);
    }
  }
  for (const name of Object.keys(secrets)) {
    if (!(name in memories)) {
      errors.add(`${path}.${name}: ${name} 메모리 저장소가 없습니다.`);
    }
  }
  errors.throwIfAny(SECRET_ERROR_TITLE);
}

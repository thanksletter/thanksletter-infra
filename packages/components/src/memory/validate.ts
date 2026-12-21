import type { ServicesSpec } from "../container-service";
import { ENVS, type Env, isEnv } from "../env";
import type { NetworkSpec } from "../network";
import type { BucketsSpec } from "../storage";
import { ConfigErrors, FieldReader, isFields, parseNamedSpecs } from "../validation";
import {
  MAX_MEMORY_POLICIES,
  type MemoriesSpec,
  type MemoryInstanceSpec,
  type MemoryInstancesSpec,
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
const PASSWORD_VERSION = { min: 1, max: 1000000, fallback: 1 };
const OPTIONAL_LIST = 0;
const MIN_ENVIRONMENTS = 1;
const ISOLATED_EGRESS = "none";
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
  artifactBucket: "artifactBucket",
  clients: "clients",
  environments: "environments",
  passwordVersions: "passwordVersions",
  protect: "protect",
} as const satisfies { [K in keyof MemorySpec]-?: K };
const MEMORY_KEYS: readonly string[] = Object.values(MEMORY_KEY);

const SECRET_KEY = {
  swapMb: "swapMb",
  environments: "environments",
} as const satisfies { [K in keyof MemorySecretSpec]-?: K };
const SECRET_KEYS: readonly string[] = Object.values(SECRET_KEY);

const INSTANCE_KEY = {
  port: "port",
  containerMemoryMb: "containerMemoryMb",
  redisConfig: "redisConfig",
} as const satisfies { [K in keyof MemoryInstanceSpec]-?: K };
const INSTANCE_KEYS: readonly string[] = Object.values(INSTANCE_KEY);

function parseInstanceType(reader: FieldReader): string {
  const value = reader.string(MEMORY_KEY.instanceType);
  if (value !== "" && !ARM_INSTANCE_TYPE_PATTERN.test(value)) {
    reader.errors.add(`${reader.at(MEMORY_KEY.instanceType)}: ${value} 는 ARM(Graviton) 인스턴스 유형이 아닙니다.`);
  }
  return value;
}

function parseEnvironments(reader: FieldReader): Env[] {
  const environments: Env[] = [];
  reader.stringList(MEMORY_KEY.environments, MIN_ENVIRONMENTS).forEach((env, index) => {
    if (!isEnv(env)) {
      reader.errors.add(`${reader.at(MEMORY_KEY.environments)}[${index}]: 환경 이름은 ${ENVS.join(", ")} 중 하나여야 합니다.`);
    } else if (environments.includes(env)) {
      reader.errors.add(`${reader.at(MEMORY_KEY.environments)}[${index}]: ${env} 환경이 중복되었습니다.`);
    } else {
      environments.push(env);
    }
  });
  return environments;
}

function parsePasswordVersions(reader: FieldReader, value: unknown, environments: Env[]): Partial<Record<Env, number>> {
  const at = reader.at(MEMORY_KEY.passwordVersions);
  const versionReader = FieldReader.of(value ?? {}, at, environments, reader.errors);
  if (versionReader === null) {
    return {};
  }
  return Object.fromEntries(
    environments.map((env) => [env, versionReader.integer(env, PASSWORD_VERSION)]),
  );
}

export function parseMemoriesSpec(value: unknown, path = "memories"): MemoriesSpec {
  return parseNamedSpecs(value, path, MEMORY_KEYS, ERROR_TITLE, (reader, entry) => {
    const environments = parseEnvironments(reader);
    return {
      instanceType: parseInstanceType(reader),
      subnetGroup: reader.string(MEMORY_KEY.subnetGroup),
      az: reader.string(MEMORY_KEY.az),
      volumeSize: reader.integer(MEMORY_KEY.volumeSize, VOLUME_SIZE),
      artifactBucket: reader.string(MEMORY_KEY.artifactBucket),
      clients: reader.stringList(MEMORY_KEY.clients, OPTIONAL_LIST),
      environments,
      passwordVersions: parsePasswordVersions(reader, entry[MEMORY_KEY.passwordVersions], environments),
      protect: reader.boolean(MEMORY_KEY.protect, DEFAULT_PROTECT),
    };
  });
}

export interface MemoryReferences {
  network: NetworkSpec;
  services: ServicesSpec;
  buckets: BucketsSpec;
}

export function validateMemoriesSpec(specs: MemoriesSpec, references: MemoryReferences, path = "memories"): void {
  const errors = new ConfigErrors();
  const clientOwners = new Map<string, string>();
  for (const [name, spec] of Object.entries(specs)) {
    const at = `${path}.${name}`;
    const group = references.network.subnetGroups.find((g) => g.name === spec.subnetGroup);
    if (group === undefined) {
      errors.add(`${at}.${MEMORY_KEY.subnetGroup}: ${spec.subnetGroup} 서브넷 그룹이 없습니다.`);
    } else {
      if (group.egress !== ISOLATED_EGRESS) {
        errors.add(`${at}.${MEMORY_KEY.subnetGroup}: egress가 ${ISOLATED_EGRESS}인 서브넷 그룹에만 배치할 수 있습니다.`);
      }
      if (!group.subnets.some((subnet) => subnet.az === spec.az)) {
        errors.add(`${at}.${MEMORY_KEY.az}: ${spec.subnetGroup} 서브넷 그룹에 ${spec.az} 서브넷이 없습니다.`);
      }
    }
    if (!(spec.artifactBucket in references.buckets)) {
      errors.add(`${at}.${MEMORY_KEY.artifactBucket}: ${spec.artifactBucket} 버킷이 없습니다.`);
    }
    for (const client of spec.clients) {
      if (!(client in references.services)) {
        errors.add(`${at}.${MEMORY_KEY.clients}: ${client} 서비스가 없습니다.`);
      }
      const owner = clientOwners.get(client);
      if (owner !== undefined) {
        errors.add(`${at}.${MEMORY_KEY.clients}: ${client} 서비스는 ${owner} 메모리 저장소에 이미 연결되어 있습니다.`);
      }
      clientOwners.set(client, name);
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
  const at = reader.at(INSTANCE_KEY.redisConfig);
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

function parseInstance(reader: FieldReader, entry: Record<string, unknown>): MemoryInstanceSpec {
  const containerMemoryMb = requireInteger(reader, INSTANCE_KEY.containerMemoryMb, CONTAINER_MEMORY_MB);
  const redisConfig = parseRedisConfig(reader, entry[INSTANCE_KEY.redisConfig]);
  if (containerMemoryMb < redisMaxMemoryMb(redisConfig) * FORK_MEMORY_RATIO) {
    reader.errors.add(
      `${reader.at(INSTANCE_KEY.containerMemoryMb)}: Redis 최대 메모리의 ${FORK_MEMORY_RATIO}배 이상이어야 합니다.`,
    );
  }
  return {
    port: requireInteger(reader, INSTANCE_KEY.port, MEMORY_PORT),
    containerMemoryMb,
    redisConfig,
  };
}

function parseInstances(reader: FieldReader, value: unknown): MemoryInstancesSpec {
  const at = reader.at(SECRET_KEY.environments);
  if (!isFields(value) || Object.keys(value).length < MIN_ENVIRONMENTS) {
    reader.errors.add(`${at}: 환경 이름: 설정 형태로 ${MIN_ENVIRONMENTS}개 이상 지정해야 합니다.`);
    return {};
  }
  const instances: MemoryInstancesSpec = {};
  for (const [env, entry] of Object.entries(value)) {
    if (!isEnv(env)) {
      reader.errors.add(`${at}.${env}: 환경 이름은 ${ENVS.join(", ")} 중 하나여야 합니다.`);
      continue;
    }
    const instanceReader = FieldReader.of(entry, `${at}.${env}`, INSTANCE_KEYS, reader.errors);
    if (instanceReader !== null && isFields(entry)) {
      instances[env] = parseInstance(instanceReader, entry);
    }
  }
  const ports = Object.values(instances).map((instance) => instance.port);
  if (new Set(ports).size !== ports.length) {
    reader.errors.add(`${at}: 환경마다 다른 포트를 지정해야 합니다.`);
  }
  return instances;
}

export function parseMemorySecretsSpec(value: unknown, path = "memorySecrets"): MemorySecretsSpec {
  return parseNamedSpecs(value, path, SECRET_KEYS, SECRET_ERROR_TITLE, (reader, entry) => ({
    swapMb: requireInteger(reader, SECRET_KEY.swapMb, SWAP_MB),
    environments: parseInstances(reader, entry[SECRET_KEY.environments]),
  }));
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
  for (const [name, secret] of Object.entries(secrets)) {
    const memory = memories[name];
    if (memory === undefined) {
      errors.add(`${path}.${name}: ${name} 메모리 저장소가 없습니다.`);
      continue;
    }
    const at = `${path}.${name}.${SECRET_KEY.environments}`;
    for (const env of memory.environments) {
      if (secret.environments[env] === undefined) {
        errors.add(`${at}.${env}: ${env} 환경의 Redis 설정을 지정해야 합니다.`);
      }
    }
    for (const env of Object.keys(secret.environments)) {
      if (!memory.environments.some((candidate) => candidate === env)) {
        errors.add(`${at}.${env}: ${name} 메모리 저장소에 ${env} 환경이 없습니다.`);
      }
    }
  }
  errors.throwIfAny(SECRET_ERROR_TITLE);
}

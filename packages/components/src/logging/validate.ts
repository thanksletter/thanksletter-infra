import type { ServicesSpec } from "../container-service";
import { ENVS, type Env, isEnv } from "../env";
import type { NetworkSpec } from "../network";
import { ConfigErrors, FieldReader, type Fields, parseNamedSpecs } from "../validation";
import type { ElkSpec, KafkaSpec, LoggingSpec, LoggingsSpec } from "./spec";

const ERROR_TITLE = "로그 수집 설정이 올바르지 않습니다";
const ARM_INSTANCE_TYPE_PATTERN = /^[a-z][0-9]+g[a-z]*\.[a-z0-9]+$/;
const VOLUME_SIZE = { min: 16, max: 256, fallback: 16 };
const MEMORY_MB = { min: 256, max: 31744, fallback: 256 };
const PARTITIONS = { min: 1, max: 12, fallback: 1 };
const RETENTION_HOURS = { min: 1, max: 168, fallback: 1 };
const RETENTION_MB = { min: 64, max: 10240, fallback: 64 };
const MIN_ITEMS = 1;
const NAT_EGRESS = "nat";
const DEFAULT_PROTECT = false;
const MB_PER_GB = 1024;
const MAX_LOG_DISK_RATIO = 0.7;

const LOGGING_KEYS = ["subnetGroup", "az", "clients", "environments", "kafka", "elk", "protect"] as const satisfies readonly (keyof LoggingSpec)[];
const KAFKA_KEYS = [
  "instanceType",
  "volumeSize",
  "heapMb",
  "containerMemoryMb",
  "partitions",
  "retentionHours",
  "retentionMbPerPartition",
] as const satisfies readonly (keyof KafkaSpec)[];
const ELK_KEYS = [
  "instanceType",
  "volumeSize",
  "elasticsearchHeapMb",
  "elasticsearchMemoryMb",
  "logstashHeapMb",
  "logstashMemoryMb",
  "kibanaHeapMb",
  "kibanaMemoryMb",
] as const satisfies readonly (keyof ElkSpec)[];

function parseInstanceType(reader: FieldReader): string {
  const value = reader.string("instanceType");
  if (value !== "" && !ARM_INSTANCE_TYPE_PATTERN.test(value)) {
    reader.errors.add(`${reader.at("instanceType")}: ${value} 는 ARM(Graviton) 인스턴스 유형이 아닙니다.`);
  }
  return value;
}

function parseEnvironments(reader: FieldReader): Env[] {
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

function parseMemory(reader: FieldReader, heapKey: string, memoryKey: string): [number, number] {
  const heap = reader.integer(heapKey, MEMORY_MB);
  const memory = reader.integer(memoryKey, MEMORY_MB);
  if (heap >= memory) {
    reader.errors.add(`${reader.at(heapKey)}: ${memoryKey} 보다 작아야 합니다.`);
  }
  return [heap, memory];
}

function parseKafka(reader: FieldReader): KafkaSpec {
  const [heapMb, containerMemoryMb] = parseMemory(reader, "heapMb", "containerMemoryMb");
  return {
    instanceType: parseInstanceType(reader),
    volumeSize: reader.integer("volumeSize", VOLUME_SIZE),
    heapMb,
    containerMemoryMb,
    partitions: reader.integer("partitions", PARTITIONS),
    retentionHours: reader.integer("retentionHours", RETENTION_HOURS),
    retentionMbPerPartition: reader.integer("retentionMbPerPartition", RETENTION_MB),
  };
}

function parseElk(reader: FieldReader): ElkSpec {
  const [elasticsearchHeapMb, elasticsearchMemoryMb] = parseMemory(reader, "elasticsearchHeapMb", "elasticsearchMemoryMb");
  const [logstashHeapMb, logstashMemoryMb] = parseMemory(reader, "logstashHeapMb", "logstashMemoryMb");
  const [kibanaHeapMb, kibanaMemoryMb] = parseMemory(reader, "kibanaHeapMb", "kibanaMemoryMb");
  return {
    instanceType: parseInstanceType(reader),
    volumeSize: reader.integer("volumeSize", VOLUME_SIZE),
    elasticsearchHeapMb,
    elasticsearchMemoryMb,
    logstashHeapMb,
    logstashMemoryMb,
    kibanaHeapMb,
    kibanaMemoryMb,
  };
}

function parseSection<T>(
  reader: FieldReader,
  entry: Fields,
  key: "kafka" | "elk",
  keys: readonly string[],
  parse: (section: FieldReader) => T,
): T {
  const section = FieldReader.of(entry[key], reader.at(key), keys, reader.errors);
  return section === null ? reader.errors.fail(ERROR_TITLE) : parse(section);
}

export function parseLoggingsSpec(value: unknown, path = "loggings"): LoggingsSpec {
  return parseNamedSpecs(value, path, LOGGING_KEYS, ERROR_TITLE, (reader, entry) => {
    const environments = parseEnvironments(reader);
    const kafka = parseSection(reader, entry, "kafka", KAFKA_KEYS, parseKafka);
    const logMb = environments.length * kafka.partitions * kafka.retentionMbPerPartition;
    if (logMb > kafka.volumeSize * MB_PER_GB * MAX_LOG_DISK_RATIO) {
      reader.errors.add(`${reader.at("kafka")}: 토픽 보관 용량(${logMb}MB)이 디스크의 70%를 초과합니다.`);
    }
    return {
      subnetGroup: reader.string("subnetGroup"),
      az: reader.string("az"),
      clients: reader.stringList("clients", MIN_ITEMS),
      environments,
      kafka,
      elk: parseSection(reader, entry, "elk", ELK_KEYS, parseElk),
      protect: reader.boolean("protect", DEFAULT_PROTECT),
    };
  });
}

export interface LoggingReferences {
  network: NetworkSpec;
  services: ServicesSpec;
}

export function validateLoggingsSpec(specs: LoggingsSpec, references: LoggingReferences, path = "loggings"): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(specs)) {
    const at = `${path}.${name}`;
    const group = references.network.subnetGroups.find((candidate) => candidate.name === spec.subnetGroup);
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
    for (const client of spec.clients) {
      if (!(client in references.services)) {
        errors.add(`${at}.clients: ${client} 서비스가 없습니다.`);
      }
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}

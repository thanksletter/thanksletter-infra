import type { ServicesSpec } from "../container-service";
import type { NetworkSpec } from "../network";
import { parseEnvironments, parseInstanceType, validatePlacement } from "../server";
import { ConfigErrors, FieldReader, type Fields, parseNamedSpecs } from "../validation";
import type { ElkSpec, KafkaSpec, LoggingSpec, LoggingsSpec } from "./spec";

const ERROR_TITLE = "로그 수집 설정이 올바르지 않습니다";
const VOLUME_SIZE = { min: 16, max: 256, fallback: 16 };
const MEMORY_MB = { min: 256, max: 31744, fallback: 256 };
const PARTITIONS = { min: 1, max: 12, fallback: 1 };
const RETENTION_HOURS = { min: 1, max: 168, fallback: 1 };
const RETENTION_MB = { min: 64, max: 10240, fallback: 64 };
const MIN_ITEMS = 1;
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
    validatePlacement(errors, at, spec, references.network);
    for (const client of spec.clients) {
      if (!(client in references.services)) {
        errors.add(`${at}.clients: ${client} 서비스가 없습니다.`);
      }
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}

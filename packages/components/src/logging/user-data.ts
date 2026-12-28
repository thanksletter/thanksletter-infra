import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Env } from "../env";
import type { ElkSpec, KafkaSpec } from "./spec";

const FILES_DIR = join(__dirname, "files");
export const LOGGING_APP_DIR = "/opt/thanksletter-logging";
export const KAFKA_CLIENT_PORT = 9094;
export const KAFKA_CONSUMER_GROUP = "thanksletter-logstash";
const TOPIC_PREFIX = "thanksletter-log-";
export const MAX_USER_DATA_BYTES = 16384;

const SERVICE_FILE = "thanksletter-logging.service";
const COMMON_FILES = ["common.sh", "artifact-versions.sh", SERVICE_FILE];
const KAFKA_FILES = ["compose.yaml", "configure-topics.sh", "setup.sh"];
const ELK_FILES = [
  "compose.yaml",
  "logstash.yml",
  "pipeline/logs.conf",
  "index-lifecycle.json",
  "index-template.json",
  "configure-elasticsearch.sh",
  "setup.sh",
];
const MS_PER_HOUR = 3_600_000;
const BYTES_PER_MB = 1_048_576;

export interface KafkaUserDataArgs extends KafkaSpec {
  region: string;
  clusterId: string;
  environments: Env[];
  producerSecretArns: string[];
  consumerSecretArn: string;
}

export interface ElkUserDataArgs extends ElkSpec {
  region: string;
  bootstrapServers: string;
  environments: Env[];
  consumerSecretArn: string;
  elkSecretArn: string;
}

export function logTopicName(env: Env): string {
  return `${TOPIC_PREFIX}${env}`;
}

export function logProducerName(env: Env): string {
  return `producer-${env}`;
}

function writeFile(path: string, content: string): string {
  return `echo '${Buffer.from(content).toString("base64")}' | base64 -d > "${LOGGING_APP_DIR}/${path}"`;
}

function settings(values: Record<string, string | number>): string {
  return `${Object.entries(values)
    .map(([name, value]) => `${name}='${value}'`)
    .join("\n")}\n`;
}

function bootScript(directory: string, files: string[], values: Record<string, string | number>): string {
  return [
    "#!/bin/bash",
    "set -euo pipefail",
    "umask 077",
    `install -d -m 0755 "${LOGGING_APP_DIR}" "${LOGGING_APP_DIR}/pipeline"`,
    writeFile("settings.env", settings(values)),
    ...COMMON_FILES.map((file) => writeFile(file, readFileSync(join(FILES_DIR, file), "utf8"))),
    ...files.map((file) => writeFile(file, readFileSync(join(FILES_DIR, directory, file), "utf8"))),
    `install -m 0644 "${LOGGING_APP_DIR}/${SERVICE_FILE}" "/etc/systemd/system/${SERVICE_FILE}"`,
    "systemctl daemon-reload",
    `systemctl enable --now --no-block "${SERVICE_FILE}"`,
    "",
  ].join("\n");
}

export function kafkaBootScript(args: KafkaUserDataArgs): string {
  return bootScript("kafka", KAFKA_FILES, {
    AWS_REGION: args.region,
    KAFKA_PORT: KAFKA_CLIENT_PORT,
    KAFKA_CLUSTER_ID: args.clusterId,
    KAFKA_HEAP_MB: args.heapMb,
    KAFKA_MEMORY_MB: args.containerMemoryMb,
    LOG_ENVIRONMENTS: args.environments.join(" "),
    TOPIC_PREFIX,
    TOPIC_PARTITIONS: args.partitions,
    TOPIC_RETENTION_MS: args.retentionHours * MS_PER_HOUR,
    TOPIC_RETENTION_BYTES: args.retentionMbPerPartition * BYTES_PER_MB,
    CONSUMER_GROUP: KAFKA_CONSUMER_GROUP,
    PRODUCER_SECRET_ARNS: args.environments.map((env, index) => `${env}=${args.producerSecretArns[index]}`).join(" "),
    CONSUMER_SECRET_ARN: args.consumerSecretArn,
  });
}

export function elkBootScript(args: ElkUserDataArgs): string {
  return bootScript("elk", ELK_FILES, {
    AWS_REGION: args.region,
    ELASTICSEARCH_HEAP_MB: args.elasticsearchHeapMb,
    ELASTICSEARCH_MEMORY_MB: args.elasticsearchMemoryMb,
    LOGSTASH_HEAP_MB: args.logstashHeapMb,
    LOGSTASH_MEMORY_MB: args.logstashMemoryMb,
    KIBANA_HEAP_MB: args.kibanaHeapMb,
    KIBANA_MEMORY_MB: args.kibanaMemoryMb,
    KAFKA_BOOTSTRAP_SERVERS: args.bootstrapServers,
    KAFKA_TOPICS_PATTERN: args.environments.map(logTopicName).join("|"),
    KAFKA_CONSUMER_GROUP: KAFKA_CONSUMER_GROUP,
    CONSUMER_SECRET_ARN: args.consumerSecretArn,
    ELK_SECRET_ARN: args.elkSecretArn,
  });
}

export function compressUserData(script: string): string {
  const compressed = gzipSync(script, { level: 9 });
  if (compressed.length > MAX_USER_DATA_BYTES) {
    throw new Error(`사용자 데이터가 ${MAX_USER_DATA_BYTES}바이트를 초과했습니다: ${compressed.length}`);
  }
  return compressed.toString("base64");
}

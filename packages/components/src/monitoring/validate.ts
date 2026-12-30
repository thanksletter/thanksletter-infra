import type { ServicesSpec } from "../container-service";
import type { LoggingsSpec } from "../logging";
import type { NetworkSpec } from "../network";
import { parseEnvironments, parseInstanceType, validatePlacement } from "../server";
import { ConfigErrors, parseNamedSpecs } from "../validation";
import type { MonitoringSpec, MonitoringsSpec } from "./spec";

const ERROR_TITLE = "모니터링 설정이 올바르지 않습니다";
const VOLUME_SIZE = { min: 16, max: 256, fallback: 16 };
const RETENTION_DAYS = { min: 1, max: 90, fallback: 1 };
const RETENTION_SIZE_GB = { min: 1, max: 200, fallback: 1 };
const MEMORY_MB = { min: 256, max: 31744, fallback: 256 };
const MIN_ITEMS = 1;
const DEFAULT_PROTECT = false;
const MAX_METRIC_DISK_RATIO = 0.6;

const MONITORING_KEYS = [
  "subnetGroup",
  "az",
  "clients",
  "environments",
  "logging",
  "instanceType",
  "volumeSize",
  "retentionDays",
  "retentionSizeGb",
  "prometheusMemoryMb",
  "grafanaMemoryMb",
  "protect",
] as const satisfies readonly (keyof MonitoringSpec)[];

export function parseMonitoringsSpec(value: unknown, path = "monitorings"): MonitoringsSpec {
  return parseNamedSpecs(value, path, MONITORING_KEYS, ERROR_TITLE, (reader) => {
    const volumeSize = reader.integer("volumeSize", VOLUME_SIZE);
    const retentionSizeGb = reader.integer("retentionSizeGb", RETENTION_SIZE_GB);
    if (retentionSizeGb > volumeSize * MAX_METRIC_DISK_RATIO) {
      reader.errors.add(`${reader.at("retentionSizeGb")}: 지표 보관 용량(${retentionSizeGb}GB)이 디스크의 60%를 초과합니다.`);
    }
    return {
      subnetGroup: reader.string("subnetGroup"),
      az: reader.string("az"),
      clients: reader.stringList("clients", MIN_ITEMS),
      environments: parseEnvironments(reader),
      logging: reader.string("logging"),
      instanceType: parseInstanceType(reader),
      volumeSize,
      retentionDays: reader.integer("retentionDays", RETENTION_DAYS),
      retentionSizeGb,
      prometheusMemoryMb: reader.integer("prometheusMemoryMb", MEMORY_MB),
      grafanaMemoryMb: reader.integer("grafanaMemoryMb", MEMORY_MB),
      protect: reader.boolean("protect", DEFAULT_PROTECT),
    };
  });
}

export interface MonitoringReferences {
  network: NetworkSpec;
  services: ServicesSpec;
  loggings: LoggingsSpec;
}

export function validateMonitoringsSpec(
  specs: MonitoringsSpec,
  references: MonitoringReferences,
  path = "monitorings",
): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(specs)) {
    const at = `${path}.${name}`;
    validatePlacement(errors, at, spec, references.network);
    if (!(spec.logging in references.loggings)) {
      errors.add(`${at}.logging: ${spec.logging} 로그 수집 서버가 없습니다.`);
    }
    for (const client of spec.clients) {
      for (const env of spec.environments) {
        if (!references.services[client]?.environments.has(env)) {
          errors.add(`${at}.clients: ${client} 서비스의 ${env} 환경이 없습니다.`);
        }
      }
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}

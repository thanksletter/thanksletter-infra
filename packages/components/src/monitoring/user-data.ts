import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { KAFKA_CONSUMER_GROUP } from "../logging";
import type { MonitoringSpec } from "./spec";

const FILES_DIR = join(__dirname, "files");
const COMMON_FILE = join(__dirname, "../logging/files/common.sh");
export const MONITORING_APP_DIR = "/opt/thanksletter-monitoring";
export const METRICS_PORT = 9404;
const METRICS_ENDPOINT = "prometheus";
const LATENCY_BUCKETS = "50ms,100ms,200ms,300ms,500ms,1s,2s,5s";
const SERVICE_FILE = "thanksletter-monitoring.service";
const PROMETHEUS_FILE = "prometheus.yaml";
const FILE_END = "THANKSLETTER_FILE_END";
const FILES = [
  "artifact-versions.sh",
  "compose.yaml",
  "setup.sh",
  SERVICE_FILE,
  "rules.yaml",
  "provisioning/datasources/prometheus.yaml",
  "provisioning/dashboards/thanksletter.yaml",
  "dashboards/api.json",
  "dashboards/kafka.json",
];

export interface MonitoredService {
  name: string;
  environment: string;
}

export interface MonitoringUserDataArgs
  extends Pick<MonitoringSpec, "retentionDays" | "retentionSizeGb" | "prometheusMemoryMb" | "grafanaMemoryMb"> {
  region: string;
  clusterArn: string;
  services: MonitoredService[];
  bootstrapServers: string;
  consumerSecretArn: string;
  grafanaSecretArn: string;
}

export function metricsVariables(): Record<string, string> {
  return {
    MANAGEMENT_SERVER_PORT: String(METRICS_PORT),
    MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE: METRICS_ENDPOINT,
    MANAGEMENT_METRICS_DISTRIBUTION_SLO_HTTP_SERVER_REQUESTS: LATENCY_BUCKETS,
    SERVER_TOMCAT_MBEANREGISTRY_ENABLED: "true",
  };
}

function readFile(file: string): string {
  const content = readFileSync(join(FILES_DIR, file), "utf8");
  return file.endsWith(".json") ? `${JSON.stringify(JSON.parse(content))}\n` : content;
}

function render(content: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((rendered, [name, value]) => rendered.split(`\${${name}}`).join(value), content);
}

function writeFile(path: string, content: string): string {
  return `cat > "${MONITORING_APP_DIR}/${path}" <<'${FILE_END}'\n${content.trimEnd()}\n${FILE_END}`;
}

function environmentRules(services: MonitoredService[]): string {
  return services
    .map(({ name, environment }) =>
      [
        "      - source_labels: [__meta_ecs_service]",
        `        regex: ${name}`,
        "        target_label: environment",
        `        replacement: ${environment}`,
      ].join("\n"),
    )
    .join("\n");
}

export function monitoringBootScript(args: MonitoringUserDataArgs): string {
  const settings = {
    AWS_REGION: args.region,
    RETENTION_DAYS: args.retentionDays,
    RETENTION_SIZE_GB: args.retentionSizeGb,
    PROMETHEUS_MEMORY_MB: args.prometheusMemoryMb,
    GRAFANA_MEMORY_MB: args.grafanaMemoryMb,
    KAFKA_BOOTSTRAP_SERVERS: args.bootstrapServers,
    KAFKA_CONSUMER_GROUP,
    CONSUMER_SECRET_ARN: args.consumerSecretArn,
    GRAFANA_SECRET_ARN: args.grafanaSecretArn,
  };
  const prometheus = render(readFile(PROMETHEUS_FILE), {
    AWS_REGION: args.region,
    CLUSTER_ARN: args.clusterArn,
    METRICS_PORT: String(METRICS_PORT),
    SERVICES_PATTERN: args.services.map(({ name }) => name).join("|"),
    ENVIRONMENT_RULES: environmentRules(args.services),
  });
  const directories = [...new Set(FILES.map((file) => dirname(join(MONITORING_APP_DIR, file))))];
  return [
    "#!/bin/bash",
    "set -euo pipefail",
    "umask 022",
    `install -d -m 0755 ${directories.map((directory) => `"${directory}"`).join(" ")}`,
    writeFile("settings.env", Object.entries(settings).map(([name, value]) => `${name}='${value}'`).join("\n")),
    writeFile("common.sh", readFileSync(COMMON_FILE, "utf8")),
    writeFile(PROMETHEUS_FILE, prometheus),
    ...FILES.map((file) => writeFile(file, readFile(file))),
    `install -m 0644 "${MONITORING_APP_DIR}/${SERVICE_FILE}" "/etc/systemd/system/${SERVICE_FILE}"`,
    "systemctl daemon-reload",
    `systemctl enable --now --no-block "${SERVICE_FILE}"`,
    "",
  ].join("\n");
}

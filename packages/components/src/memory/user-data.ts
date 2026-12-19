import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Env } from "../env";

export const FILES_DIR = join(__dirname, "files");
export const SETUP_SCRIPT_PATH = join(FILES_DIR, "setup.sh");
export const COMPOSE_FILE_PATH = join(FILES_DIR, "compose.yaml");
export const ARTIFACTS_FILE_PATH = join(FILES_DIR, "artifact-versions.sh");
export const ACL_SCRIPT_PATH = join(FILES_DIR, "acl.sh");
export const ACL_SYNC_SCRIPT_PATH = join(FILES_DIR, "sync-acl.sh");
export const APP_DIR = "/opt/thanksletter-redis";
export const ENVS_DIR = `${APP_DIR}/envs`;

const CONTAINER_CONFIG_DIR = "/usr/local/etc/redis";
const MIME_BOUNDARY = "==THANKSLETTER-REDIS==";
const MEMSWAP_RATIO = 2;

export interface RedisConfigArgs {
  port: number;
  redisConfig: Record<string, string>;
}

export interface RedisInstanceArgs extends RedisConfigArgs {
  env: Env;
  secretArn: string;
  containerMemoryMb: number;
}

export interface MemoryUserDataArgs {
  region: string;
  artifactBucket: string;
  secretsEndpointUrl: string;
  swapMb: number;
  instances: RedisInstanceArgs[];
}

export function redisConfig(args: RedisConfigArgs): string {
  return [
    `port ${args.port}`,
    `aclfile ${CONTAINER_CONFIG_DIR}/users.acl`,
    ...Object.entries(args.redisConfig).map(([name, value]) => `${name} ${value}`),
    "",
  ].join("\n");
}

export function settingsEnv(args: MemoryUserDataArgs): string {
  return [
    `AWS_REGION=${args.region}`,
    `ARTIFACT_BUCKET=${args.artifactBucket}`,
    `SECRETS_ENDPOINT_URL=${args.secretsEndpointUrl}`,
    `SWAP_MB=${args.swapMb}`,
    "",
  ].join("\n");
}

export function redisEnv(args: RedisInstanceArgs): string {
  return [
    `REDIS_ENV=${args.env}`,
    `SECRET_ARN=${args.secretArn}`,
    `REDIS_PORT=${args.port}`,
    `CONTAINER_MEMORY_MB=${args.containerMemoryMb}`,
    `CONTAINER_MEMSWAP_MB=${args.containerMemoryMb * MEMSWAP_RATIO}`,
    "",
  ].join("\n");
}

function writeFile(path: string, content: string): string {
  return `echo '${Buffer.from(content).toString("base64")}' | base64 -d > "${path}"`;
}

export function bootScript(args: MemoryUserDataArgs): string {
  return [
    "#!/bin/bash",
    "set -euo pipefail",
    "umask 077",
    `rm -rf "${ENVS_DIR}"`,
    `install -d -m 0700 "${APP_DIR}"`,
    writeFile(`${APP_DIR}/settings.env`, settingsEnv(args)),
    writeFile(`${APP_DIR}/artifact-versions.sh`, readFileSync(ARTIFACTS_FILE_PATH, "utf8")),
    writeFile(`${APP_DIR}/compose.yaml`, readFileSync(COMPOSE_FILE_PATH, "utf8")),
    writeFile(`${APP_DIR}/acl.sh`, readFileSync(ACL_SCRIPT_PATH, "utf8")),
    writeFile(`${APP_DIR}/sync-acl.sh`, readFileSync(ACL_SYNC_SCRIPT_PATH, "utf8")),
    writeFile(`${APP_DIR}/setup.sh`, readFileSync(SETUP_SCRIPT_PATH, "utf8")),
    ...args.instances.flatMap((instance) => [
      `install -d -m 0700 "${ENVS_DIR}/${instance.env}/config"`,
      writeFile(`${ENVS_DIR}/${instance.env}/redis.env`, redisEnv(instance)),
      writeFile(`${ENVS_DIR}/${instance.env}/config/redis.conf`, redisConfig(instance)),
    ]),
    `bash "${APP_DIR}/setup.sh"`,
    "",
  ].join("\n");
}

export function memoryUserData(args: MemoryUserDataArgs): string {
  return [
    `Content-Type: multipart/mixed; boundary="${MIME_BOUNDARY}"`,
    "MIME-Version: 1.0",
    "",
    `--${MIME_BOUNDARY}`,
    'Content-Type: text/cloud-config; charset="us-ascii"',
    "MIME-Version: 1.0",
    "Content-Transfer-Encoding: 7bit",
    'Content-Disposition: attachment; filename="cloud-config.txt"',
    "",
    "#cloud-config",
    "cloud_final_modules:",
    "  - [scripts-user, always]",
    "",
    `--${MIME_BOUNDARY}`,
    'Content-Type: text/x-shellscript; charset="us-ascii"',
    "MIME-Version: 1.0",
    "Content-Transfer-Encoding: 7bit",
    'Content-Disposition: attachment; filename="boot.sh"',
    "",
    bootScript(args).trimEnd(),
    `--${MIME_BOUNDARY}--`,
    "",
  ].join("\n");
}

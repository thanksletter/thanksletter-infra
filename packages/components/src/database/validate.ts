import { LOG_RETENTION_DAYS, type ServicesSpec } from "../container-service";
import type { NetworkSpec } from "../network";
import { ConfigErrors, FieldReader, isFields, readNamedEntries } from "../validation";
import type { DatabaseSecretSpec, DatabaseSecretsSpec, DatabaseSpec, DatabasesSpec } from "./spec";

const ERROR_TITLE = "데이터베이스 설정이 올바르지 않습니다";
const SECRET_ERROR_TITLE = "데이터베이스 비밀 설정이 올바르지 않습니다";
const ENGINE_VERSION_PATTERN = /^[0-9]+\.[0-9]+(\.[0-9]+)?$/;
const INSTANCE_CLASS_PATTERN = /^db\.[a-z0-9]+\.[a-z0-9]+$/;
const PARAMETER_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;
const MASTER_USERNAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,15}$/;
const BACKUP_WINDOW_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9]$/;
const MAINTENANCE_WINDOW_PATTERN =
  /^(mon|tue|wed|thu|fri|sat|sun):([01][0-9]|2[0-3]):[0-5][0-9]-(mon|tue|wed|thu|fri|sat|sun):([01][0-9]|2[0-3]):[0-5][0-9]$/;
const ALLOCATED_STORAGE = { min: 20, max: 65536, fallback: 20 };
const MAX_ALLOCATED_STORAGE = { min: 0, max: 65536, fallback: 0 };
const BACKUP_RETENTION_DAYS = { min: 1, max: 35, fallback: 7 };
const DATABASE_PORT = { min: 1150, max: 65535, fallback: 1150 };
const OPTIONAL_LIST = 0;
const ANY_DAYS = { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 7 };
const LOG_EXPORTS = ["audit", "error", "general", "slowquery", "iam-db-auth-error"];
const MIN_AZS = 2;
const ISOLATED_EGRESS = "none";
const DEFAULT_PROTECT = false;

const DATABASE_KEY = {
  engineVersion: "engineVersion",
  instanceClass: "instanceClass",
  allocatedStorage: "allocatedStorage",
  maxAllocatedStorage: "maxAllocatedStorage",
  subnetGroup: "subnetGroup",
  backupRetentionDays: "backupRetentionDays",
  parameters: "parameters",
  logExports: "logExports",
  logRetentionDays: "logRetentionDays",
  clients: "clients",
  protect: "protect",
} as const satisfies { [K in keyof DatabaseSpec]-?: K };
const DATABASE_KEYS: readonly string[] = Object.values(DATABASE_KEY);

const SECRET_KEY = {
  port: "port",
  masterUsername: "masterUsername",
  backupWindow: "backupWindow",
  maintenanceWindow: "maintenanceWindow",
} as const satisfies { [K in keyof DatabaseSecretSpec]-?: K };
const SECRET_KEYS: readonly string[] = Object.values(SECRET_KEY);

export function parameterGroupFamily(engineVersion: string): string {
  const [major, minor] = engineVersion.split(".");
  return `mysql${major}.${minor}`;
}

function parsePattern(reader: FieldReader, key: string, pattern: RegExp, label: string): string {
  const value = reader.string(key);
  if (value !== "" && !pattern.test(value)) {
    reader.errors.add(`${reader.at(key)}: ${value} 는 올바른 ${label} 형식이 아닙니다.`);
  }
  return value;
}

function parseStorage(reader: FieldReader): { allocatedStorage: number; maxAllocatedStorage: number } {
  const allocatedStorage = reader.integer(DATABASE_KEY.allocatedStorage, ALLOCATED_STORAGE);
  const maxAllocatedStorage = reader.integer(DATABASE_KEY.maxAllocatedStorage, MAX_ALLOCATED_STORAGE);
  if (maxAllocatedStorage !== 0 && maxAllocatedStorage <= allocatedStorage) {
    reader.errors.add(
      `${reader.at(DATABASE_KEY.maxAllocatedStorage)}: ${DATABASE_KEY.allocatedStorage} 보다 크거나 0 이어야 합니다.`,
    );
  }
  return { allocatedStorage, maxAllocatedStorage };
}

function parseParameters(reader: FieldReader, value: unknown): Record<string, string> {
  const at = reader.at(DATABASE_KEY.parameters);
  if (value === undefined) {
    return {};
  }
  if (!isFields(value)) {
    reader.errors.add(`${at}: 이름: 값 형태로 지정해야 합니다.`);
    return {};
  }
  const parameters: Record<string, string> = {};
  for (const [name, parameter] of Object.entries(value)) {
    if (!PARAMETER_NAME_PATTERN.test(name)) {
      reader.errors.add(`${at}.${name}: 파라미터 이름은 영문 소문자, 숫자, 밑줄만 사용할 수 있습니다.`);
      continue;
    }
    if (typeof parameter !== "string" || parameter === "") {
      reader.errors.add(`${at}.${name}: 값을 문자열로 지정해야 합니다.`);
      continue;
    }
    parameters[name] = parameter;
  }
  return parameters;
}

function parseLogExports(reader: FieldReader): string[] {
  const logExports = reader.stringList(DATABASE_KEY.logExports, OPTIONAL_LIST);
  logExports.forEach((logExport, index) => {
    if (!LOG_EXPORTS.includes(logExport)) {
      reader.errors.add(`${reader.at(DATABASE_KEY.logExports)}[${index}]: ${LOG_EXPORTS.join(", ")} 중 하나여야 합니다.`);
    }
  });
  return logExports;
}

function parseLogRetentionDays(reader: FieldReader): number {
  const days = reader.integer(DATABASE_KEY.logRetentionDays, ANY_DAYS);
  if (!LOG_RETENTION_DAYS.includes(days)) {
    reader.errors.add(`${reader.at(DATABASE_KEY.logRetentionDays)}: ${LOG_RETENTION_DAYS.join(", ")} 중 하나여야 합니다.`);
  }
  return days;
}

export function parseDatabasesSpec(value: unknown, path = "databases"): DatabasesSpec {
  const errors = new ConfigErrors();
  const specs: DatabasesSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, DATABASE_KEYS, errors);
    if (reader === null || !isFields(entry)) {
      continue;
    }
    specs[name] = {
      engineVersion: parsePattern(reader, DATABASE_KEY.engineVersion, ENGINE_VERSION_PATTERN, "엔진 버전"),
      instanceClass: parsePattern(reader, DATABASE_KEY.instanceClass, INSTANCE_CLASS_PATTERN, "인스턴스 클래스"),
      ...parseStorage(reader),
      subnetGroup: reader.string(DATABASE_KEY.subnetGroup),
      backupRetentionDays: reader.integer(DATABASE_KEY.backupRetentionDays, BACKUP_RETENTION_DAYS),
      parameters: parseParameters(reader, entry[DATABASE_KEY.parameters]),
      logExports: parseLogExports(reader),
      logRetentionDays: parseLogRetentionDays(reader),
      clients: reader.stringList(DATABASE_KEY.clients, OPTIONAL_LIST),
      protect: reader.boolean(DATABASE_KEY.protect, DEFAULT_PROTECT),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

export interface DatabaseReferences {
  network: NetworkSpec;
  services: ServicesSpec;
}

export function validateDatabasesSpec(specs: DatabasesSpec, references: DatabaseReferences, path = "databases"): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(specs)) {
    const at = `${path}.${name}`;
    const group = references.network.subnetGroups.find((g) => g.name === spec.subnetGroup);
    if (group === undefined) {
      errors.add(`${at}.${DATABASE_KEY.subnetGroup}: ${spec.subnetGroup} 서브넷 그룹이 없습니다.`);
    } else {
      if (group.egress !== ISOLATED_EGRESS) {
        errors.add(`${at}.${DATABASE_KEY.subnetGroup}: egress가 ${ISOLATED_EGRESS}인 서브넷 그룹에만 배치할 수 있습니다.`);
      }
      const azs = new Set(group.subnets.map((subnet) => subnet.az));
      if (azs.size < MIN_AZS) {
        errors.add(`${at}.${DATABASE_KEY.subnetGroup}: 서로 다른 AZ의 서브넷이 ${MIN_AZS}개 이상 있어야 합니다.`);
      }
    }
    for (const client of spec.clients) {
      if (!(client in references.services)) {
        errors.add(`${at}.${DATABASE_KEY.clients}: ${client} 서비스가 없습니다.`);
      }
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}

export function parseDatabaseSecretsSpec(value: unknown, path = "databaseSecrets"): DatabaseSecretsSpec {
  const errors = new ConfigErrors();
  const specs: DatabaseSecretsSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, SECRET_KEYS, errors);
    if (reader === null) {
      continue;
    }
    if (!reader.has(SECRET_KEY.port)) {
      errors.add(`${reader.at(SECRET_KEY.port)}: 값을 지정해야 합니다.`);
    }
    specs[name] = {
      port: reader.integer(SECRET_KEY.port, DATABASE_PORT),
      masterUsername: parsePattern(reader, SECRET_KEY.masterUsername, MASTER_USERNAME_PATTERN, "마스터 계정 이름"),
      backupWindow: parsePattern(reader, SECRET_KEY.backupWindow, BACKUP_WINDOW_PATTERN, "백업 시간"),
      maintenanceWindow: parsePattern(reader, SECRET_KEY.maintenanceWindow, MAINTENANCE_WINDOW_PATTERN, "점검 시간"),
    };
  }
  errors.throwIfAny(SECRET_ERROR_TITLE);
  return specs;
}

export function validateDatabaseSecretsSpec(
  secrets: DatabaseSecretsSpec,
  databases: DatabasesSpec,
  path = "databaseSecrets",
): void {
  const errors = new ConfigErrors();
  for (const name of Object.keys(databases)) {
    if (!(name in secrets)) {
      errors.add(`${path}.${name}: ${name} 데이터베이스의 비밀 설정을 지정해야 합니다.`);
    }
  }
  for (const name of Object.keys(secrets)) {
    if (!(name in databases)) {
      errors.add(`${path}.${name}: ${name} 데이터베이스가 없습니다.`);
    }
  }
  errors.throwIfAny(SECRET_ERROR_TITLE);
}

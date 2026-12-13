import type { CertificateSpec } from "../certificate";
import type { RepositoriesSpec } from "../container-registry";
import { normalizeDomain } from "../domain";
import { ENVS, type Env, isEnv } from "../env";
import type { EnvironmentsSpec } from "../environment";
import type { LoadBalancersSpec } from "../load-balancer";
import type { NetworkSpec } from "../network";
import { ConfigErrors, FieldReader, isFields, readNamedEntries } from "../validation";
import type { ContainerPortsSpec, ServiceEnvironmentSpec, ServicesSpec, ServiceSpec } from "./spec";

const ERROR_TITLE = "컨테이너 서비스 설정이 올바르지 않습니다";
const PORTS_ERROR_TITLE = "컨테이너 포트 설정이 올바르지 않습니다";
const CONTAINER_PORT = { min: 1, max: 65535, fallback: 1 };
const DESIRED_COUNT = { min: 0, max: 10, fallback: 1 };
const LISTENER_PRIORITY = { min: 1, max: 50000, fallback: 1 };
const DEFAULT_LOG_RETENTION_DAYS = 7;
export const LOG_RETENTION_DAYS = [
  1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653,
];
const FARGATE_MEMORY: ReadonlyMap<number, readonly number[]> = new Map([
  [256, [512, 1024, 2048]],
  [512, steps(1024, 4096, 1024)],
  [1024, steps(2048, 8192, 1024)],
  [2048, steps(4096, 16384, 1024)],
  [4096, steps(8192, 30720, 1024)],
]);
const ANY_INTEGER = { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 };
const PATH_PREFIX = "/";
const MIN_HOSTS = 1;
const MAX_HOSTS = 3;
const MAX_HOST_LENGTH = 128;
const HOST_PATTERN = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;
const WILDCARD_PREFIX = "*.";
const DEFAULT_PROTECT = false;
const NAT_EGRESS = "nat";

const SERVICE_KEY = {
  repository: "repository",
  loadBalancer: "loadBalancer",
  subnetGroup: "subnetGroup",
  healthCheckPath: "healthCheckPath",
  cpu: "cpu",
  memory: "memory",
  logRetentionDays: "logRetentionDays",
  environments: "environments",
  protect: "protect",
} as const satisfies { [K in keyof ServiceSpec]-?: K };
const SERVICE_KEYS: readonly string[] = Object.values(SERVICE_KEY);

const ENVIRONMENT_KEY = {
  desiredCount: "desiredCount",
  hosts: "hosts",
  listenerPriority: "listenerPriority",
} as const satisfies { [K in keyof ServiceEnvironmentSpec]-?: K };
const ENVIRONMENT_KEYS: readonly string[] = Object.values(ENVIRONMENT_KEY);

function steps(min: number, max: number, step: number): number[] {
  const values: number[] = [];
  for (let value = min; value <= max; value += step) {
    values.push(value);
  }
  return values;
}

function requiredInteger(reader: FieldReader, key: string, rule: typeof CONTAINER_PORT): number {
  if (!reader.has(key)) {
    reader.errors.add(`${reader.at(key)}: 값을 지정해야 합니다.`);
    return rule.fallback;
  }
  return reader.integer(key, rule);
}

function parseHealthCheckPath(reader: FieldReader): string {
  const path = reader.string(SERVICE_KEY.healthCheckPath);
  if (path !== "" && !path.startsWith(PATH_PREFIX)) {
    reader.errors.add(`${reader.at(SERVICE_KEY.healthCheckPath)}: ${PATH_PREFIX} 로 시작해야 합니다.`);
  }
  return path;
}

function parseTaskSize(reader: FieldReader): { cpu: number; memory: number } {
  const cpu = requiredInteger(reader, SERVICE_KEY.cpu, ANY_INTEGER);
  const memory = requiredInteger(reader, SERVICE_KEY.memory, ANY_INTEGER);
  const memories = FARGATE_MEMORY.get(cpu);
  if (memories === undefined) {
    reader.errors.add(`${reader.at(SERVICE_KEY.cpu)}: ${[...FARGATE_MEMORY.keys()].join(", ")} 중 하나여야 합니다.`);
    return { cpu, memory };
  }
  if (!memories.includes(memory)) {
    reader.errors.add(`${reader.at(SERVICE_KEY.memory)}: cpu ${cpu} 에는 ${memories.join(", ")} 중 하나를 지정해야 합니다.`);
  }
  return { cpu, memory };
}

function parseLogRetentionDays(reader: FieldReader): number {
  const days = reader.integer(SERVICE_KEY.logRetentionDays, { ...ANY_INTEGER, fallback: DEFAULT_LOG_RETENTION_DAYS });
  if (!LOG_RETENTION_DAYS.includes(days)) {
    reader.errors.add(`${reader.at(SERVICE_KEY.logRetentionDays)}: ${LOG_RETENTION_DAYS.join(", ")} 중 하나여야 합니다.`);
  }
  return days;
}

function parseHosts(reader: FieldReader): string[] {
  const at = reader.at(ENVIRONMENT_KEY.hosts);
  const hosts = reader.stringList(ENVIRONMENT_KEY.hosts, MIN_HOSTS).map(normalizeDomain);
  if (hosts.length > MAX_HOSTS) {
    reader.errors.add(`${at}: 리스너 규칙 하나에는 호스트를 ${MAX_HOSTS}개까지 지정할 수 있습니다.`);
  }
  for (const host of hosts) {
    if (host.length > MAX_HOST_LENGTH || !HOST_PATTERN.test(host)) {
      reader.errors.add(`${at}: ${host} 는 올바른 도메인이 아닙니다.`);
    }
  }
  return hosts;
}

function parseEnvironments(reader: FieldReader, entry: Record<string, unknown>): Map<Env, ServiceEnvironmentSpec> {
  const path = reader.at(SERVICE_KEY.environments);
  const environments = new Map<Env, ServiceEnvironmentSpec>();
  for (const [name, value] of readNamedEntries(entry[SERVICE_KEY.environments], path, reader.errors)) {
    if (!isEnv(name)) {
      reader.errors.add(`${path}.${name}: 환경 이름은 ${ENVS.join(", ")} 중 하나여야 합니다.`);
      continue;
    }
    const envReader = FieldReader.of(value, `${path}.${name}`, ENVIRONMENT_KEYS, reader.errors);
    if (envReader === null) {
      continue;
    }
    environments.set(name, {
      desiredCount: envReader.integer(ENVIRONMENT_KEY.desiredCount, DESIRED_COUNT),
      hosts: parseHosts(envReader),
      listenerPriority: requiredInteger(envReader, ENVIRONMENT_KEY.listenerPriority, LISTENER_PRIORITY),
    });
  }
  return environments;
}

export function parseServicesSpec(value: unknown, path = "services"): ServicesSpec {
  const errors = new ConfigErrors();
  const specs: ServicesSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, SERVICE_KEYS, errors);
    if (reader === null || !isFields(entry)) {
      continue;
    }
    specs[name] = {
      repository: reader.string(SERVICE_KEY.repository),
      loadBalancer: reader.string(SERVICE_KEY.loadBalancer),
      subnetGroup: reader.string(SERVICE_KEY.subnetGroup),
      healthCheckPath: parseHealthCheckPath(reader),
      ...parseTaskSize(reader),
      logRetentionDays: parseLogRetentionDays(reader),
      environments: parseEnvironments(reader, entry),
      protect: reader.boolean(SERVICE_KEY.protect, DEFAULT_PROTECT),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

export interface ServiceReferences {
  network: NetworkSpec;
  certificate: CertificateSpec;
  loadBalancers: LoadBalancersSpec;
  repositories: RepositoriesSpec;
  environments: EnvironmentsSpec;
}

export function coversHost(certificate: CertificateSpec, host: string): boolean {
  return [certificate.domainName, ...certificate.subjectAlternativeNames].some((name) => {
    if (!name.startsWith(WILDCARD_PREFIX)) {
      return name === host;
    }
    const base = name.slice(WILDCARD_PREFIX.length);
    const label = host.slice(0, host.length - base.length - 1);
    return host.endsWith(`.${base}`) && label !== "" && !label.includes(".");
  });
}

export function validateServicesSpec(specs: ServicesSpec, references: ServiceReferences, path = "services"): void {
  const errors = new ConfigErrors();
  const priorityOwners = new Map<string, string>();
  const hostOwners = new Map<string, string>();
  for (const [name, spec] of Object.entries(specs)) {
    const at = `${path}.${name}`;
    if (!(spec.repository in references.repositories)) {
      errors.add(`${at}.${SERVICE_KEY.repository}: ${spec.repository} 컨테이너 저장소가 없습니다.`);
    }
    if (!(spec.loadBalancer in references.loadBalancers)) {
      errors.add(`${at}.${SERVICE_KEY.loadBalancer}: ${spec.loadBalancer} 로드 밸런서가 없습니다.`);
    }
    const group = references.network.subnetGroups.find((g) => g.name === spec.subnetGroup);
    if (group === undefined) {
      errors.add(`${at}.${SERVICE_KEY.subnetGroup}: ${spec.subnetGroup} 서브넷 그룹이 없습니다.`);
    } else if (group.egress !== NAT_EGRESS) {
      errors.add(`${at}.${SERVICE_KEY.subnetGroup}: egress가 ${NAT_EGRESS}인 서브넷 그룹에만 배치할 수 있습니다.`);
    }

    for (const [env, environment] of spec.environments) {
      const envAt = `${at}.${SERVICE_KEY.environments}.${env}`;
      const owner = `${name}.${env}`;
      const priorityKey = `${spec.loadBalancer}:${environment.listenerPriority}`;
      const priorityOwner = priorityOwners.get(priorityKey);
      if (priorityOwner !== undefined) {
        errors.add(`${envAt}.${ENVIRONMENT_KEY.listenerPriority}: ${environment.listenerPriority} 우선순위는 ${priorityOwner} 에서 이미 사용합니다.`);
      } else {
        priorityOwners.set(priorityKey, owner);
      }

      const dns = references.environments.get(env)?.dns ?? null;
      for (const host of environment.hosts) {
        const hostAt = `${envAt}.${ENVIRONMENT_KEY.hosts}`;
        const hostOwner = hostOwners.get(host);
        if (hostOwner !== undefined) {
          errors.add(`${hostAt}: ${host} 호스트는 ${hostOwner} 에서 이미 사용합니다.`);
        } else {
          hostOwners.set(host, owner);
        }
        if (!coversHost(references.certificate, host)) {
          errors.add(`${hostAt}: ${host} 는 인증서에 포함되지 않은 도메인입니다.`);
        }
        if (dns === null || !dns.records.includes(host)) {
          errors.add(`${hostAt}: ${host} 는 ${env} 환경의 DNS 레코드가 아닙니다.`);
        } else if (dns.loadBalancer !== spec.loadBalancer) {
          errors.add(`${hostAt}: ${host} 레코드는 ${dns.loadBalancer} 로드 밸런서를 가리킵니다.`);
        }
      }
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}

export function parseContainerPortsSpec(value: unknown, path = "containerPorts"): ContainerPortsSpec {
  const errors = new ConfigErrors();
  const specs: ContainerPortsSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const ports = new Map<Env, number>();
    for (const [env] of readNamedEntries(entry, `${path}.${name}`, errors)) {
      if (!isEnv(env)) {
        errors.add(`${path}.${name}.${env}: 환경 이름은 ${ENVS.join(", ")} 중 하나여야 합니다.`);
      }
    }
    const reader = FieldReader.of(entry, `${path}.${name}`, ENVS, errors);
    if (reader === null) {
      continue;
    }
    for (const env of ENVS) {
      if (reader.has(env)) {
        ports.set(env, reader.integer(env, CONTAINER_PORT));
      }
    }
    specs[name] = ports;
  }
  errors.throwIfAny(PORTS_ERROR_TITLE);
  return specs;
}

export function validateContainerPortsSpec(
  ports: ContainerPortsSpec,
  services: ServicesSpec,
  path = "containerPorts",
): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(services)) {
    for (const env of spec.environments.keys()) {
      if (ports[name]?.get(env) === undefined) {
        errors.add(`${path}.${name}.${env}: ${name} 서비스의 ${env} 컨테이너 포트를 지정해야 합니다.`);
      }
    }
  }
  for (const [name, envPorts] of Object.entries(ports)) {
    for (const env of envPorts.keys()) {
      if (services[name]?.environments.has(env) !== true) {
        errors.add(`${path}.${name}.${env}: ${name} 서비스에 ${env} 환경이 없습니다.`);
      }
    }
  }
  errors.throwIfAny(PORTS_ERROR_TITLE);
}

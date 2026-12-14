import { type DnsSpec, parseDnsSpec } from "../dns";
import { ENVS, type Env, isEnv } from "../env";
import type { LoadBalancersSpec } from "../load-balancer";
import { ConfigErrors, FieldReader, isFields, readNamedEntries } from "../validation";
import type { EnvironmentSpec, EnvironmentsSpec } from "./spec";

const ERROR_TITLE = "환경 설정이 올바르지 않습니다";

const ENVIRONMENT_KEY = {
  dns: "dns",
} as const satisfies { [K in keyof EnvironmentSpec]-?: K };
const ENVIRONMENT_KEYS: readonly string[] = Object.values(ENVIRONMENT_KEY);

function parseDnsList(reader: FieldReader, value: unknown): DnsSpec[] {
  if (!reader.has(ENVIRONMENT_KEY.dns)) {
    return [];
  }
  const at = reader.at(ENVIRONMENT_KEY.dns);
  if (!Array.isArray(value)) {
    reader.errors.add(`${at}: DNS 설정 목록을 지정해야 합니다.`);
    return [];
  }
  return value.map((dns: unknown, index) => parseDnsSpec(dns, `${at}[${index}]`));
}

export function parseEnvironmentsSpec(value: unknown, path = "environments"): EnvironmentsSpec {
  const errors = new ConfigErrors();
  const specs = new Map<Env, EnvironmentSpec>();
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    if (!isEnv(name)) {
      errors.add(`${path}.${name}: 환경 이름은 ${ENVS.join(", ")} 중 하나여야 합니다.`);
      continue;
    }
    const reader = FieldReader.of(entry, `${path}.${name}`, ENVIRONMENT_KEYS, errors);
    if (reader === null || !isFields(entry)) {
      continue;
    }
    specs.set(name, { dns: parseDnsList(reader, entry[ENVIRONMENT_KEY.dns]) });
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

export function validateEnvironmentsSpec(
  specs: EnvironmentsSpec,
  loadBalancers: LoadBalancersSpec,
  path = "environments",
): void {
  const errors = new ConfigErrors();
  const recordOwners = new Map<string, Env>();
  for (const [env, spec] of specs) {
    spec.dns.forEach((dns, index) => {
      const at = `${path}.${env}.${ENVIRONMENT_KEY.dns}[${index}]`;
      if (!(dns.loadBalancer in loadBalancers)) {
        errors.add(`${at}.loadBalancer: ${dns.loadBalancer} 로드 밸런서가 없습니다.`);
      }
      const entries = [
        ...dns.records.map((record) => ["records", record] as const),
        ...dns.redirects.map((record) => ["redirects", record] as const),
      ];
      for (const [key, record] of entries) {
        const owner = recordOwners.get(record);
        if (owner !== undefined) {
          errors.add(`${at}.${key}: ${record} 레코드는 ${owner} 환경에서 이미 사용합니다.`);
          continue;
        }
        recordOwners.set(record, env);
      }
    });
  }
  errors.throwIfAny(ERROR_TITLE);
}

import { LOG_RETENTION_DAYS } from "../container-service";
import type { DistributionsSpec } from "../distribution";
import { ConfigErrors, FieldReader, isFields, readNamedEntries } from "../validation";
import {
  MANAGED_RULE_GROUPS,
  type ManagedRuleSpec,
  RATE_LIMIT_WINDOWS,
  type RateLimitSpec,
  RULE_ACTIONS,
  type RuleAction,
  type WebAclSpec,
  type WebAclsSpec,
} from "./spec";

const ERROR_TITLE = "WAF 설정이 올바르지 않습니다";
const DEFAULT_ACTION: RuleAction = "count";
const DEFAULT_WINDOW_SECONDS = 300;
const DEFAULT_LOG_RETENTION_DAYS = 7;
const DEFAULT_PROTECT = false;
const MIN_MANAGED_RULES = 1;
const MIN_DISTRIBUTIONS = 1;
const RATE_LIMIT = { min: 10, max: 2_000_000_000, fallback: 1000 };
const ANY_INTEGER = { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 };

const WEB_ACL_KEY = {
  distributions: "distributions",
  managedRules: "managedRules",
  rateLimit: "rateLimit",
  logRetentionDays: "logRetentionDays",
  protect: "protect",
} as const satisfies { [K in keyof WebAclSpec]-?: K };
const WEB_ACL_KEYS: readonly string[] = Object.values(WEB_ACL_KEY);

const MANAGED_RULE_KEY = {
  name: "name",
  action: "action",
} as const satisfies { [K in keyof ManagedRuleSpec]-?: K };
const MANAGED_RULE_KEYS: readonly string[] = Object.values(MANAGED_RULE_KEY);

const RATE_LIMIT_KEY = {
  limit: "limit",
  windowSeconds: "windowSeconds",
  action: "action",
} as const satisfies { [K in keyof RateLimitSpec]-?: K };
const RATE_LIMIT_KEYS: readonly string[] = Object.values(RATE_LIMIT_KEY);

function readAction(reader: FieldReader, key: string): RuleAction {
  return reader.has(key) ? reader.oneOf(key, RULE_ACTIONS) : DEFAULT_ACTION;
}

function parseDistributions(reader: FieldReader): string[] {
  const distributions = reader.stringList(WEB_ACL_KEY.distributions, MIN_DISTRIBUTIONS);
  if (new Set(distributions).size !== distributions.length) {
    reader.errors.add(`${reader.at(WEB_ACL_KEY.distributions)}: 같은 배포를 두 번 지정할 수 없습니다.`);
  }
  return distributions;
}

function parseManagedRules(reader: FieldReader): ManagedRuleSpec[] {
  const at = reader.at(WEB_ACL_KEY.managedRules);
  const rules: ManagedRuleSpec[] = [];
  reader.list(WEB_ACL_KEY.managedRules, MIN_MANAGED_RULES).forEach((item, index) => {
    const ruleReader = FieldReader.of(item, `${at}[${index}]`, MANAGED_RULE_KEYS, reader.errors);
    if (ruleReader === null) {
      return;
    }
    rules.push({
      name: ruleReader.oneOf(MANAGED_RULE_KEY.name, MANAGED_RULE_GROUPS),
      action: readAction(ruleReader, MANAGED_RULE_KEY.action),
    });
  });
  const names = rules.map((rule) => rule.name);
  if (new Set(names).size !== names.length) {
    reader.errors.add(`${at}: 같은 관리형 규칙을 두 번 지정할 수 없습니다.`);
  }
  return rules;
}

function parseRateLimit(value: unknown, path: string, errors: ConfigErrors): RateLimitSpec {
  const fallback: RateLimitSpec = {
    limit: RATE_LIMIT.fallback,
    windowSeconds: DEFAULT_WINDOW_SECONDS,
    action: DEFAULT_ACTION,
  };
  const reader = FieldReader.of(value, path, RATE_LIMIT_KEYS, errors);
  if (reader === null) {
    return fallback;
  }
  const limit = reader.has(RATE_LIMIT_KEY.limit) ? reader.integer(RATE_LIMIT_KEY.limit, RATE_LIMIT) : null;
  if (limit === null) {
    errors.add(`${reader.at(RATE_LIMIT_KEY.limit)}: 값을 지정해야 합니다.`);
  }
  const window = reader.integer(RATE_LIMIT_KEY.windowSeconds, { ...ANY_INTEGER, fallback: DEFAULT_WINDOW_SECONDS });
  const windowSeconds = RATE_LIMIT_WINDOWS.find((candidate) => candidate === window);
  if (windowSeconds === undefined) {
    errors.add(`${reader.at(RATE_LIMIT_KEY.windowSeconds)}: ${RATE_LIMIT_WINDOWS.join(", ")} 중 하나여야 합니다.`);
  }
  return {
    limit: limit ?? fallback.limit,
    windowSeconds: windowSeconds ?? fallback.windowSeconds,
    action: readAction(reader, RATE_LIMIT_KEY.action),
  };
}

function parseLogRetentionDays(reader: FieldReader): number {
  const days = reader.integer(WEB_ACL_KEY.logRetentionDays, { ...ANY_INTEGER, fallback: DEFAULT_LOG_RETENTION_DAYS });
  if (!LOG_RETENTION_DAYS.includes(days)) {
    reader.errors.add(`${reader.at(WEB_ACL_KEY.logRetentionDays)}: ${LOG_RETENTION_DAYS.join(", ")} 중 하나여야 합니다.`);
  }
  return days;
}

export function parseWebAclsSpec(value: unknown, path = "webAcls"): WebAclsSpec {
  const errors = new ConfigErrors();
  const specs: WebAclsSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, WEB_ACL_KEYS, errors);
    if (reader === null || !isFields(entry)) {
      continue;
    }
    specs[name] = {
      distributions: parseDistributions(reader),
      managedRules: parseManagedRules(reader),
      rateLimit: parseRateLimit(entry[WEB_ACL_KEY.rateLimit], reader.at(WEB_ACL_KEY.rateLimit), errors),
      logRetentionDays: parseLogRetentionDays(reader),
      protect: reader.boolean(WEB_ACL_KEY.protect, DEFAULT_PROTECT),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

export function validateWebAclsSpec(specs: WebAclsSpec, distributions: DistributionsSpec, path = "webAcls"): void {
  const errors = new ConfigErrors();
  const owners = new Map<string, string>();
  for (const [name, spec] of Object.entries(specs)) {
    const at = `${path}.${name}.${WEB_ACL_KEY.distributions}`;
    for (const distribution of spec.distributions) {
      if (!(distribution in distributions)) {
        errors.add(`${at}: ${distribution} 배포가 없습니다.`);
      }
      const owner = owners.get(distribution);
      if (owner !== undefined && owner !== name) {
        errors.add(`${at}: ${distribution} 배포에는 ${owner} Web ACL이 이미 연결되어 있습니다.`);
      }
      owners.set(distribution, name);
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}

export function webAclFor(specs: WebAclsSpec, distribution: string): string | null {
  const found = Object.entries(specs).find(([, spec]) => spec.distributions.includes(distribution));
  return found === undefined ? null : found[0];
}

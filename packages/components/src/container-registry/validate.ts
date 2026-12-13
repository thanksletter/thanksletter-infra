import { ConfigErrors, FieldReader, readNamedEntries } from "../validation";
import {
  COUNT_TYPE,
  COUNT_UNIT,
  type CountCondition,
  IMAGE_TAG_MUTABILITIES,
  type LifecycleRuleSpec,
  type RepositoriesSpec,
  type RepositorySpec,
  TAG_STATUS,
  TAG_STATUSES,
} from "./spec";

const ERROR_TITLE = "컨테이너 저장소 설정이 올바르지 않습니다";
const KEEP_IMAGES = { min: 1, max: 1000, fallback: 1 };
const EXPIRE_DAYS = { min: 1, max: 3650, fallback: 1 };
const MIN_LIFECYCLE_RULES = 1;
const MIN_TAG_PREFIXES = 1;
const DEFAULT_SCAN_ON_PUSH = true;
const DEFAULT_PROTECT = false;
const TAGGED = TAG_STATUS.tagged;
const ANY = TAG_STATUS.any;
const WILDCARD = "*";

const REPOSITORY_KEY = {
  imageTagMutability: "imageTagMutability",
  scanOnPush: "scanOnPush",
  lifecycleRules: "lifecycleRules",
  protect: "protect",
} as const satisfies { [K in keyof RepositorySpec]-?: K };
const REPOSITORY_KEYS: readonly string[] = Object.values(REPOSITORY_KEY);

const RULE_KEY = {
  tagStatus: "tagStatus",
  tagPrefixes: "tagPrefixes",
  keep: "keep",
  expireDays: "expireDays",
} as const;
const RULE_KEYS: readonly string[] = Object.values(RULE_KEY);

function parseCount(reader: FieldReader): CountCondition {
  const hasKeep = reader.has(RULE_KEY.keep);
  const hasExpireDays = reader.has(RULE_KEY.expireDays);
  if (hasKeep === hasExpireDays) {
    reader.errors.add(
      `${reader.at(RULE_KEY.keep)}: ${RULE_KEY.keep} 와 ${RULE_KEY.expireDays} 중 하나만 지정해야 합니다.`,
    );
  }
  if (hasExpireDays) {
    return {
      countType: COUNT_TYPE.sinceImagePushed,
      countUnit: COUNT_UNIT.days,
      countNumber: reader.integer(RULE_KEY.expireDays, EXPIRE_DAYS),
    };
  }
  return {
    countType: COUNT_TYPE.imageCountMoreThan,
    countNumber: reader.integer(RULE_KEY.keep, KEEP_IMAGES),
  };
}

function parseLifecycleRule(reader: FieldReader): LifecycleRuleSpec {
  const hasPrefixes = reader.has(RULE_KEY.tagPrefixes);
  const tagPrefixes = hasPrefixes ? reader.stringList(RULE_KEY.tagPrefixes, MIN_TAG_PREFIXES) : [];
  const tagStatus =
    reader.has(RULE_KEY.tagStatus) || !hasPrefixes
      ? reader.oneOf(RULE_KEY.tagStatus, TAG_STATUSES)
      : TAGGED;

  if (tagStatus === TAGGED && !hasPrefixes) {
    reader.errors.add(`${reader.at(RULE_KEY.tagPrefixes)}: ${TAGGED} 규칙에는 태그 접두사를 지정해야 합니다.`);
  }
  if (tagStatus !== TAGGED && hasPrefixes) {
    reader.errors.add(`${reader.at(RULE_KEY.tagPrefixes)}: 태그 접두사는 ${TAGGED} 규칙에만 지정할 수 있습니다.`);
  }
  for (const prefix of tagPrefixes) {
    if (prefix.includes(WILDCARD)) {
      reader.errors.add(`${reader.at(RULE_KEY.tagPrefixes)}: ${prefix} 태그 접두사에는 ${WILDCARD}를 사용할 수 없습니다.`);
    }
  }
  const count = parseCount(reader);
  if (tagStatus === TAGGED) {
    return { tagStatus, tagPrefixes, count };
  }
  return { tagStatus, count };
}

function parseLifecycleRules(reader: FieldReader): LifecycleRuleSpec[] {
  const at = reader.at(REPOSITORY_KEY.lifecycleRules);
  const rules: LifecycleRuleSpec[] = [];
  const items = reader.list(REPOSITORY_KEY.lifecycleRules, MIN_LIFECYCLE_RULES);
  for (let i = 0; i < items.length; i++) {
    const ruleReader = FieldReader.of(items[i], `${at}[${i}]`, RULE_KEYS, reader.errors);
    if (ruleReader === null) {
      continue;
    }
    const rule = parseLifecycleRule(ruleReader);
    if (rule.tagStatus === ANY && i !== items.length - 1) {
      reader.errors.add(`${at}[${i}]: ${ANY} 규칙은 맨 마지막에만 배치할 수 있습니다.`);
    }
    rules.push(rule);
  }
  return rules;
}

export function parseRepositoriesSpec(value: unknown, path = "repositories"): RepositoriesSpec {
  const errors = new ConfigErrors();
  const specs: RepositoriesSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, REPOSITORY_KEYS, errors);
    if (reader === null) {
      continue;
    }
    specs[name] = {
      imageTagMutability: reader.has(REPOSITORY_KEY.imageTagMutability)
        ? reader.oneOf(REPOSITORY_KEY.imageTagMutability, IMAGE_TAG_MUTABILITIES)
        : IMAGE_TAG_MUTABILITIES[0],
      scanOnPush: reader.boolean(REPOSITORY_KEY.scanOnPush, DEFAULT_SCAN_ON_PUSH),
      lifecycleRules: parseLifecycleRules(reader),
      protect: reader.boolean(REPOSITORY_KEY.protect, DEFAULT_PROTECT),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

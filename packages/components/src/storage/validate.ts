import { ConfigErrors, FieldReader, isFields, readNamedEntries } from "../validation";
import { type BucketSpec, type BucketsSpec, LOG_DELIVERY_SOURCES, type NoncurrentVersionsSpec } from "./spec";

const ERROR_TITLE = "S3 버킷 설정이 올바르지 않습니다";
const DEFAULT_VERSIONING = true;
const DEFAULT_PROTECT = false;
const DEFAULT_RETAIN_ON_DELETE = false;
const MAX_NAME_LENGTH = 50;
const RESERVED_SUFFIX = "-s3alias";
const NONCURRENT_EXPIRE_DAYS = { min: 1, max: 3650, fallback: 30 };
const NONCURRENT_KEEP = { min: 1, max: 100, fallback: 10 };
const EXPIRE_DAYS = { min: 1, max: 3650, fallback: 30 };

const BUCKET_KEY = {
  versioning: "versioning",
  noncurrentVersions: "noncurrentVersions",
  expireDays: "expireDays",
  logDelivery: "logDelivery",
  protect: "protect",
  retainOnDelete: "retainOnDelete",
} as const satisfies { [K in keyof BucketSpec]-?: K };
const BUCKET_KEYS: readonly string[] = Object.values(BUCKET_KEY);

const NONCURRENT_KEY = {
  expireDays: "expireDays",
  keep: "keep",
} as const satisfies { [K in keyof NoncurrentVersionsSpec]-?: K };
const NONCURRENT_KEYS: readonly string[] = Object.values(NONCURRENT_KEY);

function parseNoncurrentVersions(value: unknown, path: string, errors: ConfigErrors): NoncurrentVersionsSpec {
  const fallback = { expireDays: NONCURRENT_EXPIRE_DAYS.fallback, keep: NONCURRENT_KEEP.fallback };
  if (value === undefined) {
    return fallback;
  }
  const reader = FieldReader.of(value, path, NONCURRENT_KEYS, errors);
  if (reader === null) {
    return fallback;
  }
  return {
    expireDays: reader.integer(NONCURRENT_KEY.expireDays, NONCURRENT_EXPIRE_DAYS),
    keep: reader.integer(NONCURRENT_KEY.keep, NONCURRENT_KEEP),
  };
}

export function parseBucketsSpec(value: unknown, path = "buckets"): BucketsSpec {
  const errors = new ConfigErrors();
  const specs: BucketsSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    if (name.length > MAX_NAME_LENGTH) {
      errors.add(`${path}.${name}: 버킷 이름은 ${MAX_NAME_LENGTH}자 이하로 지정해야 합니다.`);
    }
    if (name.endsWith(RESERVED_SUFFIX)) {
      errors.add(`${path}.${name}: 버킷 이름은 ${RESERVED_SUFFIX}로 끝날 수 없습니다.`);
    }
    const reader = FieldReader.of(entry, `${path}.${name}`, BUCKET_KEYS, errors);
    if (reader === null || !isFields(entry)) {
      continue;
    }
    specs[name] = {
      versioning: reader.boolean(BUCKET_KEY.versioning, DEFAULT_VERSIONING),
      noncurrentVersions: parseNoncurrentVersions(
        entry[BUCKET_KEY.noncurrentVersions],
        reader.at(BUCKET_KEY.noncurrentVersions),
        errors,
      ),
      expireDays: reader.has(BUCKET_KEY.expireDays) ? reader.integer(BUCKET_KEY.expireDays, EXPIRE_DAYS) : null,
      logDelivery: reader.has(BUCKET_KEY.logDelivery)
        ? reader.oneOf(BUCKET_KEY.logDelivery, LOG_DELIVERY_SOURCES)
        : null,
      protect: reader.boolean(BUCKET_KEY.protect, DEFAULT_PROTECT),
      retainOnDelete: reader.boolean(BUCKET_KEY.retainOnDelete, DEFAULT_RETAIN_ON_DELETE),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

import { ConfigErrors, FieldReader, isFields, readNamedEntries } from "../validation";
import { type BucketCorsSpec, type BucketSpec, type BucketsSpec, CORS_METHODS, type CorsMethod, type NoncurrentVersionsSpec } from "./spec";

const ERROR_TITLE = "S3 버킷 설정이 올바르지 않습니다";
const DEFAULT_VERSIONING = true;
const DEFAULT_PROTECT = false;
const DEFAULT_RETAIN_ON_DELETE = false;
const MAX_NAME_LENGTH = 50;
const RESERVED_SUFFIX = "-s3alias";
const NONCURRENT_EXPIRE_DAYS = { min: 1, max: 3650, fallback: 30 };
const NONCURRENT_KEEP = { min: 1, max: 100, fallback: 10 };
const CORS_MAX_AGE_SECONDS = { min: 0, max: 86400, fallback: 3000 };
const ORIGIN_PATTERN = /^https:\/\/[a-z0-9.-]+$/;
const HEADER_PATTERN = /^[A-Za-z0-9-]+$/;
const MIN_CORS_ITEMS = 1;

const BUCKET_KEY = {
  versioning: "versioning",
  noncurrentVersions: "noncurrentVersions",
  cors: "cors",
  protect: "protect",
  retainOnDelete: "retainOnDelete",
} as const satisfies { [K in keyof BucketSpec]-?: K };
const BUCKET_KEYS: readonly string[] = Object.values(BUCKET_KEY);

const NONCURRENT_KEY = {
  expireDays: "expireDays",
  keep: "keep",
} as const satisfies { [K in keyof NoncurrentVersionsSpec]-?: K };
const NONCURRENT_KEYS: readonly string[] = Object.values(NONCURRENT_KEY);

const CORS_KEY = {
  allowedOrigins: "allowedOrigins",
  allowedMethods: "allowedMethods",
  allowedHeaders: "allowedHeaders",
  maxAgeSeconds: "maxAgeSeconds",
} as const satisfies { [K in keyof BucketCorsSpec]-?: K };
const CORS_KEYS: readonly string[] = Object.values(CORS_KEY);

function parseCors(value: unknown, path: string, errors: ConfigErrors): BucketCorsSpec | null {
  if (value === undefined) {
    return null;
  }
  const reader = FieldReader.of(value, path, CORS_KEYS, errors);
  if (reader === null) {
    return null;
  }
  const allowedOrigins = reader.stringList(CORS_KEY.allowedOrigins, MIN_CORS_ITEMS);
  allowedOrigins.forEach((origin, index) => {
    if (!ORIGIN_PATTERN.test(origin)) {
      errors.add(`${reader.at(CORS_KEY.allowedOrigins)}[${index}]: ${origin} 는 경로 없는 https 주소여야 합니다.`);
    }
  });
  const allowedMethods: CorsMethod[] = [];
  reader.stringList(CORS_KEY.allowedMethods, MIN_CORS_ITEMS).forEach((method, index) => {
    const found = CORS_METHODS.find((candidate) => candidate === method);
    if (found === undefined) {
      errors.add(`${reader.at(CORS_KEY.allowedMethods)}[${index}]: ${CORS_METHODS.join(", ")} 중 하나여야 합니다.`);
      return;
    }
    allowedMethods.push(found);
  });
  const allowedHeaders = reader.stringList(CORS_KEY.allowedHeaders, 0);
  allowedHeaders.forEach((header, index) => {
    if (!HEADER_PATTERN.test(header)) {
      errors.add(`${reader.at(CORS_KEY.allowedHeaders)}[${index}]: ${header} 는 올바른 헤더 이름이 아닙니다.`);
    }
  });
  return {
    allowedOrigins,
    allowedMethods,
    allowedHeaders,
    maxAgeSeconds: reader.integer(CORS_KEY.maxAgeSeconds, CORS_MAX_AGE_SECONDS),
  };
}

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
      cors: parseCors(entry[BUCKET_KEY.cors], reader.at(BUCKET_KEY.cors), errors),
      protect: reader.boolean(BUCKET_KEY.protect, DEFAULT_PROTECT),
      retainOnDelete: reader.boolean(BUCKET_KEY.retainOnDelete, DEFAULT_RETAIN_ON_DELETE),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

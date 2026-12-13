import { ConfigErrors, FieldReader, readNamedEntries } from "../validation";
import type { BucketSpec, BucketsSpec } from "./spec";

const ERROR_TITLE = "S3 버킷 설정이 올바르지 않습니다";
const DEFAULT_VERSIONING = true;
const DEFAULT_PROTECT = false;
const DEFAULT_RETAIN_ON_DELETE = false;
const MAX_NAME_LENGTH = 50;
const RESERVED_SUFFIX = "-s3alias";

const BUCKET_KEY = {
  versioning: "versioning",
  protect: "protect",
  retainOnDelete: "retainOnDelete",
} as const satisfies { [K in keyof BucketSpec]-?: K };
const BUCKET_KEYS: readonly string[] = Object.values(BUCKET_KEY);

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
    if (reader === null) {
      continue;
    }
    specs[name] = {
      versioning: reader.boolean(BUCKET_KEY.versioning, DEFAULT_VERSIONING),
      protect: reader.boolean(BUCKET_KEY.protect, DEFAULT_PROTECT),
      retainOnDelete: reader.boolean(BUCKET_KEY.retainOnDelete, DEFAULT_RETAIN_ON_DELETE),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

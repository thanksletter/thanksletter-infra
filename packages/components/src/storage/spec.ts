export interface NoncurrentVersionsSpec {
  expireDays: number;
  keep: number;
}

export interface BucketSpec {
  versioning: boolean;
  noncurrentVersions: NoncurrentVersionsSpec;
  protect: boolean;
  retainOnDelete: boolean;
}

export type BucketsSpec = Record<string, BucketSpec>;

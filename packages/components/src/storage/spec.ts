export interface BucketSpec {
  versioning: boolean;
  protect: boolean;
  retainOnDelete: boolean;
}

export type BucketsSpec = Record<string, BucketSpec>;

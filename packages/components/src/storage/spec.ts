export const LOG_DELIVERY_SOURCES = ["elb"] as const;
export type LogDeliverySource = (typeof LOG_DELIVERY_SOURCES)[number];

export interface NoncurrentVersionsSpec {
  expireDays: number;
  keep: number;
}

export interface BucketSpec {
  versioning: boolean;
  noncurrentVersions: NoncurrentVersionsSpec;
  expireDays: number | null;
  logDelivery: LogDeliverySource | null;
  protect: boolean;
  retainOnDelete: boolean;
}

export type BucketsSpec = Record<string, BucketSpec>;

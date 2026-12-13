export interface NoncurrentVersionsSpec {
  expireDays: number;
  keep: number;
}

export const CORS_METHODS = ["GET", "HEAD", "PUT"] as const;
export type CorsMethod = (typeof CORS_METHODS)[number];

export interface BucketCorsSpec {
  allowedOrigins: string[];
  allowedMethods: CorsMethod[];
  allowedHeaders: string[];
  maxAgeSeconds: number;
}

export interface BucketSpec {
  versioning: boolean;
  noncurrentVersions: NoncurrentVersionsSpec;
  cors: BucketCorsSpec | null;
  protect: boolean;
  retainOnDelete: boolean;
}

export type BucketsSpec = Record<string, BucketSpec>;

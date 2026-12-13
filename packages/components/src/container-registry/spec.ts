export const IMAGE_TAG_MUTABILITIES = ["IMMUTABLE", "MUTABLE"] as const;
export type ImageTagMutability = (typeof IMAGE_TAG_MUTABILITIES)[number];

export const TAG_STATUSES = ["tagged", "untagged", "any"] as const;
export type TagStatus = (typeof TAG_STATUSES)[number];

export type ImageRetention = { kind: "count"; images: number } | { kind: "age"; days: number };

export interface LifecycleRuleSpec {
  tagStatus: TagStatus;
  tagPrefixes: string[];
  retention: ImageRetention;
}

export interface RepositorySpec {
  imageTagMutability: ImageTagMutability;
  scanOnPush: boolean;
  lifecycleRules: LifecycleRuleSpec[];
  protect: boolean;
}

export type RepositoriesSpec = Record<string, RepositorySpec>;

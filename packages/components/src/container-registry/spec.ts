export const IMAGE_TAG_MUTABILITIES = ["IMMUTABLE", "MUTABLE"] as const;
export type ImageTagMutability = (typeof IMAGE_TAG_MUTABILITIES)[number];

export const TAG_STATUS = { tagged: "tagged", untagged: "untagged", any: "any" } as const;
export type TagStatus = (typeof TAG_STATUS)[keyof typeof TAG_STATUS];
export const TAG_STATUSES: readonly TagStatus[] = Object.values(TAG_STATUS);

export const COUNT_TYPE = {
  imageCountMoreThan: "imageCountMoreThan",
  sinceImagePushed: "sinceImagePushed",
} as const;
export const COUNT_UNIT = { days: "days" } as const;

export type CountCondition =
  | { countType: typeof COUNT_TYPE.imageCountMoreThan; countNumber: number }
  | {
      countType: typeof COUNT_TYPE.sinceImagePushed;
      countUnit: typeof COUNT_UNIT.days;
      countNumber: number;
    };

export type LifecycleRuleSpec =
  | { tagStatus: typeof TAG_STATUS.tagged; tagPrefixes: string[]; count: CountCondition }
  | { tagStatus: typeof TAG_STATUS.untagged | typeof TAG_STATUS.any; count: CountCondition };

export interface RepositorySpec {
  imageTagMutability: ImageTagMutability;
  scanOnPush: boolean;
  lifecycleRules: LifecycleRuleSpec[];
  protect: boolean;
}

export type RepositoriesSpec = Record<string, RepositorySpec>;

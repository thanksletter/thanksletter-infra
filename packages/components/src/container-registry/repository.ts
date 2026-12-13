import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { ImageRetention, LifecycleRuleSpec, RepositorySpec } from "./spec";

const ENCRYPTION_TYPE = "AES256";
const FIRST_RULE_PRIORITY = 1;
const TAGGED = "tagged";
const IMAGE_COUNT_MORE_THAN = "imageCountMoreThan";
const SINCE_IMAGE_PUSHED = "sinceImagePushed";
const DAYS_UNIT = "days";
const EXPIRE_ACTION = "expire";

function countCondition(retention: ImageRetention) {
  switch (retention.kind) {
    case "count":
      return { countType: IMAGE_COUNT_MORE_THAN, countNumber: retention.images };
    case "age":
      return { countType: SINCE_IMAGE_PUSHED, countUnit: DAYS_UNIT, countNumber: retention.days };
  }
}

export function lifecyclePolicyDocument(rules: readonly LifecycleRuleSpec[]): string {
  return JSON.stringify({
    rules: rules.map((rule, index) => ({
      rulePriority: FIRST_RULE_PRIORITY + index,
      selection: {
        tagStatus: rule.tagStatus,
        ...(rule.tagStatus === TAGGED ? { tagPrefixList: rule.tagPrefixes } : {}),
        ...countCondition(rule.retention),
      },
      action: { type: EXPIRE_ACTION },
    })),
  });
}

export interface RepositoryArgs extends RepositorySpec {
  repositoryName: string;
}

export class Repository extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:containerRegistry:Repository";

  readonly arn: pulumi.Output<string>;
  readonly repositoryName: pulumi.Output<string>;
  readonly repositoryUrl: pulumi.Output<string>;
  readonly lifecyclePolicyId: pulumi.Output<string>;

  constructor(name: string, args: RepositoryArgs, opts?: pulumi.ComponentResourceOptions) {
    super(Repository.TYPE, name, {}, opts);
    const child = { parent: this };
    const protectedChild = { parent: this, protect: args.protect };

    const repository = new aws.ecr.Repository(
      name,
      {
        name: args.repositoryName,
        imageTagMutability: args.imageTagMutability,
        imageScanningConfiguration: { scanOnPush: args.scanOnPush },
        encryptionConfigurations: [{ encryptionType: ENCRYPTION_TYPE }],
        forceDelete: false,
        tags: { Name: args.repositoryName },
      },
      protectedChild,
    );

    const lifecyclePolicy = new aws.ecr.LifecyclePolicy(
      `${name}-lifecycle`,
      {
        repository: repository.name,
        policy: lifecyclePolicyDocument(args.lifecycleRules),
      },
      child,
    );

    this.arn = repository.arn;
    this.repositoryName = repository.name;
    this.repositoryUrl = repository.repositoryUrl;
    this.lifecyclePolicyId = lifecyclePolicy.id;
    this.registerOutputs({
      arn: this.arn,
      repositoryName: this.repositoryName,
      repositoryUrl: this.repositoryUrl,
      lifecyclePolicyId: this.lifecyclePolicyId,
    });
  }
}

import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import {
  type CountCondition,
  type LifecycleRuleSpec,
  type RepositorySpec,
  TAG_STATUS,
  type TagStatus,
} from "./spec";

const ENCRYPTION_TYPE = "AES256";
const FIRST_RULE_PRIORITY = 1;
const EXPIRE_ACTION = "expire";

type LifecyclePolicySelection = CountCondition &
  (
    | { tagStatus: typeof TAG_STATUS.tagged; tagPrefixList: string[] }
    | { tagStatus: Exclude<TagStatus, typeof TAG_STATUS.tagged> }
  );

interface LifecyclePolicyRule {
  rulePriority: number;
  selection: LifecyclePolicySelection;
  action: { type: typeof EXPIRE_ACTION };
}

interface LifecyclePolicyDocument {
  rules: LifecyclePolicyRule[];
}

function lifecycleSelection(rule: LifecycleRuleSpec): LifecyclePolicySelection {
  if (rule.tagStatus === TAG_STATUS.tagged) {
    return { tagStatus: rule.tagStatus, tagPrefixList: rule.tagPrefixes, ...rule.count };
  }
  return { tagStatus: rule.tagStatus, ...rule.count };
}

export function lifecyclePolicyDocument(rules: readonly LifecycleRuleSpec[]): string {
  const document: LifecyclePolicyDocument = {
    rules: rules.map((rule, index) => ({
      rulePriority: FIRST_RULE_PRIORITY + index,
      selection: lifecycleSelection(rule),
      action: { type: EXPIRE_ACTION },
    })),
  };
  return JSON.stringify(document);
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

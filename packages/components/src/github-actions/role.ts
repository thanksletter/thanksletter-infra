import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import { GITHUB_OIDC_AUDIENCE, GITHUB_OIDC_HOST } from "./oidc-provider";
import type { GithubActionsRoleSpec } from "./spec";

const POLICY_VERSION = "2012-10-17";
const SECONDS_PER_HOUR = 3600;
const AUDIENCE_KEY = `${GITHUB_OIDC_HOST}:aud`;
const SUBJECT_KEY = `${GITHUB_OIDC_HOST}:sub`;
const ANY_RESOURCE = "*";
const ECS_TASKS_SERVICE = "ecs-tasks.amazonaws.com";
const ECR_PUSH_ACTIONS = [
  "ecr:BatchCheckLayerAvailability",
  "ecr:BatchGetImage",
  "ecr:GetDownloadUrlForLayer",
  "ecr:InitiateLayerUpload",
  "ecr:UploadLayerPart",
  "ecr:CompleteLayerUpload",
  "ecr:PutImage",
];
const TASK_DEFINITION_ACTIONS = ["ecs:DescribeTaskDefinition", "ecs:RegisterTaskDefinition"];
const SERVICE_ACTIONS = ["ecs:DescribeServices", "ecs:UpdateService"];
const IAM_READ_ACTIONS = ["iam:Get*", "iam:List*", "iam:CreateServiceLinkedRole"];

export interface AssumeRolePolicyStatement {
  Effect: "Allow";
  Principal: { Federated: string };
  Action: "sts:AssumeRoleWithWebIdentity";
  Condition: { StringEquals: { [AUDIENCE_KEY]: string }; StringLike: { [SUBJECT_KEY]: string[] } };
}

export interface AssumeRolePolicyDocument {
  Version: typeof POLICY_VERSION;
  Statement: AssumeRolePolicyStatement[];
}

export function branchSubject(repository: string, branch: string): string {
  return `repo:${repository}:ref:refs/heads/${branch}`;
}

export function environmentSubject(repository: string, environment: string): string {
  return `repo:${repository}:environment:${environment}`;
}

export function managedPolicyArn(policyName: string): string {
  return `arn:aws:iam::aws:policy/${policyName}`;
}

export function assumeRolePolicyDocument(
  providerArn: string,
  repository: string,
  branches: readonly string[],
  environments: readonly string[],
): string {
  const document: AssumeRolePolicyDocument = {
    Version: POLICY_VERSION,
    Statement: [
      {
        Effect: "Allow",
        Principal: { Federated: providerArn },
        Action: "sts:AssumeRoleWithWebIdentity",
        Condition: {
          StringEquals: { [AUDIENCE_KEY]: GITHUB_OIDC_AUDIENCE },
          StringLike: {
            [SUBJECT_KEY]: [
              ...branches.map((branch) => branchSubject(repository, branch)),
              ...environments.map((environment) => environmentSubject(repository, environment)),
            ],
          },
        },
      },
    ],
  };
  return JSON.stringify(document);
}

export interface PolicyStatement {
  Effect: "Allow";
  Action: string[];
  Resource: string | string[];
  Condition?: { StringEquals: Record<string, string> };
}

export interface PolicyDocument {
  Version: typeof POLICY_VERSION;
  Statement: PolicyStatement[];
}

export interface EcsDeployTargets {
  repositoryArns: pulumi.Input<string>[];
  serviceArns: pulumi.Input<string>[];
  executionRoleArns: pulumi.Input<string>[];
  taskRoleArns: pulumi.Input<string>[];
}

export interface ResolvedEcsDeployTargets {
  repositoryArns: string[];
  serviceArns: string[];
  executionRoleArns: string[];
  taskRoleArns: string[];
}

function serviceDeployStatements(targets: ResolvedEcsDeployTargets): PolicyStatement[] {
  if (targets.serviceArns.length === 0) {
    return [];
  }
  return [
    { Effect: "Allow", Action: TASK_DEFINITION_ACTIONS, Resource: ANY_RESOURCE },
    { Effect: "Allow", Action: SERVICE_ACTIONS, Resource: targets.serviceArns },
    {
      Effect: "Allow",
      Action: ["iam:PassRole"],
      Resource: [...targets.executionRoleArns, ...targets.taskRoleArns],
      Condition: { StringEquals: { "iam:PassedToService": ECS_TASKS_SERVICE } },
    },
  ];
}

export function ecsDeployPolicyDocument(targets: ResolvedEcsDeployTargets): string {
  const document: PolicyDocument = {
    Version: POLICY_VERSION,
    Statement: [
      { Effect: "Allow", Action: ["ecr:GetAuthorizationToken"], Resource: ANY_RESOURCE },
      { Effect: "Allow", Action: ECR_PUSH_ACTIONS, Resource: targets.repositoryArns },
      ...serviceDeployStatements(targets),
    ],
  };
  return JSON.stringify(document);
}

export function iamManagementPolicyDocument(namePrefix: string): string {
  return JSON.stringify({
    Version: POLICY_VERSION,
    Statement: [
      {
        Effect: "Allow",
        Action: ["iam:*"],
        Resource: [
          `arn:aws:iam::*:role/${namePrefix}*`,
          `arn:aws:iam::*:policy/${namePrefix}*`,
          `arn:aws:iam::*:oidc-provider/${GITHUB_OIDC_HOST}`,
        ],
      },
      { Effect: "Allow", Action: IAM_READ_ACTIONS, Resource: ANY_RESOURCE },
    ],
  });
}

export interface GithubActionsRoleArgs extends Omit<GithubActionsRoleSpec, "ecsDeploy"> {
  roleName: string;
  providerArn: pulumi.Input<string>;
  ecsDeployTargets: EcsDeployTargets | null;
}

export class GithubActionsRole extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:githubActions:Role";

  readonly role: aws.iam.Role;
  readonly policyAttachments: aws.iam.RolePolicyAttachment[];
  readonly ecsDeployPolicy: aws.iam.RolePolicy | null;
  readonly iamManagementPolicy: aws.iam.RolePolicy | null;
  readonly arn: pulumi.Output<string>;
  readonly roleName: pulumi.Output<string>;

  constructor(name: string, args: GithubActionsRoleArgs, opts?: pulumi.ComponentResourceOptions) {
    super(GithubActionsRole.TYPE, name, {}, opts);
    const kept = { parent: this, protect: args.protect };

    const role = new aws.iam.Role(
      name,
      {
        name: args.roleName,
        assumeRolePolicy: pulumi
          .output(args.providerArn)
          .apply((providerArn) =>
            assumeRolePolicyDocument(providerArn, args.repository, args.branches, args.environments),
          ),
        maxSessionDuration: args.maxSessionHours * SECONDS_PER_HOUR,
        tags: { Name: name },
      },
      kept,
    );

    const policyAttachments = args.managedPolicies.map(
      (policyName) =>
        new aws.iam.RolePolicyAttachment(
          `${name}-${policyName}`,
          { role: role.name, policyArn: managedPolicyArn(policyName) },
          kept,
        ),
    );

    this.iamManagementPolicy =
      args.iamNamePrefix === null
        ? null
        : new aws.iam.RolePolicy(
            `${name}-iam`,
            { role: role.name, policy: iamManagementPolicyDocument(args.iamNamePrefix) },
            kept,
          );

    const targets = args.ecsDeployTargets;
    this.ecsDeployPolicy =
      targets === null
        ? null
        : new aws.iam.RolePolicy(
            `${name}-ecs-deploy`,
            {
              role: role.name,
              policy: pulumi
                .all([
                  pulumi.all(targets.repositoryArns),
                  pulumi.all(targets.serviceArns),
                  pulumi.all(targets.executionRoleArns),
                  pulumi.all(targets.taskRoleArns),
                ])
                .apply(([repositoryArns, serviceArns, executionRoleArns, taskRoleArns]) =>
                  ecsDeployPolicyDocument({ repositoryArns, serviceArns, executionRoleArns, taskRoleArns }),
                ),
            },
            kept,
          );

    this.role = role;
    this.policyAttachments = policyAttachments;
    this.arn = role.arn;
    this.roleName = role.name;
    this.registerOutputs({ arn: this.arn, roleName: this.roleName });
  }
}

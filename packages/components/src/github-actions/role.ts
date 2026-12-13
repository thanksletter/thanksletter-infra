import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import { GITHUB_OIDC_AUDIENCE, GITHUB_OIDC_HOST } from "./oidc-provider";
import type { GithubActionsRoleSpec } from "./spec";

const POLICY_VERSION = "2012-10-17";
const SECONDS_PER_HOUR = 3600;
const AUDIENCE_KEY = `${GITHUB_OIDC_HOST}:aud`;
const SUBJECT_KEY = `${GITHUB_OIDC_HOST}:sub`;

export interface AssumeRolePolicyStatement {
  Effect: "Allow";
  Principal: { Federated: string };
  Action: "sts:AssumeRoleWithWebIdentity";
  Condition: { StringEquals: { [AUDIENCE_KEY]: string; [SUBJECT_KEY]: string[] } };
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
          StringEquals: {
            [AUDIENCE_KEY]: GITHUB_OIDC_AUDIENCE,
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

export interface GithubActionsRoleArgs extends GithubActionsRoleSpec {
  roleName: string;
  providerArn: pulumi.Input<string>;
}

export class GithubActionsRole extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:githubActions:Role";

  readonly role: aws.iam.Role;
  readonly policyAttachments: aws.iam.RolePolicyAttachment[];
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

    this.role = role;
    this.policyAttachments = policyAttachments;
    this.arn = role.arn;
    this.roleName = role.name;
    this.registerOutputs({ arn: this.arn, roleName: this.roleName });
  }
}

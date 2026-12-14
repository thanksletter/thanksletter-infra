import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { AccessGroupSpec } from "./spec";

const SSH_SESSION_DOCUMENT = "AWS-StartSSHSession";
const BASTION_OS_USER = "ec2-user";
const GROUP_PRINCIPAL = "GROUP";
const ACCOUNT_TARGET = "AWS_ACCOUNT";
export const USER_NAME_TAG = "userName";
const USER_NAME_SOURCE = "${path:userName}";

export function databaseUserArn(region: string, accountId: string, resourceId: string): string {
  return `arn:aws:rds-db:${region}:${accountId}:dbuser:${resourceId}/\${aws:PrincipalTag/${USER_NAME_TAG}}`;
}

export interface BastionAccessPolicyStatement {
  Effect: "Allow";
  Action: string[];
  Resource: string | string[];
  Condition?: Record<string, Record<string, string | string[]>>;
}

export interface BastionAccessPolicyDocument {
  Version: "2012-10-17";
  Statement: BastionAccessPolicyStatement[];
}

export function sshSessionDocumentArn(region: string): string {
  return `arn:aws:ssm:${region}::document/${SSH_SESSION_DOCUMENT}`;
}

export function sessionDuration(hours: number): string {
  return `PT${hours}H`;
}

export interface BastionTargets {
  instanceArns: string[];
  secretArns: string[];
  parameterArns: string[];
  databaseUserArns: string[];
}

function readStatements(targets: BastionTargets): BastionAccessPolicyStatement[] {
  return [
    ...(targets.secretArns.length > 0
      ? [{ Effect: "Allow" as const, Action: ["secretsmanager:GetSecretValue"], Resource: targets.secretArns }]
      : []),
    ...(targets.parameterArns.length > 0
      ? [{ Effect: "Allow" as const, Action: ["ssm:GetParameter"], Resource: targets.parameterArns }]
      : []),
    ...(targets.databaseUserArns.length > 0
      ? [{ Effect: "Allow" as const, Action: ["rds-db:connect"], Resource: targets.databaseUserArns }]
      : []),
  ];
}

export function bastionAccessPolicyDocument(region: string, targets: BastionTargets): BastionAccessPolicyDocument {
  const { instanceArns } = targets;
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Action: ["ssm:StartSession"],
        Resource: [...instanceArns, sshSessionDocumentArn(region)],
        Condition: { BoolIfExists: { "ssm:SessionDocumentAccessCheck": "true" } },
      },
      {
        Effect: "Allow",
        Action: ["ssm:TerminateSession", "ssm:ResumeSession"],
        Resource: "arn:aws:ssm:*:*:session/*",
        Condition: { StringLike: { "ssm:resourceTag/aws:ssmmessages:session-id": ["${aws:userid}"] } },
      },
      {
        Effect: "Allow",
        Action: ["ec2-instance-connect:SendSSHPublicKey"],
        Resource: instanceArns,
        Condition: { StringEquals: { "ec2:osuser": BASTION_OS_USER } },
      },
      {
        Effect: "Allow",
        Action: ["ec2:DescribeInstances", "rds:DescribeDBInstances"],
        Resource: "*",
      },
      ...readStatements(targets),
    ],
  };
}

export interface AccessGroupArgs extends Omit<AccessGroupSpec, "bastions"> {
  name: string;
  region: string;
  instanceArn: pulumi.Input<string>;
  identityStoreId: pulumi.Input<string>;
  accountId: pulumi.Input<string>;
  bastionInstanceArns: pulumi.Input<string>[];
  secretArns: pulumi.Input<string>[];
  parameterArns: pulumi.Input<string>[];
  databaseResourceIds: pulumi.Input<string>[];
}

export class AccessGroup extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:access:AccessGroup";

  readonly group: aws.identitystore.Group;
  readonly permissionSet: aws.ssoadmin.PermissionSet;
  readonly policy: aws.ssoadmin.PermissionSetInlinePolicy;
  readonly assignment: aws.ssoadmin.AccountAssignment;
  readonly groupId: pulumi.Output<string>;

  constructor(name: string, args: AccessGroupArgs, opts?: pulumi.ComponentResourceOptions) {
    super(AccessGroup.TYPE, name, {}, opts);
    const child = { parent: this };

    this.group = new aws.identitystore.Group(
      `${name}-group`,
      {
        identityStoreId: args.identityStoreId,
        displayName: args.name,
        description: `${args.name} bastion 접속`,
      },
      child,
    );
    this.permissionSet = new aws.ssoadmin.PermissionSet(
      `${name}-permission-set`,
      {
        instanceArn: args.instanceArn,
        name: args.name,
        description: `${args.name} bastion access`,
        sessionDuration: sessionDuration(args.sessionHours),
        tags: { Name: args.name },
      },
      child,
    );
    this.policy = new aws.ssoadmin.PermissionSetInlinePolicy(
      `${name}-policy`,
      {
        instanceArn: args.instanceArn,
        permissionSetArn: this.permissionSet.arn,
        inlinePolicy: pulumi
          .all([
            pulumi.all(args.bastionInstanceArns),
            pulumi.all(args.secretArns),
            pulumi.all(args.parameterArns),
            pulumi.all(args.databaseResourceIds),
            args.accountId,
          ])
          .apply(([instanceArns, secretArns, parameterArns, resourceIds, accountId]) =>
            JSON.stringify(
              bastionAccessPolicyDocument(args.region, {
                instanceArns,
                secretArns,
                parameterArns,
                databaseUserArns: resourceIds.map((resourceId) => databaseUserArn(args.region, accountId, resourceId)),
              }),
            ),
          ),
      },
      child,
    );
    this.assignment = new aws.ssoadmin.AccountAssignment(
      `${name}-assignment`,
      {
        instanceArn: args.instanceArn,
        permissionSetArn: this.permissionSet.arn,
        principalId: this.group.groupId,
        principalType: GROUP_PRINCIPAL,
        targetId: args.accountId,
        targetType: ACCOUNT_TARGET,
      },
      { parent: this, dependsOn: [this.policy] },
    );

    this.groupId = this.group.groupId;
    this.registerOutputs({ groupId: this.groupId });
  }
}

export interface AccessAttributesArgs {
  instanceArn: pulumi.Input<string>;
}

export class AccessAttributes extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:access:AccessAttributes";

  readonly attributes: aws.ssoadmin.InstanceAccessControlAttributes;

  constructor(name: string, args: AccessAttributesArgs, opts?: pulumi.ComponentResourceOptions) {
    super(AccessAttributes.TYPE, name, {}, opts);
    this.attributes = new aws.ssoadmin.InstanceAccessControlAttributes(
      name,
      {
        instanceArn: args.instanceArn,
        attributes: [{ key: USER_NAME_TAG, values: [{ sources: [USER_NAME_SOURCE] }] }],
      },
      { parent: this },
    );
    this.registerOutputs({});
  }
}

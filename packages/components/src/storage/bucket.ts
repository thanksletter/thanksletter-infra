import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { BucketSpec } from "./spec";

const ENCRYPTION_ALGORITHM = "AES256";
const OBJECT_OWNERSHIP = "BucketOwnerEnforced";
const VERSIONING_STATUS = { enabled: "Enabled", suspended: "Suspended" } as const;
const POLICY_VERSION = "2012-10-17";
const DENY_INSECURE_TRANSPORT = "DenyInsecureTransport";
const DENY_OUTDATED_TLS = "DenyOutdatedTls";
const MIN_TLS_VERSION = 1.2;
const ALLOW_LOG_DELIVERY = "AllowElbLogDelivery";
const LOG_DELIVERY_ACTION = "s3:PutObject";
const LOG_DELIVERY_PATH = "AWSLogs";
const LIFECYCLE_RULE_ID = "noncurrent-versions";
const EXPIRE_RULE_ID = "current-objects";
const LIFECYCLE_RULE_STATUS = "Enabled";
const ABORT_INCOMPLETE_UPLOAD_DAYS = 7;

export type BucketPolicyCondition =
  | { Bool: { "aws:SecureTransport": "false" } }
  | { NumericLessThan: { "s3:TlsVersion": number } };

export interface BucketPolicyStatement {
  Sid: string;
  Effect: "Allow" | "Deny";
  Principal: "*" | { AWS: string };
  Action: string;
  Resource: string[];
  Condition?: BucketPolicyCondition;
}

export interface LogDeliveryTarget {
  // 로그를 보내는 AWS 서비스 계정 (예: 리전별 ELB 계정)
  principalAccountId: string;
  // 로그가 만들어지는 내 AWS 계정
  accountId: string;
}

export interface BucketLogDeliveryArgs {
  principalAccountId: string;
  accountId: pulumi.Input<string>;
}

export interface BucketPolicyDocument {
  Version: typeof POLICY_VERSION;
  Statement: BucketPolicyStatement[];
}

function denyStatement(sid: string, bucketArn: string, condition: BucketPolicyCondition): BucketPolicyStatement {
  return {
    Sid: sid,
    Effect: "Deny",
    Principal: "*",
    Action: "s3:*",
    Resource: [bucketArn, `${bucketArn}/*`],
    Condition: condition,
  };
}

function logDeliveryStatement(bucketArn: string, target: LogDeliveryTarget): BucketPolicyStatement {
  return {
    Sid: ALLOW_LOG_DELIVERY,
    Effect: "Allow",
    Principal: { AWS: `arn:aws:iam::${target.principalAccountId}:root` },
    Action: LOG_DELIVERY_ACTION,
    // <prefix>/AWSLogs/<내 계정 ID>/ 아래에만 쓸 수 있게 제한한다.
    Resource: [`${bucketArn}/*/${LOG_DELIVERY_PATH}/${target.accountId}/*`],
  };
}

export function bucketPolicyDocument(bucketArn: string, logDelivery: LogDeliveryTarget | null = null): string {
  const document: BucketPolicyDocument = {
    Version: POLICY_VERSION,
    Statement: [
      denyStatement(DENY_INSECURE_TRANSPORT, bucketArn, { Bool: { "aws:SecureTransport": "false" } }),
      denyStatement(DENY_OUTDATED_TLS, bucketArn, {
        NumericLessThan: { "s3:TlsVersion": MIN_TLS_VERSION },
      }),
      ...(logDelivery === null ? [] : [logDeliveryStatement(bucketArn, logDelivery)]),
    ],
  };
  return JSON.stringify(document);
}

export interface BucketArgs extends Omit<BucketSpec, "logDelivery"> {
  bucketName: string;
  logDelivery: BucketLogDeliveryArgs | null;
}

export class Bucket extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:storage:Bucket";

  readonly arn: pulumi.Output<string>;
  readonly bucketName: pulumi.Output<string>;
  readonly policyId: pulumi.Output<string>;
  readonly lifecycleId: pulumi.Output<string>;

  constructor(name: string, args: BucketArgs, opts?: pulumi.ComponentResourceOptions) {
    super(Bucket.TYPE, name, {}, opts);
    const kept = { parent: this, protect: args.protect, retainOnDelete: args.retainOnDelete };

    const bucket = new aws.s3.Bucket(
      name,
      { bucket: args.bucketName, forceDestroy: false, tags: { Name: name } },
      kept,
    );

    const publicAccessBlock = new aws.s3.BucketPublicAccessBlock(
      `${name}-public-access-block`,
      {
        bucket: bucket.id,
        blockPublicAcls: true,
        ignorePublicAcls: true,
        blockPublicPolicy: true,
        restrictPublicBuckets: true,
      },
      kept,
    );

    new aws.s3.BucketOwnershipControls(
      `${name}-ownership`,
      { bucket: bucket.id, rule: { objectOwnership: OBJECT_OWNERSHIP } },
      kept,
    );

    const versioning = new aws.s3.BucketVersioning(
      `${name}-versioning`,
      {
        bucket: bucket.id,
        versioningConfiguration: {
          status: args.versioning ? VERSIONING_STATUS.enabled : VERSIONING_STATUS.suspended,
        },
      },
      kept,
    );

    const lifecycle = new aws.s3.BucketLifecycleConfiguration(
      `${name}-lifecycle`,
      {
        bucket: bucket.id,
        rules: [
          {
            id: LIFECYCLE_RULE_ID,
            status: LIFECYCLE_RULE_STATUS,
            filter: {},
            noncurrentVersionExpiration: {
              noncurrentDays: args.noncurrentVersions.expireDays,
              newerNoncurrentVersions: args.noncurrentVersions.keep,
            },
            abortIncompleteMultipartUpload: { daysAfterInitiation: ABORT_INCOMPLETE_UPLOAD_DAYS },
          },
          ...(args.expireDays === null
            ? []
            : [
                {
                  id: EXPIRE_RULE_ID,
                  status: LIFECYCLE_RULE_STATUS,
                  filter: {},
                  expiration: { days: args.expireDays },
                },
              ]),
        ],
      },
      { ...kept, dependsOn: [versioning] },
    );

    new aws.s3.BucketServerSideEncryptionConfiguration(
      `${name}-encryption`,
      {
        bucket: bucket.id,
        rules: [
          {
            applyServerSideEncryptionByDefault: { sseAlgorithm: ENCRYPTION_ALGORITHM },
            bucketKeyEnabled: false,
          },
        ],
      },
      kept,
    );

    const policy = new aws.s3.BucketPolicy(
      `${name}-tls-policy`,
      {
        bucket: bucket.id,
        policy:
          args.logDelivery === null
            ? bucket.arn.apply((arn) => bucketPolicyDocument(arn))
            : pulumi
                .all([bucket.arn, args.logDelivery.principalAccountId, args.logDelivery.accountId])
                .apply(([arn, principalAccountId, accountId]) =>
                  bucketPolicyDocument(arn, { principalAccountId, accountId }),
                ),
      },
      { ...kept, dependsOn: [publicAccessBlock] },
    );

    this.arn = bucket.arn;
    this.bucketName = bucket.bucket;
    this.policyId = policy.id;
    this.lifecycleId = lifecycle.id;
    this.registerOutputs({
      arn: this.arn,
      bucketName: this.bucketName,
      policyId: this.policyId,
      lifecycleId: this.lifecycleId,
    });
  }
}

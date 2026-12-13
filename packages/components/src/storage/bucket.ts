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
const LIFECYCLE_RULE_ID = "noncurrent-versions";
const LIFECYCLE_RULE_STATUS = "Enabled";
const ABORT_INCOMPLETE_UPLOAD_DAYS = 7;

export interface BucketArgs extends BucketSpec {
  bucketName: string;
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
            bucketKeyEnabled: true,
          },
        ],
      },
      kept,
    );

    const policy = new aws.s3.BucketPolicy(
      `${name}-tls-policy`,
      {
        bucket: bucket.id,
        policy: pulumi.jsonStringify({
          Version: POLICY_VERSION,
          Statement: [
            {
              Sid: DENY_INSECURE_TRANSPORT,
              Effect: "Deny",
              Principal: "*",
              Action: "s3:*",
              Resource: [bucket.arn, pulumi.interpolate`${bucket.arn}/*`],
              Condition: { Bool: { "aws:SecureTransport": "false" } },
            },
            {
              Sid: DENY_OUTDATED_TLS,
              Effect: "Deny",
              Principal: "*",
              Action: "s3:*",
              Resource: [bucket.arn, pulumi.interpolate`${bucket.arn}/*`],
              Condition: { NumericLessThan: { "s3:TlsVersion": MIN_TLS_VERSION } },
            },
          ],
        }),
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

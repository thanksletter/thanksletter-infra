import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as pulumi from "@pulumi/pulumi";
import { Bucket, type BucketArgs } from "./bucket";

const BUCKET_TYPE = "aws:s3/bucket:Bucket";
const PUBLIC_ACCESS_BLOCK_TYPE = "aws:s3/bucketPublicAccessBlock:BucketPublicAccessBlock";
const OWNERSHIP_TYPE = "aws:s3/bucketOwnershipControls:BucketOwnershipControls";
const VERSIONING_TYPE = "aws:s3/bucketVersioning:BucketVersioning";
const ENCRYPTION_TYPE =
  "aws:s3/bucketServerSideEncryptionConfiguration:BucketServerSideEncryptionConfiguration";
const POLICY_TYPE = "aws:s3/bucketPolicy:BucketPolicy";
const LIFECYCLE_TYPE = "aws:s3/bucketLifecycleConfiguration:BucketLifecycleConfiguration";

type Inputs = Record<string, unknown>;

interface ResourceOptions {
  protect: boolean | undefined;
  retainOnDelete: boolean | undefined;
}

interface Created {
  byType: Map<string, Inputs[]>;
  names: string[];
  options: Map<string, ResourceOptions>;
}

const ARGS: BucketArgs = {
  bucketName: "thanksletter-pulumi-state",
  versioning: true,
  noncurrentVersions: { expireDays: 30, keep: 10 },
  protect: false,
  retainOnDelete: false,
};

async function createBucket(name: string, args: BucketArgs): Promise<Created> {
  const created: Created = { byType: new Map(), names: [], options: new Map() };

  await pulumi.runtime.setMocks(
    {
      newResource(resource) {
        const inputs: Inputs = resource.inputs;
        if (resource.type === Bucket.TYPE) {
          return { id: undefined, state: inputs };
        }
        created.names.push(resource.name);
        created.byType.set(resource.type, [...(created.byType.get(resource.type) ?? []), inputs]);
        if (resource.type === BUCKET_TYPE) {
          const bucketName = String(inputs.bucket);
          return {
            id: bucketName,
            state: { ...inputs, arn: `arn:aws:s3:::${bucketName}` },
          };
        }
        return { id: `${resource.name}-id`, state: inputs };
      },
      call(call) {
        throw new Error(`예상하지 않은 조회가 실행되었습니다: ${call.token}`);
      },
    },
    "thanksletter",
    "main",
    false,
  );

  const bucket = new Bucket(name, args, {
    transformations: [
      (resource) => {
        created.options.set(resource.name, {
          protect: resource.opts.protect,
          retainOnDelete: resource.opts.retainOnDelete,
        });
        return undefined;
      },
    ],
  });
  await pulumi.runtime.serializeProperties(name, {
    arn: bucket.arn,
    bucketName: bucket.bucketName,
    policyId: bucket.policyId,
    lifecycleId: bucket.lifecycleId,
  });
  return created;
}

function only(created: Created, type: string): Inputs {
  const items = created.byType.get(type) ?? [];
  assert.equal(items.length, 1, `${type} 리소스가 하나여야 합니다.`);
  return items[0];
}

describe("S3 버킷 컴포넌트", () => {
  it("지정한 이름으로 버킷을 생성하고 객체가 남아 있으면 삭제를 막는다.", async () => {
    const created = await createBucket("bucket-name", ARGS);
    const bucket = only(created, BUCKET_TYPE);

    assert.equal(bucket.bucket, "thanksletter-pulumi-state");
    assert.equal(bucket.forceDestroy, false);
  });

  it("퍼블릭 접근을 모두 차단하고 ACL을 비활성화한다.", async () => {
    const created = await createBucket("bucket-public", ARGS);

    assert.deepEqual(only(created, PUBLIC_ACCESS_BLOCK_TYPE), {
      bucket: "thanksletter-pulumi-state",
      blockPublicAcls: true,
      ignorePublicAcls: true,
      blockPublicPolicy: true,
      restrictPublicBuckets: true,
    });
    assert.deepEqual(only(created, OWNERSHIP_TYPE).rule, { objectOwnership: "BucketOwnerEnforced" });
  });

  it("기본 암호화를 적용한다.", async () => {
    const created = await createBucket("bucket-encryption", ARGS);

    assert.deepEqual(only(created, ENCRYPTION_TYPE).rules, [
      { applyServerSideEncryptionByDefault: { sseAlgorithm: "AES256" }, bucketKeyEnabled: true },
    ]);
  });

  it("설정에 따라 버전 관리를 활성화하거나 일시 중지한다.", async () => {
    const enabled = await createBucket("bucket-versioning-on", ARGS);
    assert.deepEqual(only(enabled, VERSIONING_TYPE).versioningConfiguration, { status: "Enabled" });
  });

  it("버전 관리를 비활성화하면 일시 중지 상태로 지정한다.", async () => {
    const suspended = await createBucket("bucket-versioning-off", { ...ARGS, versioning: false });
    assert.deepEqual(only(suspended, VERSIONING_TYPE).versioningConfiguration, {
      status: "Suspended",
    });
  });

  it("이전 버전을 지정한 일수 뒤 삭제하되 최근 버전은 지정한 개수만큼 유지하고, 끊긴 업로드는 7일 뒤 삭제한다.", async () => {
    const created = await createBucket("bucket-lifecycle", {
      ...ARGS,
      noncurrentVersions: { expireDays: 45, keep: 3 },
    });

    assert.deepEqual(only(created, LIFECYCLE_TYPE), {
      bucket: "thanksletter-pulumi-state",
      rules: [
        {
          id: "noncurrent-versions",
          status: "Enabled",
          filter: {},
          noncurrentVersionExpiration: { noncurrentDays: 45, newerNoncurrentVersions: 3 },
          abortIncompleteMultipartUpload: { daysAfterInitiation: 7 },
        },
      ],
    });
  });

  it("HTTPS가 아닌 요청과 TLS 1.2 미만 요청을 모두 거부하는 정책을 연결한다.", async () => {
    const created = await createBucket("bucket-policy", ARGS);

    assert.deepEqual(JSON.parse(String(only(created, POLICY_TYPE).policy)), {
      Version: "2012-10-17",
      Statement: [
        {
          Sid: "DenyInsecureTransport",
          Effect: "Deny",
          Principal: "*",
          Action: "s3:*",
          Resource: [
            "arn:aws:s3:::thanksletter-pulumi-state",
            "arn:aws:s3:::thanksletter-pulumi-state/*",
          ],
          Condition: { Bool: { "aws:SecureTransport": "false" } },
        },
        {
          Sid: "DenyOutdatedTls",
          Effect: "Deny",
          Principal: "*",
          Action: "s3:*",
          Resource: [
            "arn:aws:s3:::thanksletter-pulumi-state",
            "arn:aws:s3:::thanksletter-pulumi-state/*",
          ],
          Condition: { NumericLessThan: { "s3:TlsVersion": 1.2 } },
        },
      ],
    });
  });

  it("하위 리소스 이름에 컴포넌트 이름을 접두사로 사용한다.", async () => {
    const created = await createBucket("bucket-names", ARGS);

    assert.deepEqual(created.names.sort(), [
      "bucket-names",
      "bucket-names-encryption",
      "bucket-names-lifecycle",
      "bucket-names-ownership",
      "bucket-names-public-access-block",
      "bucket-names-tls-policy",
      "bucket-names-versioning",
    ]);
  });

  it("삭제 보호와 삭제 시 보존을 모든 하위 리소스에 적용한다.", async () => {
    const created = await createBucket("bucket-kept", {
      ...ARGS,
      protect: true,
      retainOnDelete: true,
    });

    assert.equal(created.options.size, 7);
    for (const [name, options] of created.options) {
      assert.deepEqual(options, { protect: true, retainOnDelete: true }, name);
    }
  });

  it("삭제 보호와 삭제 시 보존을 비활성화하면 하위 리소스에도 적용하지 않는다.", async () => {
    const created = await createBucket("bucket-unkept", ARGS);

    assert.equal(created.options.size, 7);
    for (const [name, options] of created.options) {
      assert.deepEqual(options, { protect: false, retainOnDelete: false }, name);
    }
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as pulumi from "@pulumi/pulumi";
import {
  Bucket,
  type BucketArgs,
  type BucketPolicyDocument,
  type BucketPolicyStatement,
} from "./bucket";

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
  dependsOn: string[];
}

interface Outputs {
  arn: string;
  bucketName: string;
}

interface Created {
  byType: Map<string, Inputs[]>;
  names: string[];
  options: Map<string, ResourceOptions>;
  outputs: Outputs;
}

const BUCKET_NAMES = ["thanksletter-pulumi-state", "thanksletter-uploads"];

function bucketArn(bucketName: string): string {
  return `arn:aws:s3:::${bucketName}`;
}

const ARGS: BucketArgs = {
  bucketName: "thanksletter-pulumi-state",
  versioning: true,
  noncurrentVersions: { expireDays: 30, keep: 10 },
  expireDays: null,
  logDelivery: null,
  protect: false,
  retainOnDelete: false,
};

const LOG_ARGS: BucketArgs = {
  ...ARGS,
  bucketName: "thanksletter-alb-logs",
  versioning: false,
  expireDays: 30,
  logDelivery: { principalAccountId: "600734575887", accountId: "111122223333" },
};

async function createBucket(name: string, args: BucketArgs): Promise<Created> {
  const created: Created = {
    byType: new Map(),
    names: [],
    options: new Map(),
    outputs: { arn: "", bucketName: "" },
  };
  const pendingDependencies: Promise<void>[] = [];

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
            state: { ...inputs, arn: bucketArn(bucketName) },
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
        const options: ResourceOptions = {
          protect: resource.opts.protect,
          retainOnDelete: resource.opts.retainOnDelete,
          dependsOn: [],
        };
        created.options.set(resource.name, options);
        const dependsOn = resource.opts.dependsOn;
        for (const dependency of Array.isArray(dependsOn) ? dependsOn : []) {
          pendingDependencies.push(
            new Promise((resolve) => {
              pulumi.output(dependency).urn.apply((urn) => {
                options.dependsOn.push(urn.split("::").pop() ?? urn);
                resolve();
                return urn;
              });
            }),
          );
        }
        return undefined;
      },
    ],
  });
  const outputs: Record<string, unknown> = await pulumi.runtime.serializeProperties(name, {
    arn: bucket.arn,
    bucketName: bucket.bucketName,
    policyId: bucket.policyId,
    lifecycleId: bucket.lifecycleId,
  });
  await Promise.all(pendingDependencies);
  created.outputs = { arn: String(outputs.arn), bucketName: String(outputs.bucketName) };
  return created;
}

function only(created: Created, type: string): Inputs {
  const items = created.byType.get(type) ?? [];
  assert.equal(items.length, 1, `${type} 리소스가 하나여야 합니다.`);
  return items[0];
}

function policyOf(created: Created): BucketPolicyDocument {
  return JSON.parse(String(only(created, POLICY_TYPE).policy));
}

function statement(policy: BucketPolicyDocument, sid: string): BucketPolicyStatement {
  const found = policy.Statement.find((item) => item.Sid === sid);
  assert.ok(found, `${sid} 규칙이 있어야 합니다.`);
  return found;
}

const CHILD_TYPES = [
  PUBLIC_ACCESS_BLOCK_TYPE,
  OWNERSHIP_TYPE,
  VERSIONING_TYPE,
  LIFECYCLE_TYPE,
  ENCRYPTION_TYPE,
  POLICY_TYPE,
];
const PUBLIC_ACCESS_FLAGS = [
  "blockPublicAcls",
  "ignorePublicAcls",
  "blockPublicPolicy",
  "restrictPublicBuckets",
];
const STATEMENT_IDS = ["DenyInsecureTransport", "DenyOutdatedTls"];
describe("S3 버킷 컴포넌트", () => {
  describe("버킷", () => {
    it("지정한 이름으로 버킷을 생성한다.", async () => {
      const created = await createBucket("bucket-name", ARGS);

      assert.equal(only(created, BUCKET_TYPE).bucket, ARGS.bucketName);
    });

    it("버킷에 파일이 남아 있으면 버킷을 삭제하지 않는다.", async () => {
      const created = await createBucket("bucket-force-destroy", ARGS);

      assert.equal(only(created, BUCKET_TYPE).forceDestroy, false);
    });

    it("버킷 이름 태그에 컴포넌트 이름을 사용한다.", async () => {
      const created = await createBucket("bucket-tags", ARGS);

      assert.deepEqual(only(created, BUCKET_TYPE).tags, { Name: "bucket-tags" });
    });

    it("버킷 ARN과 이름을 출력값으로 반환한다.", async () => {
      const created = await createBucket("bucket-outputs", ARGS);

      assert.deepEqual(created.outputs, {
        arn: bucketArn(ARGS.bucketName),
        bucketName: ARGS.bucketName,
      });
    });

    it("암호화, 버전 관리 등 모든 설정을 생성한 버킷에 적용한다.", async () => {
      const created = await createBucket("bucket-children", ARGS);

      for (const type of CHILD_TYPES) {
        assert.equal(only(created, type).bucket, ARGS.bucketName, type);
      }
    });
  });

  describe("버킷 이름", () => {
    for (const bucketName of BUCKET_NAMES) {
      it(`${bucketName} 버킷을 생성하면 모든 설정과 정책을 해당 버킷에 적용한다.`, async () => {
        const created = await createBucket(`bucket-${bucketName}`, { ...ARGS, bucketName });
        const arn = bucketArn(bucketName);

        assert.equal(only(created, BUCKET_TYPE).bucket, bucketName);
        assert.deepEqual(created.outputs, { arn, bucketName });
        for (const type of CHILD_TYPES) {
          assert.equal(only(created, type).bucket, bucketName, type);
        }
        for (const item of policyOf(created).Statement) {
          assert.deepEqual(item.Resource, [arn, `${arn}/*`], item.Sid);
        }
      });
    }
  });

  describe("퍼블릭 접근", () => {
    for (const flag of PUBLIC_ACCESS_FLAGS) {
      it(`퍼블릭 접근 차단의 ${flag}를 활성화한다.`, async () => {
        const created = await createBucket(`bucket-public-${flag.toLowerCase()}`, ARGS);

        assert.equal(only(created, PUBLIC_ACCESS_BLOCK_TYPE)[flag], true);
      });
    }

    it("모든 파일의 소유자를 버킷 소유자로 고정해 ACL을 사용하지 않는다.", async () => {
      const created = await createBucket("bucket-ownership", ARGS);

      assert.deepEqual(only(created, OWNERSHIP_TYPE).rule, { objectOwnership: "BucketOwnerEnforced" });
    });
  });

  describe("암호화", () => {
    it("기본 암호화에 AES256을 사용한다.", async () => {
      const created = await createBucket("bucket-encryption-algorithm", ARGS);
      const [rule] = only(created, ENCRYPTION_TYPE).rules as Inputs[];

      assert.deepEqual(rule.applyServerSideEncryptionByDefault, { sseAlgorithm: "AES256" });
    });

    it("KMS 암호화에만 효과가 있는 버킷 키는 비활성화한다.", async () => {
      const created = await createBucket("bucket-encryption-key", ARGS);
      const [rule] = only(created, ENCRYPTION_TYPE).rules as Inputs[];

      assert.equal(rule.bucketKeyEnabled, false);
    });
  });

  describe("버전 관리", () => {
    it("버전 관리를 활성화하면 활성화 상태로 지정한다.", async () => {
      const created = await createBucket("bucket-versioning-on", ARGS);

      assert.deepEqual(only(created, VERSIONING_TYPE).versioningConfiguration, { status: "Enabled" });
    });

    it("버전 관리를 비활성화하면 일시 중지 상태로 지정한다.", async () => {
      const created = await createBucket("bucket-versioning-off", { ...ARGS, versioning: false });

      assert.deepEqual(only(created, VERSIONING_TYPE).versioningConfiguration, {
        status: "Suspended",
      });
    });
  });

  describe("수명 주기", () => {
    const LIFECYCLE_ARGS: BucketArgs = { ...ARGS, noncurrentVersions: { expireDays: 45, keep: 3 } };

    async function lifecycleRule(name: string): Promise<Inputs> {
      const created = await createBucket(name, LIFECYCLE_ARGS);
      const rules = only(created, LIFECYCLE_TYPE).rules as Inputs[];
      assert.equal(rules.length, 1);
      return rules[0];
    }

    it("수명 주기 규칙을 버킷의 모든 파일에 적용한다.", async () => {
      const rule = await lifecycleRule("bucket-lifecycle-scope");

      assert.equal(rule.id, "noncurrent-versions");
      assert.equal(rule.status, "Enabled");
      assert.deepEqual(rule.filter, {});
    });

    it("이전 버전을 지정한 일수 뒤 삭제한다.", async () => {
      const rule = await lifecycleRule("bucket-lifecycle-days");

      assert.equal((rule.noncurrentVersionExpiration as Inputs).noncurrentDays, 45);
    });

    it("기간이 지나도 최근 이전 버전은 지정한 개수만큼 남긴다.", async () => {
      const rule = await lifecycleRule("bucket-lifecycle-keep");

      assert.equal((rule.noncurrentVersionExpiration as Inputs).newerNoncurrentVersions, 3);
    });

    it("완료되지 않은 업로드는 7일 뒤 삭제한다.", async () => {
      const rule = await lifecycleRule("bucket-lifecycle-upload");

      assert.deepEqual(rule.abortIncompleteMultipartUpload, { daysAfterInitiation: 7 });
    });

    it("보관 기간을 지정하면 현재 파일도 지정한 일수 뒤 삭제한다.", async () => {
      const created = await createBucket("bucket-lifecycle-expire", LOG_ARGS);
      const rules = only(created, LIFECYCLE_TYPE).rules as Inputs[];

      assert.deepEqual(
        rules.map((rule) => rule.id),
        ["noncurrent-versions", "current-objects"],
      );
      assert.deepEqual(rules[1], {
        id: "current-objects",
        status: "Enabled",
        filter: {},
        expiration: { days: 30 },
      });
    });

    it("버전 관리를 적용한 뒤 수명 주기 규칙을 적용한다.", async () => {
      const created = await createBucket("bucket-lifecycle-order", ARGS);

      assert.deepEqual(created.options.get("bucket-lifecycle-order-lifecycle")?.dependsOn, [
        "bucket-lifecycle-order-versioning",
      ]);
    });
  });

  describe("버킷 정책", () => {
    it("정책 문법 버전으로 2012-10-17을 사용한다.", async () => {
      const policy = policyOf(await createBucket("bucket-policy-version", ARGS));

      assert.equal(policy.Version, "2012-10-17");
    });

    it("정책에는 HTTP 요청 거부와 TLS 1.2 미만 요청 거부, 두 규칙만 있다.", async () => {
      const policy = policyOf(await createBucket("bucket-policy-statements", ARGS));

      assert.deepEqual(
        policy.Statement.map((item) => item.Sid),
        STATEMENT_IDS,
      );
    });

    for (const sid of STATEMENT_IDS) {
      it(`${sid} 규칙은 모든 사용자의 모든 S3 요청을 거부 대상으로 한다.`, async () => {
        const policy = policyOf(await createBucket(`bucket-policy-deny-${sid.toLowerCase()}`, ARGS));
        const found = statement(policy, sid);

        assert.equal(found.Effect, "Deny");
        assert.equal(found.Principal, "*");
        assert.equal(found.Action, "s3:*");
      });

      it(`${sid} 규칙은 버킷과 버킷에 저장된 모든 파일에 적용한다.`, async () => {
        const policy = policyOf(await createBucket(`bucket-policy-resource-${sid.toLowerCase()}`, ARGS));

        const arn = bucketArn(ARGS.bucketName);

        assert.deepEqual(statement(policy, sid).Resource, [arn, `${arn}/*`]);
      });
    }

    it("HTTP 요청을 거부한다.", async () => {
      const policy = policyOf(await createBucket("bucket-policy-transport", ARGS));

      assert.deepEqual(statement(policy, "DenyInsecureTransport").Condition, {
        Bool: { "aws:SecureTransport": "false" },
      });
    });

    it("TLS 1.2 미만 요청을 거부한다.", async () => {
      const policy = policyOf(await createBucket("bucket-policy-tls", ARGS));

      assert.deepEqual(statement(policy, "DenyOutdatedTls").Condition, {
        NumericLessThan: { "s3:TlsVersion": 1.2 },
      });
    });

    it("ELB 로그 전송을 허용하면 로그 전송 규칙을 추가한다.", async () => {
      const policy = policyOf(await createBucket("bucket-policy-log-statements", LOG_ARGS));

      assert.deepEqual(
        policy.Statement.map((item) => item.Sid),
        [...STATEMENT_IDS, "AllowElbLogDelivery"],
      );
    });

    it("ELB 계정에는 내 계정의 AWSLogs 경로에 파일을 쓰는 권한만 준다.", async () => {
      const policy = policyOf(await createBucket("bucket-policy-log-delivery", LOG_ARGS));
      const arn = bucketArn(LOG_ARGS.bucketName);

      assert.deepEqual(statement(policy, "AllowElbLogDelivery"), {
        Sid: "AllowElbLogDelivery",
        Effect: "Allow",
        Principal: { AWS: "arn:aws:iam::600734575887:root" },
        Action: "s3:PutObject",
        Resource: [`${arn}/*/AWSLogs/111122223333/*`],
      });
    });

    it("퍼블릭 접근 차단을 적용한 뒤 정책을 연결한다.", async () => {
      const created = await createBucket("bucket-policy-order", ARGS);

      assert.deepEqual(created.options.get("bucket-policy-order-tls-policy")?.dependsOn, [
        "bucket-policy-order-public-access-block",
      ]);
    });
  });

  describe("리소스 옵션", () => {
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
      const created = await createBucket("bucket-kept", { ...ARGS, protect: true, retainOnDelete: true });

      assert.equal(created.options.size, 7);
      for (const [name, options] of created.options) {
        assert.equal(options.protect, true, name);
        assert.equal(options.retainOnDelete, true, name);
      }
    });

    it("삭제 보호와 삭제 시 보존을 비활성화하면 하위 리소스에도 적용하지 않는다.", async () => {
      const created = await createBucket("bucket-unkept", ARGS);

      assert.equal(created.options.size, 7);
      for (const [name, options] of created.options) {
        assert.equal(options.protect, false, name);
        assert.equal(options.retainOnDelete, false, name);
      }
    });
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as pulumi from "@pulumi/pulumi";
import { lifecyclePolicyDocument, Repository, type RepositoryArgs } from "./repository";

const ECR_REPOSITORY_TYPE = "aws:ecr/repository:Repository";
const ECR_LIFECYCLE_POLICY_TYPE = "aws:ecr/lifecyclePolicy:LifecyclePolicy";
const REGISTRY = "000000000000.dkr.ecr.ap-northeast-2.amazonaws.com";

type Inputs = Record<string, unknown>;

interface Created {
  repositories: (Inputs & { resourceName: string })[];
  policies: Inputs[];
  protectedNames: string[];
}

const ARGS: RepositoryArgs = {
  repositoryName: "thanksletter-web",
  imageTagMutability: "IMMUTABLE",
  scanOnPush: true,
  lifecycleRules: [
    { tagStatus: "tagged", tagPrefixes: ["prod-"], count: { countType: "imageCountMoreThan", countNumber: 30 } },
    { tagStatus: "untagged", count: { countType: "sinceImagePushed", countUnit: "days", countNumber: 7 } },
  ],
  protect: false,
};

async function createRepository(
  name: string,
  args: RepositoryArgs,
): Promise<{ repositoryUrl: string; created: Created }> {
  const created: Created = { repositories: [], policies: [], protectedNames: [] };

  await pulumi.runtime.setMocks(
    {
      newResource(resource) {
        const inputs: Inputs = resource.inputs;
        switch (resource.type) {
          case Repository.TYPE:
            return { id: undefined, state: inputs };
          case ECR_REPOSITORY_TYPE: {
            created.repositories.push({ ...inputs, resourceName: resource.name });
            const repositoryName = String(inputs.name);
            return {
              id: repositoryName,
              state: {
                ...inputs,
                arn: `arn:aws:ecr:ap-northeast-2:000000000000:repository/${repositoryName}`,
                repositoryUrl: `${REGISTRY}/${repositoryName}`,
              },
            };
          }
          case ECR_LIFECYCLE_POLICY_TYPE:
            created.policies.push(inputs);
            return { id: `${resource.name}-id`, state: inputs };
          default:
            throw new Error(`예상하지 않은 리소스가 생성되었습니다: ${resource.type}`);
        }
      },
      call(call) {
        throw new Error(`예상하지 않은 조회가 실행되었습니다: ${call.token}`);
      },
    },
    "thanksletter",
    "main",
    false,
  );

  const repository = new Repository(name, args);
  const outputs = await pulumi.runtime.serializeProperties(name, {
    repositoryUrl: repository.repositoryUrl,
    lifecyclePolicyId: repository.lifecyclePolicyId,
  });
  return { repositoryUrl: outputs.repositoryUrl, created };
}

describe("컨테이너 저장소 컴포넌트", () => {
  it("지정한 이름으로 저장소를 생성하고 주소를 출력한다.", async () => {
    const { repositoryUrl, created } = await createRepository("ecr-name", ARGS);

    assert.equal(created.repositories.length, 1);
    assert.equal(created.repositories[0].resourceName, "ecr-name");
    assert.equal(created.repositories[0].name, "thanksletter-web");
    assert.equal(repositoryUrl, `${REGISTRY}/thanksletter-web`);
  });

  it("태그 변경 금지, 푸시 시 검사, 암호화를 적용하고 이미지가 남아 있으면 삭제를 막는다.", async () => {
    const { created } = await createRepository("ecr-settings", ARGS);
    const repository = created.repositories[0];

    assert.equal(repository.imageTagMutability, "IMMUTABLE");
    assert.deepEqual(repository.imageScanningConfiguration, { scanOnPush: true });
    assert.deepEqual(repository.encryptionConfigurations, [{ encryptionType: "AES256" }]);
    assert.equal(repository.forceDelete, false);
  });

  it("규칙 목록으로 생성한 수명 주기 정책을 저장소에 연결한다.", async () => {
    const { created } = await createRepository("ecr-lifecycle", ARGS);

    assert.equal(created.policies.length, 1);
    assert.equal(created.policies[0].repository, "thanksletter-web");
    assert.equal(created.policies[0].policy, lifecyclePolicyDocument(ARGS.lifecycleRules));
  });

  it("설정에 따라 태그 변경을 허용하고 검사를 비활성화한다.", async () => {
    const { created } = await createRepository("ecr-mutable", {
      ...ARGS,
      imageTagMutability: "MUTABLE",
      scanOnPush: false,
    });

    assert.equal(created.repositories[0].imageTagMutability, "MUTABLE");
    assert.deepEqual(created.repositories[0].imageScanningConfiguration, { scanOnPush: false });
  });
});

describe("수명 주기 정책 문서", () => {
  it("목록 순서대로 우선순위를 지정하고 태그 접두사와 개수, 기간 조건을 반영한다.", () => {
    const document = lifecyclePolicyDocument([
      { tagStatus: "tagged", tagPrefixes: ["prod-"], count: { countType: "imageCountMoreThan", countNumber: 30 } },
      { tagStatus: "tagged", tagPrefixes: ["dev-", "feature-"], count: { countType: "imageCountMoreThan", countNumber: 20 } },
      { tagStatus: "untagged", count: { countType: "sinceImagePushed", countUnit: "days", countNumber: 7 } },
      { tagStatus: "any", count: { countType: "imageCountMoreThan", countNumber: 100 } },
    ]);

    assert.deepEqual(JSON.parse(document), {
      rules: [
        {
          rulePriority: 1,
          selection: {
            tagStatus: "tagged",
            tagPrefixList: ["prod-"],
            countType: "imageCountMoreThan",
            countNumber: 30,
          },
          action: { type: "expire" },
        },
        {
          rulePriority: 2,
          selection: {
            tagStatus: "tagged",
            tagPrefixList: ["dev-", "feature-"],
            countType: "imageCountMoreThan",
            countNumber: 20,
          },
          action: { type: "expire" },
        },
        {
          rulePriority: 3,
          selection: {
            tagStatus: "untagged",
            countType: "sinceImagePushed",
            countUnit: "days",
            countNumber: 7,
          },
          action: { type: "expire" },
        },
        {
          rulePriority: 4,
          selection: { tagStatus: "any", countType: "imageCountMoreThan", countNumber: 100 },
          action: { type: "expire" },
        },
      ],
    });
  });
});

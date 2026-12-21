import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { mockArn, usePulumiMocks, valueOf } from "../pulumi-mocks";
import {
  type AssumeRolePolicyDocument,
  GithubActionsRole,
  type GithubActionsRoleArgs,
  iamManagementPolicyDocument,
  type PolicyDocument,
} from "./role";

const PROVIDER_ARN = "arn:aws:iam::000000000000:oidc-provider/token.actions.githubusercontent.com";
const AUDIENCE_KEY = "token.actions.githubusercontent.com:aud";
const SUBJECT_KEY = "token.actions.githubusercontent.com:sub";
const REPOSITORY_ARN = "arn:aws:ecr:ap-northeast-2:000000000000:repository/thanksletter-web";
const SERVICE_ARN = "arn:aws:ecs:ap-northeast-2:000000000000:service/thanksletter-cluster/thanksletter-dev-web";
const EXECUTION_ROLE_ARN = "arn:aws:iam::000000000000:role/thanksletter-dev-web-execution";
const TASK_ROLE_ARN = "arn:aws:iam::000000000000:role/thanksletter-dev-web-task";

const ARGS: GithubActionsRoleArgs = {
  roleName: "thanksletter-github-deploy",
  providerArn: PROVIDER_ARN,
  repository: "thanksletter@100/thanksletter-infra@200",
  branches: ["main"],
  environments: [],
  managedPolicies: ["AdministratorAccess"],
  iamNamePrefix: null,
  ecsDeployTargets: null,
  maxSessionHours: 1,
  protect: false,
};

describe("GitHub Actions 역할", () => {
  before(usePulumiMocks);

  it("지정한 이름으로 역할을 생성한다.", async () => {
    const deploy = new GithubActionsRole("role-name", ARGS);

    const name = await valueOf(deploy.roleName);

    assert.equal(name, "thanksletter-github-deploy");
  });

  it("역할 ARN을 반환한다.", async () => {
    const deploy = new GithubActionsRole("role-arn", ARGS);

    const arn = await valueOf(deploy.arn);

    assert.equal(arn, mockArn("role-arn"));
  });

  it("세션 시간을 초 단위로 지정한다.", async () => {
    const deploy = new GithubActionsRole("role-session", { ...ARGS, maxSessionHours: 2 });

    const seconds = await valueOf(deploy.role.maxSessionDuration);

    assert.equal(seconds, 7200);
  });

  describe("신뢰 정책", () => {
    it("지정한 OIDC 공급자가 발급한 토큰만 허용한다.", async () => {
      const deploy = new GithubActionsRole("trust-provider", ARGS);

      const policy: AssumeRolePolicyDocument = JSON.parse(await valueOf(deploy.role.assumeRolePolicy));

      assert.deepEqual(policy.Statement[0].Principal, { Federated: PROVIDER_ARN });
    });

    it("웹 자격 증명으로 역할을 맡는 요청만 허용한다.", async () => {
      const deploy = new GithubActionsRole("trust-action", ARGS);

      const policy: AssumeRolePolicyDocument = JSON.parse(await valueOf(deploy.role.assumeRolePolicy));

      assert.equal(policy.Statement[0].Action, "sts:AssumeRoleWithWebIdentity");
    });

    it("토큰 대상이 AWS STS인 경우에만 허용한다.", async () => {
      const deploy = new GithubActionsRole("trust-audience", ARGS);

      const policy: AssumeRolePolicyDocument = JSON.parse(await valueOf(deploy.role.assumeRolePolicy));

      assert.equal(policy.Statement[0].Condition.StringEquals[AUDIENCE_KEY], "sts.amazonaws.com");
    });

    it("허용 규칙은 하나만 둔다.", async () => {
      const deploy = new GithubActionsRole("trust-statements", ARGS);

      const policy: AssumeRolePolicyDocument = JSON.parse(await valueOf(deploy.role.assumeRolePolicy));

      assert.equal(policy.Statement.length, 1);
    });

    describe("main 브랜치만 지정하면", () => {
      it("지정한 저장소의 main 브랜치에서 실행된 작업만 허용한다.", async () => {
        const deploy = new GithubActionsRole("trust-main", ARGS);

        const policy: AssumeRolePolicyDocument = JSON.parse(await valueOf(deploy.role.assumeRolePolicy));

        assert.deepEqual(policy.Statement[0].Condition.StringLike[SUBJECT_KEY], [
          "repo:thanksletter@100/thanksletter-infra@200:ref:refs/heads/main",
        ]);
      });
    });

    describe("환경만 지정하면", () => {
      it("지정한 저장소의 해당 환경에서 실행된 작업만 허용한다.", async () => {
        const deploy = new GithubActionsRole("trust-environment", { ...ARGS, branches: [], environments: ["prod"] });

        const policy: AssumeRolePolicyDocument = JSON.parse(await valueOf(deploy.role.assumeRolePolicy));

        assert.deepEqual(policy.Statement[0].Condition.StringLike[SUBJECT_KEY], [
          "repo:thanksletter@100/thanksletter-infra@200:environment:prod",
        ]);
      });
    });

    describe("브랜치와 환경을 함께 지정하면", () => {
      it("브랜치와 환경 조건을 모두 추가한다.", async () => {
        const deploy = new GithubActionsRole("trust-both", { ...ARGS, environments: ["prod"] });

        const policy: AssumeRolePolicyDocument = JSON.parse(await valueOf(deploy.role.assumeRolePolicy));

        assert.deepEqual(policy.Statement[0].Condition.StringLike[SUBJECT_KEY], [
          "repo:thanksletter@100/thanksletter-infra@200:ref:refs/heads/main",
          "repo:thanksletter@100/thanksletter-infra@200:environment:prod",
        ]);
      });
    });

    describe("브랜치 접두사 패턴을 지정하면", () => {
      it("접두사로 시작하는 브랜치에서 실행된 작업을 허용한다.", async () => {
        const deploy = new GithubActionsRole("trust-prefix", { ...ARGS, branches: ["thsltr-*"] });

        const policy: AssumeRolePolicyDocument = JSON.parse(await valueOf(deploy.role.assumeRolePolicy));

        assert.deepEqual(policy.Statement[0].Condition.StringLike[SUBJECT_KEY], [
          "repo:thanksletter@100/thanksletter-infra@200:ref:refs/heads/thsltr-*",
        ]);
      });
    });

    describe("브랜치를 여러 개 지정하면", () => {
      it("브랜치마다 허용 조건을 추가한다.", async () => {
        const deploy = new GithubActionsRole("trust-branches", { ...ARGS, branches: ["main", "release/v1"] });

        const policy: AssumeRolePolicyDocument = JSON.parse(await valueOf(deploy.role.assumeRolePolicy));

        assert.deepEqual(policy.Statement[0].Condition.StringLike[SUBJECT_KEY], [
          "repo:thanksletter@100/thanksletter-infra@200:ref:refs/heads/main",
          "repo:thanksletter@100/thanksletter-infra@200:ref:refs/heads/release/v1",
        ]);
      });
    });
  });

  describe("관리형 정책", () => {
    it("지정한 AWS 관리형 정책을 연결한다.", async () => {
      const deploy = new GithubActionsRole("policy-arn", ARGS);

      const policyArn = await valueOf(deploy.policyAttachments[0].policyArn);

      assert.equal(policyArn, "arn:aws:iam::aws:policy/AdministratorAccess");
    });

    it("정책을 생성한 역할에 연결한다.", async () => {
      const deploy = new GithubActionsRole("policy-role", ARGS);

      const roleName = await valueOf(deploy.policyAttachments[0].role);

      assert.equal(roleName, "thanksletter-github-deploy");
    });

    describe("정책을 여러 개 지정하면", () => {
      it("정책마다 연결한다.", async () => {
        const deploy = new GithubActionsRole("policy-many", {
          ...ARGS,
          managedPolicies: ["PowerUserAccess", "IAMFullAccess"],
        });

        const policyArns = await Promise.all(
          deploy.policyAttachments.map((attachment) => valueOf(attachment.policyArn)),
        );

        assert.deepEqual(policyArns, [
          "arn:aws:iam::aws:policy/PowerUserAccess",
          "arn:aws:iam::aws:policy/IAMFullAccess",
        ]);
      });
    });
  });

  describe("ECS 배포 권한을 지정하지 않으면", () => {
    it("인라인 정책을 생성하지 않는다.", () => {
      const deploy = new GithubActionsRole("ecs-none", ARGS);

      assert.equal(deploy.ecsDeployPolicy, null);
    });
  });

  describe("ECS 배포 권한을 지정하면", () => {
    const WEB_ARGS: GithubActionsRoleArgs = {
      ...ARGS,
      repository: "thanksletter@100/thanksletter-web@300",
      branches: ["dev"],
      managedPolicies: [],
      ecsDeployTargets: {
        repositoryArns: [REPOSITORY_ARN],
        serviceArns: [SERVICE_ARN],
        executionRoleArns: [EXECUTION_ROLE_ARN],
        taskRoleArns: [TASK_ROLE_ARN],
      },
    };

    it("ECR 로그인 토큰 발급을 허용한다.", async () => {
      const deploy = new GithubActionsRole("ecs-token", WEB_ARGS);

      const policy: PolicyDocument = JSON.parse(await valueOf(deploy.ecsDeployPolicy!.policy));

      assert.deepEqual(policy.Statement[0], { Effect: "Allow", Action: ["ecr:GetAuthorizationToken"], Resource: "*" });
    });

    it("지정한 저장소에만 이미지 푸시를 허용한다.", async () => {
      const deploy = new GithubActionsRole("ecs-push", WEB_ARGS);

      const policy: PolicyDocument = JSON.parse(await valueOf(deploy.ecsDeployPolicy!.policy));

      assert.deepEqual(policy.Statement[1].Resource, [REPOSITORY_ARN]);
    });

    it("작업 정의 조회와 등록을 허용한다.", async () => {
      const deploy = new GithubActionsRole("ecs-task-definition", WEB_ARGS);

      const policy: PolicyDocument = JSON.parse(await valueOf(deploy.ecsDeployPolicy!.policy));

      assert.deepEqual(policy.Statement[2].Action, ["ecs:DescribeTaskDefinition", "ecs:RegisterTaskDefinition"]);
    });

    it("지정한 서비스에만 갱신을 허용한다.", async () => {
      const deploy = new GithubActionsRole("ecs-service", WEB_ARGS);

      const policy: PolicyDocument = JSON.parse(await valueOf(deploy.ecsDeployPolicy!.policy));

      assert.deepEqual(policy.Statement[3], {
        Effect: "Allow",
        Action: ["ecs:DescribeServices", "ecs:UpdateService"],
        Resource: [SERVICE_ARN],
      });
    });

    it("지정한 실행 역할을 ECS 작업에만 넘길 수 있다.", async () => {
      const deploy = new GithubActionsRole("ecs-pass-role", WEB_ARGS);

      const policy: PolicyDocument = JSON.parse(await valueOf(deploy.ecsDeployPolicy!.policy));

      assert.deepEqual(policy.Statement[4], {
        Effect: "Allow",
        Action: ["iam:PassRole"],
        Resource: [EXECUTION_ROLE_ARN, TASK_ROLE_ARN],
        Condition: { StringEquals: { "iam:PassedToService": "ecs-tasks.amazonaws.com" } },
      });
    });

    it("정책을 생성한 역할에 연결한다.", async () => {
      const deploy = new GithubActionsRole("ecs-role", WEB_ARGS);

      const role = await valueOf(deploy.ecsDeployPolicy!.role);

      assert.equal(role, "thanksletter-github-deploy");
    });
  });

  describe("ECS 배포 권한에 저장소만 지정하면", () => {
    const PUSH_ARGS: GithubActionsRoleArgs = {
      ...ARGS,
      repository: "thanksletter@100/thanksletter-server@400",
      branches: ["dev"],
      managedPolicies: [],
      ecsDeployTargets: { repositoryArns: [REPOSITORY_ARN], serviceArns: [], executionRoleArns: [], taskRoleArns: [] },
    };

    it("ECR 로그인과 이미지 푸시만 허용한다.", async () => {
      const deploy = new GithubActionsRole("ecs-push-only", PUSH_ARGS);

      const policy: PolicyDocument = JSON.parse(await valueOf(deploy.ecsDeployPolicy!.policy));

      assert.deepEqual(
        policy.Statement.map((statement) => statement.Action[0]),
        ["ecr:GetAuthorizationToken", "ecr:BatchCheckLayerAvailability"],
      );
    });
  });

  describe("삭제 보호를 활성화하면", () => {
    it("역할과 정책 연결 모두에 삭제 보호를 적용한다.", async () => {
      const protects: (boolean | undefined)[] = [];

      const deploy = new GithubActionsRole(
        "protect-on",
        { ...ARGS, protect: true },
        {
          transformations: [
            (resource) => {
              if (resource.type.startsWith("aws:")) {
                protects.push(resource.opts.protect);
              }
              return undefined;
            },
          ],
        },
      );
      await valueOf(deploy.arn);

      assert.deepEqual(protects, [true, true]);
    });
  });

  describe("삭제 보호를 비활성화하면", () => {
    it("역할과 정책 연결 모두에 삭제 보호를 적용하지 않는다.", async () => {
      const protects: (boolean | undefined)[] = [];

      const deploy = new GithubActionsRole(
        "protect-off",
        ARGS,
        {
          transformations: [
            (resource) => {
              if (resource.type.startsWith("aws:")) {
                protects.push(resource.opts.protect);
              }
              return undefined;
            },
          ],
        },
      );
      await valueOf(deploy.arn);

      assert.deepEqual(protects, [false, false]);
    });
  });

  describe("IAM 이름 접두어를 지정하지 않으면", () => {
    it("IAM 관리 정책을 생성하지 않는다.", () => {
      const deploy = new GithubActionsRole("iam-none", ARGS);

      assert.equal(deploy.iamManagementPolicy, null);
    });
  });

  describe("IAM 이름 접두어를 지정하면", () => {
    it("IAM 관리 정책을 생성한다.", () => {
      const deploy = new GithubActionsRole("iam-prefix", { ...ARGS, iamNamePrefix: "thanksletter-" });

      assert.notEqual(deploy.iamManagementPolicy, null);
    });
  });
});

describe("IAM 관리 정책", () => {
  const policy = JSON.parse(iamManagementPolicyDocument("thanksletter-")) as {
    Statement: { Action: string[]; Resource: string | string[] }[];
  };

  it("접두어로 시작하는 역할만 관리할 수 있다.", () => {
    assert.ok((policy.Statement[0].Resource as string[]).includes("arn:aws:iam::*:role/thanksletter-*"));
  });

  it("접두어로 시작하는 정책만 관리할 수 있다.", () => {
    assert.ok((policy.Statement[0].Resource as string[]).includes("arn:aws:iam::*:policy/thanksletter-*"));
  });

  it("GitHub OIDC 공급자를 관리할 수 있다.", () => {
    assert.ok(
      (policy.Statement[0].Resource as string[]).includes(
        "arn:aws:iam::*:oidc-provider/token.actions.githubusercontent.com",
      ),
    );
  });

  it("사용자는 관리할 수 없다.", () => {
    assert.ok(!(policy.Statement[0].Resource as string[]).some((resource) => resource.includes(":user/")));
  });

  it("나머지 IAM 리소스는 조회와 서비스 연결 역할 생성만 허용한다.", () => {
    assert.deepEqual(policy.Statement[1].Action, ["iam:Get*", "iam:List*", "iam:CreateServiceLinkedRole"]);
  });
});

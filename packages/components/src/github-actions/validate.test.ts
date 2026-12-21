import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseRepositoriesSpec } from "../container-registry";
import { parseServicesSpec } from "../container-service";
import { parseGithubActionsRolesSpec, validateGithubActionsRolesSpec } from "./validate";

const ROLE = {
  repository: "thanksletter@100/thanksletter-infra@200",
  branches: ["main"],
  managedPolicies: ["AdministratorAccess"],
};

const WEB_DEPLOY = {
  repository: "thanksletter@100/thanksletter-web@300",
  branches: ["dev"],
  ecsDeploy: { repositories: ["web"], services: { web: ["dev"] } },
};

describe("GitHub Actions 역할 설정", () => {
  describe("모든 값을 지정하면", () => {
    it("역할 이름별로 지정한 설정을 읽는다.", () => {
      const roles = parseGithubActionsRolesSpec({ deploy: { ...ROLE, maxSessionHours: 2, protect: true } });

      assert.deepEqual(roles, { deploy: { ...ROLE, environments: [], iamNamePrefix: null, ecsDeploy: null, maxSessionHours: 2, protect: true } });
    });
  });

  describe("세션 시간과 삭제 보호를 지정하지 않으면", () => {
    it("세션 1시간, 삭제 보호 비활성화를 사용한다.", () => {
      const roles = parseGithubActionsRolesSpec({ deploy: ROLE });

      assert.deepEqual(roles, { deploy: { ...ROLE, environments: [], iamNamePrefix: null, ecsDeploy: null, maxSessionHours: 1, protect: false } });
    });
  });

  describe("역할이 하나도 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(() => parseGithubActionsRolesSpec({}), /githubActionsRoles:/);
    });
  });

  describe("저장소를 지정하지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, repository: undefined } }),
        /githubActionsRoles\.deploy\.repository: 값을 지정해야 합니다/,
      );
    });
  });

  describe("저장소가 소유자@소유자ID/저장소@저장소ID 형식이 아니면", () => {
    for (const repository of ["thanksletter/thanksletter-infra", "thanksletter@100/thanksletter-infra", "thanksletter@abc/thanksletter-infra@200", "thanksletter@100/*@200"]) {
      it(`${repository}는 오류가 발생한다.`, () => {
        assert.throws(
          () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, repository } }),
          /githubActionsRoles\.deploy\.repository: 소유자@소유자ID\/저장소@저장소ID 형식/,
        );
      });
    }
  });

  describe("브랜치와 환경을 모두 지정하지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, branches: [] } }),
        /githubActionsRoles\.deploy: branches 또는 environments 를 하나 이상 지정해야 합니다/,
      );
    });
  });

  describe("환경만 지정하면", () => {
    it("지정한 환경을 읽는다.", () => {
      const roles = parseGithubActionsRolesSpec({ deploy: { ...ROLE, branches: undefined, environments: ["prod"] } });

      assert.deepEqual(roles.deploy.environments, ["prod"]);
    });

    it("브랜치는 빈 목록으로 읽는다.", () => {
      const roles = parseGithubActionsRolesSpec({ deploy: { ...ROLE, branches: undefined, environments: ["prod"] } });

      assert.deepEqual(roles.deploy.branches, []);
    });
  });

  describe("환경 이름에 와일드카드나 공백이 있으면", () => {
    for (const environment of ["*", "pr od", "prod/*"]) {
      it(`${environment}는 오류가 발생한다.`, () => {
        assert.throws(
          () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, environments: [environment] } }),
          /githubActionsRoles\.deploy\.environments\[0\]: .* 올바른 환경 이름이 아닙니다/,
        );
      });
    }
  });

  describe("브랜치 이름에 접두사 없는 와일드카드나 공백이 있으면", () => {
    for (const branch of ["*", "*-dev", "thsltr-*-web", "my branch"]) {
      it(`${branch}는 오류가 발생한다.`, () => {
        assert.throws(
          () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, branches: [branch] } }),
          /githubActionsRoles\.deploy\.branches\[0\]: .* 올바른 브랜치 이름이 아닙니다/,
        );
      });
    }
  });

  describe("브랜치 이름이 접두사와 와일드카드로 끝나면", () => {
    it("그대로 허용한다.", () => {
      const roles = parseGithubActionsRolesSpec({ deploy: { ...ROLE, branches: ["thsltr-*"] } });

      assert.deepEqual(roles.deploy.branches, ["thsltr-*"]);
    });
  });

  describe("브랜치 이름에 슬래시가 있으면", () => {
    it("그대로 허용한다.", () => {
      const roles = parseGithubActionsRolesSpec({ deploy: { ...ROLE, branches: ["release/v1"] } });

      assert.deepEqual(roles.deploy.branches, ["release/v1"]);
    });
  });

  describe("관리형 정책과 ECS 배포 권한을 모두 지정하지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, managedPolicies: [] } }),
        /githubActionsRoles\.deploy: managedPolicies 또는 ecsDeploy 를 지정해야 합니다/,
      );
    });
  });

  describe("IAM 이름 접두어를 지정하면", () => {
    it("접두어를 읽는다.", () => {
      const roles = parseGithubActionsRolesSpec({ deploy: { ...ROLE, iamNamePrefix: "thanksletter-" } });

      assert.equal(roles.deploy.iamNamePrefix, "thanksletter-");
    });
  });

  describe("IAM 이름 접두어가 하이픈으로 끝나지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, iamNamePrefix: "thanksletter" } }),
        /githubActionsRoles\.deploy\.iamNamePrefix: thanksletter 는 하이픈으로 끝나는 IAM 이름 접두어가 아닙니다/,
      );
    });
  });

  describe("ECS 배포 권한에 저장소만 지정하면", () => {
    it("서비스는 빈 값으로 읽는다.", () => {
      const roles = parseGithubActionsRolesSpec({
        "server-dev": { ...WEB_DEPLOY, ecsDeploy: { repositories: ["api"] } },
      });

      assert.deepEqual(roles["server-dev"].ecsDeploy, { repositories: ["api"], services: {} });
    });
  });

  describe("ECS 배포 권한만 지정하면", () => {
    it("저장소와 서비스 환경을 읽는다.", () => {
      const roles = parseGithubActionsRolesSpec({ "web-dev": WEB_DEPLOY });

      assert.deepEqual(roles["web-dev"].ecsDeploy, { repositories: ["web"], services: { web: ["dev"] } });
    });

    it("관리형 정책은 빈 목록으로 읽는다.", () => {
      const roles = parseGithubActionsRolesSpec({ "web-dev": WEB_DEPLOY });

      assert.deepEqual(roles["web-dev"].managedPolicies, []);
    });
  });

  describe("ECS 배포 권한에 저장소가 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseGithubActionsRolesSpec({ "web-dev": { ...WEB_DEPLOY, ecsDeploy: { services: { web: ["dev"] } } } }),
        /githubActionsRoles\.web-dev\.ecsDeploy\.repositories: 값이 1개 이상인 목록/,
      );
    });
  });

  describe("ECS 배포 권한의 서비스 환경이 비어 있으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () =>
          parseGithubActionsRolesSpec({
            "web-dev": { ...WEB_DEPLOY, ecsDeploy: { repositories: ["web"], services: { web: [] } } },
          }),
        /githubActionsRoles\.web-dev\.ecsDeploy\.services\.web: 환경이 1개 이상인 목록/,
      );
    });
  });

  describe("ECS 배포 권한에 dev, prod가 아닌 환경을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () =>
          parseGithubActionsRolesSpec({
            "web-dev": { ...WEB_DEPLOY, ecsDeploy: { repositories: ["web"], services: { web: ["stage"] } } },
          }),
        /githubActionsRoles\.web-dev\.ecsDeploy\.services\.web\[0\]: 환경 이름은 dev, prod 중 하나/,
      );
    });
  });

  describe("관리형 정책에 이름 대신 ARN이나 경로를 지정하면", () => {
    for (const policy of ["arn:aws:iam::aws:policy/AdministratorAccess", "service-role/Example"]) {
      it(`${policy}는 오류가 발생한다.`, () => {
        assert.throws(
          () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, managedPolicies: [policy] } }),
          /githubActionsRoles\.deploy\.managedPolicies\[0\]: .* 올바른 관리형 정책 이름이 아닙니다/,
        );
      });
    }
  });

  describe("세션 시간이 1~12시간 범위를 벗어나면", () => {
    for (const maxSessionHours of [0, 13, 1.5]) {
      it(`${maxSessionHours}시간은 오류가 발생한다.`, () => {
        assert.throws(
          () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, maxSessionHours } }),
          /githubActionsRoles\.deploy\.maxSessionHours: 1~12/,
        );
      });
    }
  });

  describe("삭제 보호 값이 true, false가 아니면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, protect: "yes" } }),
        /githubActionsRoles\.deploy\.protect/,
      );
    });
  });

  describe("허용되지 않은 설정 키가 있으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, tags: ["main"] } }),
        /githubActionsRoles\.deploy\.tags: 허용되지 않은 설정 키/,
      );
    });
  });
});

describe("GitHub Actions 역할 참조 검증", () => {
  const references = {
    repositories: parseRepositoriesSpec({ web: { lifecycleRules: [{ tagStatus: "untagged", expireDays: 7 }] } }),
    services: parseServicesSpec({
      web: {
        repository: "web",
        loadBalancer: "public",
        subnetGroup: "app",
        healthCheckPath: "/healthz",
        cpu: 256,
        memory: 512,
        environments: { dev: { hosts: ["dev.thanksletter.com"], listenerPriority: 100 } },
      },
    }),
  };

  describe("참조하는 저장소와 서비스 환경이 모두 있으면", () => {
    it("오류가 발생하지 않는다.", () => {
      const roles = parseGithubActionsRolesSpec({ "web-dev": WEB_DEPLOY });

      assert.doesNotThrow(() => validateGithubActionsRolesSpec(roles, references));
    });
  });

  describe("컨테이너 저장소가 없으면", () => {
    it("오류가 발생한다.", () => {
      const roles = parseGithubActionsRolesSpec({
        "web-dev": { ...WEB_DEPLOY, ecsDeploy: { repositories: ["api"], services: { web: ["dev"] } } },
      });

      assert.throws(
        () => validateGithubActionsRolesSpec(roles, references),
        /githubActionsRoles\.web-dev\.ecsDeploy\.repositories: api 컨테이너 저장소가 없습니다/,
      );
    });
  });

  describe("서비스가 없으면", () => {
    it("오류가 발생한다.", () => {
      const roles = parseGithubActionsRolesSpec({
        "web-dev": { ...WEB_DEPLOY, ecsDeploy: { repositories: ["web"], services: { api: ["dev"] } } },
      });

      assert.throws(
        () => validateGithubActionsRolesSpec(roles, references),
        /githubActionsRoles\.web-dev\.ecsDeploy\.services\.api: api 서비스가 없습니다/,
      );
    });
  });

  describe("서비스에 없는 환경을 지정하면", () => {
    it("오류가 발생한다.", () => {
      const roles = parseGithubActionsRolesSpec({
        "web-dev": { ...WEB_DEPLOY, ecsDeploy: { repositories: ["web"], services: { web: ["prod"] } } },
      });

      assert.throws(
        () => validateGithubActionsRolesSpec(roles, references),
        /githubActionsRoles\.web-dev\.ecsDeploy\.services\.web: web 서비스에 prod 환경이 없습니다/,
      );
    });
  });
});

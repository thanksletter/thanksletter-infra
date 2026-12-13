import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseGithubActionsRolesSpec } from "./validate";

const ROLE = {
  repository: "thanksletter/thanksletter-infra",
  branches: ["main"],
  managedPolicies: ["AdministratorAccess"],
};

describe("GitHub Actions 역할 설정", () => {
  describe("모든 값을 지정하면", () => {
    it("역할 이름별로 지정한 설정을 읽는다.", () => {
      const roles = parseGithubActionsRolesSpec({ deploy: { ...ROLE, maxSessionHours: 2, protect: true } });

      assert.deepEqual(roles, { deploy: { ...ROLE, environments: [], maxSessionHours: 2, protect: true } });
    });
  });

  describe("세션 시간과 삭제 보호를 지정하지 않으면", () => {
    it("세션 1시간, 삭제 보호 비활성화를 사용한다.", () => {
      const roles = parseGithubActionsRolesSpec({ deploy: ROLE });

      assert.deepEqual(roles, { deploy: { ...ROLE, environments: [], maxSessionHours: 1, protect: false } });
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

  describe("저장소가 소유자/저장소 형식이 아니면", () => {
    for (const repository of ["thanksletter", "thanksletter/infra/extra", "thanksletter/*"]) {
      it(`${repository}는 오류가 발생한다.`, () => {
        assert.throws(
          () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, repository } }),
          /githubActionsRoles\.deploy\.repository: 소유자\/저장소 형식/,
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

  describe("브랜치 이름에 와일드카드나 공백이 있으면", () => {
    for (const branch of ["*", "release/*", "my branch"]) {
      it(`${branch}는 오류가 발생한다.`, () => {
        assert.throws(
          () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, branches: [branch] } }),
          /githubActionsRoles\.deploy\.branches\[0\]: .* 올바른 브랜치 이름이 아닙니다/,
        );
      });
    }
  });

  describe("브랜치 이름에 슬래시가 있으면", () => {
    it("그대로 허용한다.", () => {
      const roles = parseGithubActionsRolesSpec({ deploy: { ...ROLE, branches: ["release/v1"] } });

      assert.deepEqual(roles.deploy.branches, ["release/v1"]);
    });
  });

  describe("관리형 정책이 하나도 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseGithubActionsRolesSpec({ deploy: { ...ROLE, managedPolicies: [] } }),
        /githubActionsRoles\.deploy\.managedPolicies: 값이 1개 이상인 목록/,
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

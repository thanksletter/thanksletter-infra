import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DistributionsSpec } from "../distribution";
import { parseWebAclsSpec, validateWebAclsSpec, webAclFor } from "./validate";

const WEB_ACL = {
  distributions: ["web-dev", "web-prod"],
  managedRules: [{ name: "AWSManagedRulesCommonRuleSet" }],
  rateLimit: { limit: 1000 },
};

const DISTRIBUTION = {
  loadBalancer: "public",
  originDomain: "origin.thanksletter.com",
  cachedPaths: ["/images/*"],
  pathOrigins: [],
  priceClass: "PriceClass_200" as const,
  basicAuth: false,
  protect: false,
};

const DISTRIBUTIONS: DistributionsSpec = { "web-dev": DISTRIBUTION, "web-prod": DISTRIBUTION, admin: DISTRIBUTION };

function parseWith(fields: Record<string, unknown>) {
  return parseWebAclsSpec({ web: { ...WEB_ACL, ...fields } });
}

describe("WAF 설정 검증", () => {
  it("지정한 설정을 읽는다.", () => {
    assert.deepEqual(
      parseWebAclsSpec({
        web: {
          distributions: ["web-dev"],
          managedRules: [
            { name: "AWSManagedRulesAmazonIpReputationList", action: "block" },
            { name: "AWSManagedRulesKnownBadInputsRuleSet", action: "count" },
          ],
          rateLimit: { limit: 500, windowSeconds: 60, action: "block" },
          logRetentionDays: 14,
          protect: true,
        },
      }),
      {
        web: {
          distributions: ["web-dev"],
          managedRules: [
            { name: "AWSManagedRulesAmazonIpReputationList", action: "block" },
            { name: "AWSManagedRulesKnownBadInputsRuleSet", action: "count" },
          ],
          rateLimit: { limit: 500, windowSeconds: 60, action: "block" },
          logRetentionDays: 14,
          protect: true,
        },
      },
    );
  });

  it("동작과 기간을 지정하지 않으면 기록만 하는 count와 기본값을 사용한다.", () => {
    assert.deepEqual(parseWebAclsSpec({ web: WEB_ACL }).web, {
      distributions: ["web-dev", "web-prod"],
      managedRules: [{ name: "AWSManagedRulesCommonRuleSet", action: "count" }],
      rateLimit: { limit: 1000, windowSeconds: 300, action: "count" },
      logRetentionDays: 7,
      protect: false,
    });
  });

  it("Web ACL이 하나도 없으면 오류가 발생한다.", () => {
    assert.throws(() => parseWebAclsSpec({}), /webAcls:/);
  });

  it("배포를 하나도 지정하지 않으면 오류가 발생한다.", () => {
    assert.throws(() => parseWith({ distributions: [] }), /webAcls\.web\.distributions: 값이 1개 이상/);
  });

  it("같은 배포를 두 번 지정하면 오류가 발생한다.", () => {
    assert.throws(
      () => parseWith({ distributions: ["web-dev", "web-dev"] }),
      /webAcls\.web\.distributions: 같은 배포를 두 번 지정할 수 없습니다/,
    );
  });

  describe("관리형 규칙", () => {
    it("관리형 규칙이 하나도 없으면 오류가 발생한다.", () => {
      assert.throws(() => parseWith({ managedRules: [] }), /webAcls\.web\.managedRules: 값이 1개 이상/);
    });

    it("지원하지 않는 규칙 그룹이면 오류가 발생한다.", () => {
      assert.throws(
        () => parseWith({ managedRules: [{ name: "AWSManagedRulesLinuxRuleSet" }] }),
        /webAcls\.web\.managedRules\[0\]\.name/,
      );
    });

    it("동작이 count, block이 아니면 오류가 발생한다.", () => {
      assert.throws(
        () => parseWith({ managedRules: [{ name: "AWSManagedRulesCommonRuleSet", action: "allow" }] }),
        /webAcls\.web\.managedRules\[0\]\.action: count, block/,
      );
    });

    it("같은 규칙 그룹을 두 번 지정하면 오류가 발생한다.", () => {
      assert.throws(
        () =>
          parseWith({
            managedRules: [{ name: "AWSManagedRulesCommonRuleSet" }, { name: "AWSManagedRulesCommonRuleSet" }],
          }),
        /같은 관리형 규칙을 두 번 지정할 수 없습니다/,
      );
    });

    it("허용되지 않은 키가 있으면 오류가 발생한다.", () => {
      assert.throws(
        () => parseWith({ managedRules: [{ name: "AWSManagedRulesCommonRuleSet", priority: 1 }] }),
        /webAcls\.web\.managedRules\[0\]\.priority: 허용되지 않은 설정 키/,
      );
    });
  });

  describe("요청 제한", () => {
    it("요청 제한 설정이 없으면 오류가 발생한다.", () => {
      assert.throws(() => parseWith({ rateLimit: undefined }), /webAcls\.web\.rateLimit: 키: 값 형태/);
    });

    it("요청 수를 지정하지 않으면 오류가 발생한다.", () => {
      assert.throws(() => parseWith({ rateLimit: {} }), /webAcls\.web\.rateLimit\.limit: 값을 지정해야 합니다/);
    });

    it("요청 수가 10~2000000000 범위를 벗어나면 오류가 발생한다.", () => {
      for (const limit of [9, 2_000_000_001, 1.5, "100"]) {
        assert.throws(() => parseWith({ rateLimit: { limit } }), /webAcls\.web\.rateLimit\.limit: 10~2000000000/);
      }
    });

    it("측정 시간이 60, 120, 300, 600초가 아니면 오류가 발생한다.", () => {
      assert.throws(
        () => parseWith({ rateLimit: { limit: 1000, windowSeconds: 30 } }),
        /webAcls\.web\.rateLimit\.windowSeconds: 60, 120, 300, 600/,
      );
    });
  });

  it("로그 보관 기간이 CloudWatch에서 지원하는 값이 아니면 오류가 발생한다.", () => {
    assert.throws(() => parseWith({ logRetentionDays: 10 }), /webAcls\.web\.logRetentionDays/);
  });

  it("허용되지 않은 설정 키가 있으면 오류가 발생한다.", () => {
    assert.throws(() => parseWith({ scope: "REGIONAL" }), /webAcls\.web\.scope: 허용되지 않은 설정 키/);
  });
});

describe("WAF와 배포 검증", () => {
  it("Web ACL 하나를 여러 배포에 연결하면 검증을 통과한다.", () => {
    const specs = parseWebAclsSpec({ web: WEB_ACL, admin: { ...WEB_ACL, distributions: ["admin"] } });

    assert.doesNotThrow(() => validateWebAclsSpec(specs, DISTRIBUTIONS));
  });

  it("없는 배포를 지정하면 오류가 발생한다.", () => {
    const specs = parseWebAclsSpec({ web: { ...WEB_ACL, distributions: ["web-dev", "missing"] } });

    assert.throws(() => validateWebAclsSpec(specs, DISTRIBUTIONS), /webAcls\.web\.distributions: missing 배포가 없습니다/);
  });

  it("한 배포에 Web ACL을 두 개 연결하면 오류가 발생한다.", () => {
    const specs = parseWebAclsSpec({ web: WEB_ACL, extra: { ...WEB_ACL, distributions: ["web-prod"] } });

    assert.throws(
      () => validateWebAclsSpec(specs, DISTRIBUTIONS),
      /webAcls\.extra\.distributions: web-prod 배포에는 web Web ACL이 이미 연결되어 있습니다/,
    );
  });

  it("배포에 연결된 Web ACL 이름을 찾는다.", () => {
    const specs = parseWebAclsSpec({ web: WEB_ACL });

    assert.equal(webAclFor(specs, "web-dev"), "web");
    assert.equal(webAclFor(specs, "web-prod"), "web");
    assert.equal(webAclFor(specs, "admin"), null);
  });
});

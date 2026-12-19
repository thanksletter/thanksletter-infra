import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCertificateSpec } from "../certificate";
import { parseEnvironmentsSpec } from "../environment";
import { parseLoadBalancersSpec } from "../load-balancer";
import {
  distributionAliases,
  distributionDomain,
  distributionRedirects,
  type DistributionReferences,
  parseDistributionSecretsSpec,
  parseDistributionsSpec,
  validateDistributionSecretsSpec,
  validateDistributionsSpec,
} from "./validate";

const DISTRIBUTION = {
  loadBalancer: "public",
  originDomain: "origin.thanksletter.com",
  cachedPaths: ["/_next/static/*", "/images/*"],
  priceClass: "PriceClass_200",
};

const TOKEN = "a".repeat(32);

const BASIC_AUTH_SECRET = { originVerifyToken: TOKEN, basicAuthUsername: "dev-user", basicAuthPassword: "dev-password" };

const CERTIFICATE = parseCertificateSpec({
  zoneName: "thanksletter.com",
  domainName: "thanksletter.com",
  subjectAlternativeNames: ["*.thanksletter.com"],
});

const LOAD_BALANCERS = parseLoadBalancersSpec({
  public: { scheme: "internet-facing", subnetGroup: "public", ingress: "cloudfront" },
  internal: { scheme: "internal", subnetGroup: "app" },
});

function environmentsWith(dns: Record<string, unknown>) {
  return parseEnvironmentsSpec({
    dev: { dns: [{ zoneName: "thanksletter.com", loadBalancer: "public", records: ["dev.thanksletter.com"], ...dns }] },
  });
}

const REFERENCES: DistributionReferences = {
  certificate: CERTIFICATE,
  loadBalancers: LOAD_BALANCERS,
  environments: environmentsWith({ distribution: "web" }),
};

describe("CloudFront 배포 설정", () => {
  describe("필수 값만 지정하면", () => {
    it("삭제 보호를 비활성화한다.", () => {
      const distributions = parseDistributionsSpec({ web: DISTRIBUTION });

      assert.equal(distributions.web.protect, false);
    });

    it("Basic 인증을 사용하지 않는다.", () => {
      const distributions = parseDistributionsSpec({ web: DISTRIBUTION });

      assert.equal(distributions.web.basicAuth, false);
    });
  });

  describe("캐시 경로를 지정하지 않으면", () => {
    it("모든 경로를 캐시하지 않도록 빈 목록으로 읽는다.", () => {
      const withoutCachedPaths = {
        loadBalancer: DISTRIBUTION.loadBalancer,
        originDomain: DISTRIBUTION.originDomain,
        priceClass: DISTRIBUTION.priceClass,
      };

      const distributions = parseDistributionsSpec({ web: withoutCachedPaths });

      assert.deepEqual(distributions.web.cachedPaths, []);
    });
  });

  describe("캐시 경로가 /로 시작하지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDistributionsSpec({ web: { ...DISTRIBUTION, cachedPaths: ["images/*"] } }),
        /distributions\.web\.cachedPaths\[0\]: images\/\* 는 \/ 로 시작하는 경로여야 합니다/,
      );
    });
  });

  describe("캐시 경로가 중복되면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDistributionsSpec({ web: { ...DISTRIBUTION, cachedPaths: ["/images/*", "/images/*"] } }),
        /distributions\.web\.cachedPaths: 중복된 경로가 있습니다/,
      );
    });
  });

  describe("지원하지 않는 가격 등급을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDistributionsSpec({ web: { ...DISTRIBUTION, priceClass: "PriceClass_Korea" } }),
        /distributions\.web\.priceClass: PriceClass_100, PriceClass_200, PriceClass_All 중 하나/,
      );
    });
  });
});

describe("CloudFront 경로별 원본 설정", () => {
  describe("경로별 원본을 지정하지 않으면", () => {
    it("빈 목록으로 둔다.", () => {
      const distributions = parseDistributionsSpec({ web: DISTRIBUTION });

      assert.deepEqual(distributions.web.pathOrigins, []);
    });
  });

  describe("경로와 배포를 지정하면", () => {
    it("그대로 읽는다.", () => {
      const pathOrigins = [{ path: "/api/rolling-papers/*/realtime", distribution: "api" }];

      const distributions = parseDistributionsSpec({ web: { ...DISTRIBUTION, pathOrigins } });

      assert.deepEqual(distributions.web.pathOrigins, pathOrigins);
    });
  });

  describe("경로가 /로 시작하지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDistributionsSpec({ web: { ...DISTRIBUTION, pathOrigins: [{ path: "api/*", distribution: "api" }] } }),
        /distributions\.web\.pathOrigins\[0\]\.path: api\/\* 는 \/ 로 시작하는 경로여야 합니다/,
      );
    });
  });

  describe("경로가 중복되면", () => {
    it("오류가 발생한다.", () => {
      const pathOrigin = { path: "/api/*", distribution: "api" };

      assert.throws(
        () => parseDistributionsSpec({ web: { ...DISTRIBUTION, pathOrigins: [pathOrigin, pathOrigin] } }),
        /distributions\.web\.pathOrigins: 중복된 경로가 있습니다/,
      );
    });
  });
});

describe("CloudFront 배포 대표 도메인", () => {
  describe("환경 DNS가 배포를 가리키면", () => {
    it("첫 번째 레코드를 응답한다.", () => {
      assert.equal(distributionDomain(environmentsWith({ distribution: "web" }), "web"), "dev.thanksletter.com");
    });
  });

  describe("환경 DNS가 배포를 가리키지 않으면", () => {
    it("null을 응답한다.", () => {
      assert.equal(distributionDomain(environmentsWith({ distribution: "web" }), "api"), null);
    });
  });
});

describe("CloudFront 배포 별칭", () => {
  describe("환경 DNS가 배포를 가리키면", () => {
    it("그 레코드를 별칭으로 사용한다.", () => {
      assert.deepEqual(distributionAliases(REFERENCES.environments, "web"), ["dev.thanksletter.com"]);
    });
  });

  describe("환경 DNS가 로드 밸런서를 직접 가리키면", () => {
    it("별칭이 없다.", () => {
      assert.deepEqual(distributionAliases(environmentsWith({}), "web"), []);
    });
  });

  describe("리디렉션 도메인이 있으면", () => {
    it("리디렉션 도메인도 별칭으로 사용한다.", () => {
      const environments = environmentsWith({ distribution: "web", redirects: ["www.dev.thanksletter.com"] });

      assert.deepEqual(distributionAliases(environments, "web"), ["dev.thanksletter.com", "www.dev.thanksletter.com"]);
    });
  });
});

describe("CloudFront 배포 리디렉션", () => {
  describe("환경 DNS에 리디렉션 도메인이 있으면", () => {
    it("첫 번째 레코드로 리디렉션한다.", () => {
      const environments = environmentsWith({ distribution: "web", redirects: ["www.dev.thanksletter.com"] });

      assert.deepEqual(distributionRedirects(environments, "web"), { "www.dev.thanksletter.com": "dev.thanksletter.com" });
    });
  });

  describe("다른 배포를 가리키는 환경이면", () => {
    it("리디렉션이 없다.", () => {
      const environments = environmentsWith({ distribution: "web", redirects: ["www.dev.thanksletter.com"] });

      assert.deepEqual(distributionRedirects(environments, "other"), {});
    });
  });
});

describe("CloudFront 경로별 원본 참조 검증", () => {
  const environments = parseEnvironmentsSpec({
    dev: {
      dns: [
        { zoneName: "thanksletter.com", loadBalancer: "public", distribution: "web", records: ["dev.thanksletter.com"] },
        { zoneName: "thanksletter.com", loadBalancer: "public", distribution: "api", records: ["api-dev.thanksletter.com"] },
      ],
    },
  });
  const references: DistributionReferences = { ...REFERENCES, environments };
  const api = { ...DISTRIBUTION, originDomain: "origin-api.thanksletter.com" };

  function validateWith(pathOrigin: Record<string, unknown>) {
    const distributions = parseDistributionsSpec({ web: { ...DISTRIBUTION, pathOrigins: [pathOrigin] }, api });
    validateDistributionsSpec(distributions, references);
  }

  describe("다른 배포를 지정하면", () => {
    it("오류가 발생하지 않는다.", () => {
      assert.doesNotThrow(() => validateWith({ path: "/api/rolling-papers/*/realtime", distribution: "api" }));
    });
  });

  describe("자기 자신을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateWith({ path: "/api/*", distribution: "web" }),
        /distributions\.web\.pathOrigins\[0\]\.distribution: 자기 자신이 아닌 배포를 지정해야 합니다/,
      );
    });
  });

  describe("없는 배포를 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateWith({ path: "/api/*", distribution: "admin" }),
        /distributions\.web\.pathOrigins\[0\]\.distribution: admin 배포가 없습니다/,
      );
    });
  });

  describe("캐시 경로와 같은 경로를 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateWith({ path: "/images/*", distribution: "api" }),
        /distributions\.web\.pathOrigins\[0\]\.path: \/images\/\* 는 캐시 경로와 중복됩니다/,
      );
    });
  });
});

describe("CloudFront 배포 참조 검증", () => {
  describe("모든 참조가 올바르면", () => {
    it("오류가 발생하지 않는다.", () => {
      const distributions = parseDistributionsSpec({ web: DISTRIBUTION });

      assert.doesNotThrow(() => validateDistributionsSpec(distributions, REFERENCES));
    });
  });

  describe("원본 로드 밸런서가 없으면", () => {
    it("오류가 발생한다.", () => {
      const distributions = parseDistributionsSpec({ web: { ...DISTRIBUTION, loadBalancer: "edge" } });

      assert.throws(
        () => validateDistributionsSpec(distributions, REFERENCES),
        /distributions\.web\.loadBalancer: edge 로드 밸런서가 없습니다/,
      );
    });
  });

  describe("내부용 로드 밸런서를 원본으로 지정하면", () => {
    it("오류가 발생한다.", () => {
      const distributions = parseDistributionsSpec({ web: { ...DISTRIBUTION, loadBalancer: "internal" } });

      assert.throws(
        () => validateDistributionsSpec(distributions, REFERENCES),
        /distributions\.web\.loadBalancer: internet-facing 로드 밸런서만 원본으로 사용할 수 있습니다/,
      );
    });
  });

  describe("원본 도메인이 인증서에 포함되지 않으면", () => {
    it("오류가 발생한다.", () => {
      const distributions = parseDistributionsSpec({ web: { ...DISTRIBUTION, originDomain: "a.origin.thanksletter.com" } });

      assert.throws(
        () => validateDistributionsSpec(distributions, REFERENCES),
        /distributions\.web\.originDomain: a\.origin\.thanksletter\.com 는 인증서에 포함되지 않은 도메인입니다/,
      );
    });
  });

  describe("리디렉션 도메인이 와일드카드 인증서의 두 단계 하위 도메인이면", () => {
    it("오류가 발생한다.", () => {
      const distributions = parseDistributionsSpec({ web: DISTRIBUTION });
      const references = {
        ...REFERENCES,
        environments: environmentsWith({ distribution: "web", redirects: ["www.dev.thanksletter.com"] }),
      };

      assert.throws(
        () => validateDistributionsSpec(distributions, references),
        /distributions\.web: www\.dev\.thanksletter\.com 는 인증서에 포함되지 않은 도메인입니다/,
      );
    });
  });

  describe("두 단계 하위 리디렉션 도메인을 인증서 SAN에 추가하면", () => {
    it("오류가 발생하지 않는다.", () => {
      const distributions = parseDistributionsSpec({ web: DISTRIBUTION });
      const references = {
        ...REFERENCES,
        certificate: parseCertificateSpec({
          zoneName: "thanksletter.com",
          domainName: "thanksletter.com",
          subjectAlternativeNames: ["*.thanksletter.com", "www.dev.thanksletter.com"],
        }),
        environments: environmentsWith({ distribution: "web", redirects: ["www.dev.thanksletter.com"] }),
      };

      assert.doesNotThrow(() => validateDistributionsSpec(distributions, references));
    });
  });

  describe("원본 도메인을 서비스 도메인과 같게 지정하면", () => {
    it("오류가 발생한다.", () => {
      const distributions = parseDistributionsSpec({ web: { ...DISTRIBUTION, originDomain: "dev.thanksletter.com" } });

      assert.throws(
        () => validateDistributionsSpec(distributions, REFERENCES),
        /distributions\.web\.originDomain: 서비스 도메인과 다른 원본 전용 도메인을 지정해야 합니다/,
      );
    });
  });

  describe("배포를 가리키는 환경 DNS 레코드가 없으면", () => {
    it("오류가 발생한다.", () => {
      const distributions = parseDistributionsSpec({ web: DISTRIBUTION });

      assert.throws(
        () => validateDistributionsSpec(distributions, { ...REFERENCES, environments: environmentsWith({}) }),
        /distributions\.web: 이 배포를 가리키는 환경 DNS 레코드가 없습니다/,
      );
    });
  });

  describe("한 환경의 여러 DNS 설정이 각각 다른 배포를 가리키면", () => {
    it("배포마다 자기 레코드만 별칭으로 사용한다.", () => {
      const environments = parseEnvironmentsSpec({
        dev: {
          dns: [
            { zoneName: "thanksletter.com", loadBalancer: "public", distribution: "web", records: ["dev.thanksletter.com"] },
            { zoneName: "thanksletter.com", loadBalancer: "public", distribution: "api", records: ["api-dev.thanksletter.com"] },
          ],
        },
      });

      assert.deepEqual(distributionAliases(environments, "api"), ["api-dev.thanksletter.com"]);
    });
  });

  describe("환경 DNS가 없는 배포를 가리키면", () => {
    it("오류가 발생한다.", () => {
      const distributions = parseDistributionsSpec({ web: DISTRIBUTION });

      assert.throws(
        () =>
          validateDistributionsSpec(distributions, {
            ...REFERENCES,
            environments: environmentsWith({ distribution: "admin" }),
          }),
        /environments\.dev\.dns\[0\]\.distribution: admin 배포가 없습니다/,
      );
    });
  });

  describe("CloudFront 수신만 허용한 로드 밸런서를 원본으로 쓰는 배포가 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateDistributionsSpec({}, { ...REFERENCES, environments: environmentsWith({}) }),
        /distributions: ingress가 cloudfront인 public 로드 밸런서를 원본으로 사용하는 배포가 없습니다/,
      );
    });
  });
});

describe("CloudFront 배포 비밀 설정", () => {
  describe("원본 확인 토큰을 지정하면", () => {
    it("그대로 읽는다.", () => {
      const secrets = parseDistributionSecretsSpec({ web: { originVerifyToken: TOKEN } });

      assert.deepEqual(secrets.web, { originVerifyToken: TOKEN, basicAuthUsername: null, basicAuthPassword: null });
    });
  });

  describe("Basic 인증 아이디와 비밀번호를 지정하면", () => {
    it("그대로 읽는다.", () => {
      const secrets = parseDistributionSecretsSpec({ web: { ...BASIC_AUTH_SECRET } });

      assert.deepEqual(secrets.web, BASIC_AUTH_SECRET);
    });
  });

  describe("Basic 인증 아이디만 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDistributionSecretsSpec({ web: { originVerifyToken: TOKEN, basicAuthUsername: "dev-user" } }),
        /distributionSecrets\.web: Basic 인증 아이디와 비밀번호를 함께 지정해야 합니다/,
      );
    });
  });

  describe("Basic 인증 비밀번호가 8자보다 짧으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDistributionSecretsSpec({ web: { ...BASIC_AUTH_SECRET, basicAuthPassword: "short" } }),
        /distributionSecrets\.web\.basicAuthPassword: 공백을 제외한 ASCII 문자 8~128자여야 합니다/,
      );
    });
  });

  describe("Basic 인증 아이디에 콜론이 있으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDistributionSecretsSpec({ web: { ...BASIC_AUTH_SECRET, basicAuthUsername: "dev:user" } }),
        /distributionSecrets\.web\.basicAuthUsername: 영문, 숫자, 점, 밑줄, 하이픈 3~64자여야 합니다/,
      );
    });
  });

  describe("원본 확인 토큰이 32자보다 짧으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDistributionSecretsSpec({ web: { originVerifyToken: "short" } }),
        /distributionSecrets\.web\.originVerifyToken: 영문과 숫자 32~128자여야 합니다/,
      );
    });
  });

  describe("배포의 비밀 설정이 없으면", () => {
    it("오류가 발생한다.", () => {
      const distributions = parseDistributionsSpec({ web: DISTRIBUTION });
      const secrets = parseDistributionSecretsSpec({ admin: { originVerifyToken: TOKEN } });

      assert.throws(
        () => validateDistributionSecretsSpec(secrets, distributions),
        /distributionSecrets\.web: web 배포의 비밀 설정을 지정해야 합니다/,
      );
    });
  });

  describe("Basic 인증을 사용하는 배포에 아이디와 비밀번호가 없으면", () => {
    it("오류가 발생한다.", () => {
      const distributions = parseDistributionsSpec({ web: { ...DISTRIBUTION, basicAuth: true } });
      const secrets = parseDistributionSecretsSpec({ web: { originVerifyToken: TOKEN } });

      assert.throws(
        () => validateDistributionSecretsSpec(secrets, distributions),
        /distributionSecrets\.web: web 배포의 Basic 인증 아이디와 비밀번호를 지정해야 합니다/,
      );
    });
  });

  describe("Basic 인증을 사용하지 않는 배포에 아이디와 비밀번호가 있으면", () => {
    it("오류가 발생한다.", () => {
      const distributions = parseDistributionsSpec({ web: DISTRIBUTION });
      const secrets = parseDistributionSecretsSpec({ web: { ...BASIC_AUTH_SECRET } });

      assert.throws(
        () => validateDistributionSecretsSpec(secrets, distributions),
        /distributionSecrets\.web: web 배포는 Basic 인증을 사용하지 않습니다/,
      );
    });
  });
});

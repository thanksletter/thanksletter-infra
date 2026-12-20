import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type MockInputs, recordPulumiMocks } from "../pulumi-mocks";
import { basicAuthorization, Distribution, type DistributionArgs, viewerRequestFunctionCode } from "./distribution";

const GET_ZONE_TOKEN = "aws:route53/getZone:getZone";
const RECORD_TYPE = "aws:route53/record:Record";
const DISTRIBUTION_TYPE = "aws:cloudfront/distribution:Distribution";
const FUNCTION_TYPE = "aws:cloudfront/function:Function";
const ZONE_ID = "Z000000000";
const CACHING_OPTIMIZED = "658327ea-f89d-4fab-a63d-7e88639e58f6";
const CACHING_DISABLED = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad";
const ALL_VIEWER = "216adef6-5c7f-47e4-b989-5492eafa07d3";
const SECURITY_HEADERS = "67f7725c-6f97-4210-82d7-5512b31e9d03";
const ALL_VIEWER_EXCEPT_HOST = "b689b0a8-53d0-40ab-baf2-68738e2966ac";
const CURSOR_PATH = "/api/rolling-papers/*/cursors";
const API_DOMAIN = "api-dev.thanksletter.com";

const ARGS: DistributionArgs = {
  zoneName: "thanksletter.com",
  originDomain: "origin.thanksletter.com",
  aliases: ["dev.thanksletter.com"],
  redirects: {},
  basicAuth: false,
  basicAuthCredentials: null,
  cachedPaths: ["/_next/static/*", "/images/*"],
  pathOrigins: [],
  priceClass: "PriceClass_200",
  certificateArn: "arn:aws:acm:us-east-1:000000000000:certificate/edge",
  loadBalancerDnsName: "lb.ap-northeast-2.elb.amazonaws.com",
  loadBalancerZoneId: "ZWKZPGTI48KDX",
  originVerifyToken: "b".repeat(32),
  webAclArn: null,
  protect: false,
};

const CREDENTIALS = { username: "dev-user", password: "dev-password" };

const WEB_ACL_ARN = "arn:aws:wafv2:us-east-1:000000000000:global/webacl/thanksletter-waf-web/0";

interface Created {
  record: MockInputs;
  distribution: MockInputs;
  functions: MockInputs[];
}

interface Behavior {
  pathPattern?: string;
  targetOriginId: string;
  compress: boolean;
  functionAssociations?: unknown[];
  allowedMethods: string[];
  cachePolicyId: string;
  originRequestPolicyId: string;
  responseHeadersPolicyId: string;
  viewerProtocolPolicy: string;
}

interface Origin {
  originId: string;
  domainName: string;
  customHeaders?: unknown[];
  customOriginConfig: { originProtocolPolicy: string };
}

async function createDistribution(name: string, args: DistributionArgs = ARGS): Promise<Created> {
  const recorder = await recordPulumiMocks({
    state: (type, _, inputs) => (type === RECORD_TYPE ? { fqdn: inputs.name } : {}),
    calls: { [GET_ZONE_TOKEN]: (inputs) => ({ zoneId: ZONE_ID, name: inputs.name, privateZone: false }) },
  });
  new Distribution(name, args);
  await recorder.settle();
  return {
    record: recorder.inputsOf(RECORD_TYPE)[0],
    distribution: recorder.inputsOf(DISTRIBUTION_TYPE)[0],
    functions: recorder.inputsOf(FUNCTION_TYPE),
  };
}

function originOf(created: Created): Origin {
  return (created.distribution.origins as Origin[])[0];
}

function defaultBehaviorOf(created: Created): Behavior {
  return created.distribution.defaultCacheBehavior as Behavior;
}

function cachedBehaviorsOf(created: Created): Behavior[] {
  return created.distribution.orderedCacheBehaviors as Behavior[];
}

describe("CloudFront 배포", () => {
  describe("원본 레코드", () => {
    it("원본 도메인이 로드 밸런서를 가리키게 한다.", async () => {
      const created = await createDistribution("origin-record");

      assert.deepEqual(created.record.aliases, [
        { name: ARGS.loadBalancerDnsName, zoneId: ARGS.loadBalancerZoneId, evaluateTargetHealth: true },
      ]);
    });
  });

  describe("원본", () => {
    it("원본 도메인으로 HTTPS로만 접속한다.", async () => {
      const created = await createDistribution("origin-https");

      assert.equal(originOf(created).customOriginConfig.originProtocolPolicy, "https-only");
    });

    it("원본 요청에 확인 헤더를 붙인다.", async () => {
      const created = await createDistribution("origin-header");

      assert.deepEqual(originOf(created).customHeaders, [{ name: "X-Origin-Verify", value: ARGS.originVerifyToken }]);
    });
  });

  describe("기본 동작", () => {
    it("캐시하지 않는다.", async () => {
      const created = await createDistribution("default-cache");

      assert.equal(defaultBehaviorOf(created).cachePolicyId, CACHING_DISABLED);
    });

    it("Host 헤더를 포함한 요청을 그대로 원본에 전달한다.", async () => {
      const created = await createDistribution("default-origin-request");

      assert.equal(defaultBehaviorOf(created).originRequestPolicyId, ALL_VIEWER);
    });

    it("HTTP 요청을 HTTPS로 리디렉션한다.", async () => {
      const created = await createDistribution("default-https");

      assert.equal(defaultBehaviorOf(created).viewerProtocolPolicy, "redirect-to-https");
    });
  });

  describe("보안 헤더", () => {
    it("모든 응답에 보안 헤더 정책을 적용한다.", async () => {
      const created = await createDistribution("security-headers");

      assert.deepEqual(
        [defaultBehaviorOf(created), ...cachedBehaviorsOf(created)].map((behavior) => behavior.responseHeadersPolicyId),
        [SECURITY_HEADERS, SECURITY_HEADERS, SECURITY_HEADERS],
      );
    });
  });

  describe("캐시 경로", () => {
    it("지정한 경로마다 캐시 동작을 생성한다.", async () => {
      const created = await createDistribution("cached-paths");

      assert.deepEqual(
        cachedBehaviorsOf(created).map((behavior) => behavior.pathPattern),
        ["/_next/static/*", "/images/*"],
      );
    });

    it("캐시 최적화 정책을 사용한다.", async () => {
      const created = await createDistribution("cached-policy");

      assert.equal(cachedBehaviorsOf(created)[0].cachePolicyId, CACHING_OPTIMIZED);
    });

    it("조회 요청만 허용한다.", async () => {
      const created = await createDistribution("cached-methods");

      assert.deepEqual(cachedBehaviorsOf(created)[0].allowedMethods, ["GET", "HEAD"]);
    });
  });

  describe("경로별 원본", () => {
    const pathOriginArgs: DistributionArgs = { ...ARGS, pathOrigins: [{ path: CURSOR_PATH, domain: API_DOMAIN }] };

    it("지정한 도메인을 원본으로 추가하고 확인 헤더는 붙이지 않는다.", async () => {
      const created = await createDistribution("path-origin", pathOriginArgs);

      const pathOrigin = (created.distribution.origins as Origin[])[1];
      assert.equal(pathOrigin.domainName, API_DOMAIN);
      assert.equal(pathOrigin.customHeaders, undefined);
    });

    it("캐시 경로보다 먼저 경로 동작을 생성해 지정한 원본으로 보낸다.", async () => {
      const created = await createDistribution("path-origin-behavior", pathOriginArgs);

      const behaviors = cachedBehaviorsOf(created);
      assert.deepEqual(
        behaviors.map((behavior) => behavior.pathPattern),
        [CURSOR_PATH, "/_next/static/*", "/images/*"],
      );
      assert.equal(behaviors[0].targetOriginId, (created.distribution.origins as Origin[])[1].originId);
    });

    it("캐시하지 않고 Host 헤더를 제외한 요청을 압축 없이 전달한다.", async () => {
      const created = await createDistribution("path-origin-policy", pathOriginArgs);

      const behavior = cachedBehaviorsOf(created)[0];
      assert.equal(behavior.cachePolicyId, CACHING_DISABLED);
      assert.equal(behavior.originRequestPolicyId, ALL_VIEWER_EXCEPT_HOST);
      assert.equal(behavior.compress, false);
    });

    it("같은 도메인으로 가는 경로가 여러 개면 원본은 하나만 추가한다.", async () => {
      const created = await createDistribution("path-origin-shared", {
        ...ARGS,
        pathOrigins: [
          { path: CURSOR_PATH, domain: API_DOMAIN },
          { path: "/api/notes/*/cursors", domain: API_DOMAIN },
        ],
      });

      assert.equal((created.distribution.origins as Origin[]).length, 2);
    });

    it("Basic 인증을 사용해도 경로 동작에는 함수를 연결하지 않는다.", async () => {
      const created = await createDistribution("path-origin-basic-auth", {
        ...pathOriginArgs,
        basicAuth: true,
        basicAuthCredentials: CREDENTIALS,
      });

      const [pathBehavior, ...cachedBehaviors] = cachedBehaviorsOf(created);
      assert.deepEqual(pathBehavior.functionAssociations ?? [], []);
      assert.ok(cachedBehaviors.every((behavior) => behavior.functionAssociations?.length === 1));
    });
  });

  describe("도메인과 인증서", () => {
    it("환경 도메인을 별칭으로 사용한다.", async () => {
      const created = await createDistribution("aliases");

      assert.deepEqual(created.distribution.aliases, ["dev.thanksletter.com"]);
    });

    it("지정한 인증서로 TLS 1.2 이상만 허용한다.", async () => {
      const created = await createDistribution("certificate");

      assert.deepEqual(created.distribution.viewerCertificate, {
        acmCertificateArn: ARGS.certificateArn,
        sslSupportMethod: "sni-only",
        minimumProtocolVersion: "TLSv1.2_2021",
      });
    });

    it("지정한 가격 등급을 사용한다.", async () => {
      const created = await createDistribution("price-class");

      assert.equal(created.distribution.priceClass, "PriceClass_200");
    });
  });

  describe("WAF", () => {
    it("Web ACL을 지정하면 배포에 연결한다.", async () => {
      const created = await createDistribution("web-acl-on", { ...ARGS, webAclArn: WEB_ACL_ARN });

      assert.equal(created.distribution.webAclId, WEB_ACL_ARN);
    });

    it("Web ACL을 지정하지 않으면 연결하지 않는다.", async () => {
      const created = await createDistribution("web-acl-off");

      assert.equal(created.distribution.webAclId, undefined);
    });
  });

  describe("리디렉션 도메인이 없으면", () => {
    it("CloudFront 함수를 생성하지 않는다.", async () => {
      const created = await createDistribution("no-redirect");

      assert.equal(created.functions.length, 0);
    });

    it("캐시 동작에 함수를 연결하지 않는다.", async () => {
      const created = await createDistribution("no-redirect-association");

      assert.deepEqual(defaultBehaviorOf(created).functionAssociations ?? [], []);
    });
  });

  describe("리디렉션 도메인이 있으면", () => {
    const redirectArgs: DistributionArgs = {
      ...ARGS,
      aliases: ["thanksletter.com", "www.thanksletter.com"],
      redirects: { "www.thanksletter.com": "thanksletter.com" },
    };

    it("CloudFront 함수를 하나 생성한다.", async () => {
      const created = await createDistribution("redirect-function", redirectArgs);

      assert.equal(created.functions.length, 1);
    });

    it("함수를 게시한다.", async () => {
      const created = await createDistribution("redirect-publish", redirectArgs);

      assert.equal(created.functions[0].publish, true);
    });

    it("기본 동작의 요청 단계에 함수를 연결한다.", async () => {
      const created = await createDistribution("redirect-default", redirectArgs);

      assert.deepEqual(
        (defaultBehaviorOf(created).functionAssociations as { eventType: string }[]).map((item) => item.eventType),
        ["viewer-request"],
      );
    });

    it("캐시 경로에도 함수를 연결한다.", async () => {
      const created = await createDistribution("redirect-cached", redirectArgs);

      assert.ok(cachedBehaviorsOf(created).every((behavior) => behavior.functionAssociations?.length === 1));
    });
  });

  describe("Basic 인증을 사용하면", () => {
    const basicAuthArgs: DistributionArgs = {
      ...ARGS,
      basicAuth: true,
      basicAuthCredentials: CREDENTIALS,
    };

    it("CloudFront 함수를 하나 생성한다.", async () => {
      const created = await createDistribution("basic-auth-function", basicAuthArgs);

      assert.equal(created.functions.length, 1);
    });

    it("함수에 인증 값을 넣는다.", async () => {
      const created = await createDistribution("basic-auth-code", basicAuthArgs);

      assert.ok(JSON.stringify(created.functions[0].code).includes(basicAuthorization(CREDENTIALS)));
    });

    it("캐시 경로에도 함수를 연결한다.", async () => {
      const created = await createDistribution("basic-auth-cached", basicAuthArgs);

      assert.ok(cachedBehaviorsOf(created).every((behavior) => behavior.functionAssociations?.length === 1));
    });
  });

  describe("Basic 인증을 사용하는데 인증 값이 없으면", () => {
    it("오류가 발생한다.", async () => {
      await recordPulumiMocks({});

      assert.throws(
        () => new Distribution("basic-auth-missing", { ...ARGS, basicAuth: true }),
        /basic-auth-missing 배포의 Basic 인증 아이디와 비밀번호가 없습니다/,
      );
    });
  });
});

interface ViewerResponse {
  statusCode?: number;
  headers?: { location?: { value: string }; "www-authenticate"?: { value: string } };
  uri?: string;
}

interface ViewerRequest {
  host: string;
  uri: string;
  querystring?: Record<string, unknown>;
  authorization?: string;
}

const REDIRECTS = { "www.thanksletter.com": "thanksletter.com" };
const AUTHORIZATION = basicAuthorization(CREDENTIALS);

function runFunction(authorization: string | null, request: ViewerRequest): ViewerResponse {
  const handler = new Function(`${viewerRequestFunctionCode(REDIRECTS, authorization)}\nreturn handler;`)();
  const headers: Record<string, { value: string }> = { host: { value: request.host } };
  if (request.authorization !== undefined) {
    headers.authorization = { value: request.authorization };
  }
  return handler({ request: { uri: request.uri, querystring: request.querystring ?? {}, headers } });
}

function runRedirect(host: string, uri: string, querystring: Record<string, unknown> = {}): ViewerResponse {
  return runFunction(null, { host, uri, querystring });
}

describe("리디렉션 함수", () => {
  describe("리디렉션 도메인으로 요청하면", () => {
    it("301로 응답한다.", () => {
      assert.equal(runRedirect("www.thanksletter.com", "/").statusCode, 301);
    });

    it("경로를 유지해 대상 도메인으로 보낸다.", () => {
      assert.equal(runRedirect("www.thanksletter.com", "/letter").headers?.location?.value, "https://thanksletter.com/letter");
    });

    it("쿼리 문자열을 유지한다.", () => {
      const response = runRedirect("www.thanksletter.com", "/login", {
        next: { value: "home" },
        tag: { value: "a", multiValue: [{ value: "a" }, { value: "b" }] },
      });

      assert.equal(response.headers?.location?.value, "https://thanksletter.com/login?next=home&tag=a&tag=b");
    });

    it("대소문자가 달라도 리디렉션한다.", () => {
      assert.equal(runRedirect("WWW.thanksletter.com", "/").statusCode, 301);
    });
  });

  describe("다른 도메인으로 요청하면", () => {
    it("요청을 그대로 전달한다.", () => {
      assert.equal(runRedirect("thanksletter.com", "/letter").uri, "/letter");
    });
  });
});

describe("Basic 인증 함수", () => {
  describe("인증 헤더 없이 요청하면", () => {
    it("401로 응답한다.", () => {
      assert.equal(runFunction(AUTHORIZATION, { host: "dev.thanksletter.com", uri: "/" }).statusCode, 401);
    });

    it("브라우저에 Basic 인증을 요청한다.", () => {
      const response = runFunction(AUTHORIZATION, { host: "dev.thanksletter.com", uri: "/" });

      assert.match(response.headers?.["www-authenticate"]?.value ?? "", /^Basic realm=/);
    });
  });

  describe("인증 값이 다르면", () => {
    it("401로 응답한다.", () => {
      const wrong = basicAuthorization({ ...CREDENTIALS, password: "wrong-password" });
      const response = runFunction(AUTHORIZATION, { host: "dev.thanksletter.com", uri: "/", authorization: wrong });

      assert.equal(response.statusCode, 401);
    });
  });

  describe("인증 값이 맞으면", () => {
    it("요청을 그대로 전달한다.", () => {
      const request = { host: "dev.thanksletter.com", uri: "/letter", authorization: AUTHORIZATION };

      assert.equal(runFunction(AUTHORIZATION, request).uri, "/letter");
    });
  });

  describe("리디렉션 도메인으로 인증 값 없이 요청하면", () => {
    it("인증을 요청하지 않고 301로 리디렉션한다.", () => {
      const response = runFunction(AUTHORIZATION, { host: "www.thanksletter.com", uri: "/letter" });

      assert.equal(response.statusCode, 301);
      assert.equal(response.headers?.location?.value, "https://thanksletter.com/letter");
    });
  });
});

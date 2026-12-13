import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type MockInputs, recordPulumiMocks } from "../pulumi-mocks";
import { Distribution, type DistributionArgs } from "./distribution";

const GET_ZONE_TOKEN = "aws:route53/getZone:getZone";
const RECORD_TYPE = "aws:route53/record:Record";
const DISTRIBUTION_TYPE = "aws:cloudfront/distribution:Distribution";
const ZONE_ID = "Z000000000";
const CACHING_OPTIMIZED = "658327ea-f89d-4fab-a63d-7e88639e58f6";
const CACHING_DISABLED = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad";
const ALL_VIEWER = "216adef6-5c7f-47e4-b989-5492eafa07d3";

const ARGS: DistributionArgs = {
  zoneName: "thanksletter.com",
  originDomain: "origin.thanksletter.com",
  aliases: ["dev.thanksletter.com"],
  cachedPaths: ["/_next/static/*", "/images/*"],
  priceClass: "PriceClass_200",
  certificateArn: "arn:aws:acm:us-east-1:000000000000:certificate/edge",
  loadBalancerDnsName: "lb.ap-northeast-2.elb.amazonaws.com",
  loadBalancerZoneId: "ZWKZPGTI48KDX",
  originVerifyToken: "b".repeat(32),
  webAclArn: null,
  protect: false,
};

const WEB_ACL_ARN = "arn:aws:wafv2:us-east-1:000000000000:global/webacl/thanksletter-waf-web/0";

interface Created {
  record: MockInputs;
  distribution: MockInputs;
}

interface Behavior {
  pathPattern?: string;
  allowedMethods: string[];
  cachePolicyId: string;
  originRequestPolicyId: string;
  viewerProtocolPolicy: string;
}

interface Origin {
  customHeaders: unknown[];
  customOriginConfig: { originProtocolPolicy: string };
}

async function createDistribution(name: string, args: DistributionArgs = ARGS): Promise<Created> {
  const recorder = await recordPulumiMocks({
    state: (type, _, inputs) => (type === RECORD_TYPE ? { fqdn: inputs.name } : {}),
    calls: { [GET_ZONE_TOKEN]: (inputs) => ({ zoneId: ZONE_ID, name: inputs.name, privateZone: false }) },
  });
  new Distribution(name, args);
  await recorder.settle();
  return { record: recorder.inputsOf(RECORD_TYPE)[0], distribution: recorder.inputsOf(DISTRIBUTION_TYPE)[0] };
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
});

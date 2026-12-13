import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NetworkSpec } from "../network";
import type { LoadBalancerScheme, LoadBalancerSpec } from "./spec";
import { parseLoadBalancersSpec, validateLoadBalancersSpec } from "./validate";

const NETWORK: NetworkSpec = {
  vpcCidr: "10.0.0.0/16",
  natGateways: "single",
  natGatewayAz: "ap-northeast-2a",
  protect: false,
  subnetGroups: [
    {
      name: "public",
      egress: "internet",
      mapPublicIpOnLaunch: false,
      subnets: [
        { az: "ap-northeast-2a", cidr: "10.0.1.0/24", name: null },
        { az: "ap-northeast-2c", cidr: "10.0.3.0/24", name: null },
      ],
    },
    {
      name: "app",
      egress: "nat",
      mapPublicIpOnLaunch: false,
      subnets: [
        { az: "ap-northeast-2a", cidr: "10.0.11.0/24", name: null },
        { az: "ap-northeast-2c", cidr: "10.0.12.0/24", name: null },
      ],
    },
    {
      name: "edge",
      egress: "internet",
      mapPublicIpOnLaunch: false,
      subnets: [{ az: "ap-northeast-2a", cidr: "10.0.5.0/24", name: null }],
    },
  ],
};

describe("로드 밸런서 설정 검증", () => {
  it("이름마다 설정을 읽는다.", () => {
    const specs = parseLoadBalancersSpec({
      public: { scheme: "internet-facing", subnetGroup: "public", idleTimeout: 120, protect: true },
      "internal-api": { scheme: "internal", subnetGroup: "app" },
    });

    assert.deepEqual(specs, {
      public: { scheme: "internet-facing", ingress: "internet", subnetGroup: "public", idleTimeout: 120, protect: true },
      "internal-api": { scheme: "internal", ingress: "internet", subnetGroup: "app", idleTimeout: 60, protect: false },
    });
  });

  it("로드 밸런서가 하나도 없으면 오류가 발생한다.", () => {
    assert.throws(() => parseLoadBalancersSpec({}), /loadBalancers:/);
  });

  it("이름에 대문자나 밑줄이 있으면 오류가 발생한다.", () => {
    assert.throws(
      () => parseLoadBalancersSpec({ Public_1: { scheme: "internal", subnetGroup: "app" } }),
      /loadBalancers\.Public_1/,
    );
  });

  it("scheme 이 정해진 값이 아니면 오류가 발생한다.", () => {
    assert.throws(
      () => parseLoadBalancersSpec({ public: { scheme: "public", subnetGroup: "public" } }),
      /loadBalancers\.public\.scheme/,
    );
  });

  it("서브넷 그룹이 없으면 오류가 발생한다.", () => {
    assert.throws(
      () => parseLoadBalancersSpec({ public: { scheme: "internet-facing" } }),
      /loadBalancers\.public\.subnetGroup/,
    );
  });

  it("유휴 시간이 범위를 벗어나면 오류가 발생한다.", () => {
    for (const idleTimeout of [0, 4001, 1.5, "60"]) {
      assert.throws(
        () =>
          parseLoadBalancersSpec({
            public: { scheme: "internet-facing", subnetGroup: "public", idleTimeout },
          }),
        /loadBalancers\.public\.idleTimeout/,
      );
    }
  });

  it("삭제 보호 값이 true, false 가 아니면 오류가 발생한다.", () => {
    assert.throws(
      () =>
        parseLoadBalancersSpec({
          public: { scheme: "internet-facing", subnetGroup: "public", protect: "yes" },
        }),
      /loadBalancers\.public\.protect/,
    );
  });

  it("허용되지 않은 설정 키가 있으면 오류가 발생한다.", () => {
    assert.throws(
      () =>
        parseLoadBalancersSpec({
          public: { scheme: "internet-facing", subnetGroup: "public", subnets: [] },
        }),
      /loadBalancers\.public\.subnets/,
    );
  });
});

describe("로드 밸런서 수신 설정", () => {
  describe("수신 설정을 지정하지 않으면", () => {
    it("인터넷 전체에서 수신한다.", () => {
      const specs = parseLoadBalancersSpec({ public: { scheme: "internet-facing", subnetGroup: "public" } });

      assert.equal(specs.public.ingress, "internet");
    });
  });

  describe("지원하지 않는 수신 설정을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseLoadBalancersSpec({ public: { scheme: "internet-facing", subnetGroup: "public", ingress: "vpn" } }),
        /loadBalancers\.public\.ingress: internet, cloudfront 중 하나/,
      );
    });
  });

  describe("내부용 로드 밸런서에 CloudFront 수신을 지정하면", () => {
    it("오류가 발생한다.", () => {
      const specs = parseLoadBalancersSpec({ api: { scheme: "internal", subnetGroup: "app", ingress: "cloudfront" } });

      assert.throws(
        () => validateLoadBalancersSpec(specs, NETWORK),
        /loadBalancers\.api\.ingress: cloudfront 는 internet-facing 로드 밸런서에만 지정할 수 있습니다/,
      );
    });
  });
});

describe("로드 밸런서와 네트워크 검증", () => {
  const spec = (scheme: LoadBalancerScheme, subnetGroup: string): LoadBalancerSpec => ({
    scheme,
    ingress: "internet",
    subnetGroup,
    idleTimeout: 60,
    protect: false,
  });

  it("외부용은 인터넷으로 송신하는 두 AZ 서브넷 그룹에 배치하면 검증을 통과한다.", () => {
    assert.doesNotThrow(() =>
      validateLoadBalancersSpec({ public: spec("internet-facing", "public") }, NETWORK),
    );
  });

  it("내부용은 NAT로 송신하는 서브넷 그룹에도 배치할 수 있다.", () => {
    assert.doesNotThrow(() => validateLoadBalancersSpec({ api: spec("internal", "app") }, NETWORK));
  });

  it("없는 서브넷 그룹이면 오류가 발생한다.", () => {
    assert.throws(
      () => validateLoadBalancersSpec({ public: spec("internet-facing", "missing") }, NETWORK),
      /missing 서브넷 그룹이 없습니다/,
    );
  });

  it("외부용을 NAT로 송신하는 서브넷 그룹에 배치하면 오류가 발생한다.", () => {
    assert.throws(
      () => validateLoadBalancersSpec({ public: spec("internet-facing", "app") }, NETWORK),
      /loadBalancers\.public\.subnetGroup: internet-facing/,
    );
  });

  it("AZ 가 하나뿐인 서브넷 그룹이면 오류가 발생한다.", () => {
    assert.throws(
      () => validateLoadBalancersSpec({ edge: spec("internet-facing", "edge") }, NETWORK),
      /AZ/,
    );
  });
});

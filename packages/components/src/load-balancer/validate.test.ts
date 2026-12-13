import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NetworkSpec } from "../network";
import type { BucketsSpec } from "../storage";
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

const BUCKET = {
  versioning: false,
  noncurrentVersions: { expireDays: 30, keep: 10 },
  expireDays: 30,
  protect: false,
  retainOnDelete: false,
};

const BUCKETS: BucketsSpec = {
  "alb-logs": { ...BUCKET, logDelivery: "elb" },
  uploads: { ...BUCKET, logDelivery: null },
};

describe("로드 밸런서 설정 검증", () => {
  it("이름마다 설정을 읽는다.", () => {
    const specs = parseLoadBalancersSpec({
      public: {
        scheme: "internet-facing",
        subnetGroup: "public",
        idleTimeout: 120,
        accessLogs: { bucket: "alb-logs", prefix: "public" },
        protect: true,
      },
      "internal-api": { scheme: "internal", subnetGroup: "app" },
    });

    assert.deepEqual(specs, {
      public: {
        scheme: "internet-facing",
        subnetGroup: "public",
        idleTimeout: 120,
        accessLogs: { bucket: "alb-logs", prefix: "public" },
        protect: true,
      },
      "internal-api": { scheme: "internal", subnetGroup: "app", idleTimeout: 60, accessLogs: null, protect: false },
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

  describe("access logs", () => {
    const parse = (accessLogs: unknown) =>
      parseLoadBalancersSpec({ public: { scheme: "internet-facing", subnetGroup: "public", accessLogs } });

    it("버킷이나 경로를 지정하지 않으면 오류가 발생한다.", () => {
      assert.throws(() => parse({ prefix: "public" }), /loadBalancers\.public\.accessLogs\.bucket/);
      assert.throws(() => parse({ bucket: "alb-logs" }), /loadBalancers\.public\.accessLogs\.prefix/);
      assert.throws(
        () => parse({ bucket: "alb-logs", prefix: "" }),
        /loadBalancers\.public\.accessLogs\.prefix: 값을 지정해야 합니다/,
      );
    });

    it("경로에 영문 소문자, 숫자, 하이픈 외의 문자가 있으면 오류가 발생한다.", () => {
      for (const prefix of ["Public", "public/", "/public", "pub_lic", "-public"]) {
        assert.throws(() => parse({ bucket: "alb-logs", prefix }), /accessLogs\.prefix: 영문 소문자/, prefix);
      }
    });

    it("키: 값 형태가 아니거나 허용되지 않은 키가 있으면 오류가 발생한다.", () => {
      assert.throws(() => parse("alb-logs"), /loadBalancers\.public\.accessLogs: 키: 값 형태/);
      assert.throws(
        () => parse({ bucket: "alb-logs", prefix: "public", enabled: true }),
        /loadBalancers\.public\.accessLogs\.enabled: 허용되지 않은 설정 키/,
      );
    });
  });
});

describe("로드 밸런서와 네트워크 검증", () => {
  const spec = (scheme: LoadBalancerScheme, subnetGroup: string): LoadBalancerSpec => ({
    scheme,
    subnetGroup,
    idleTimeout: 60,
    accessLogs: null,
    protect: false,
  });

  it("외부용은 인터넷으로 송신하는 두 AZ 서브넷 그룹에 배치하면 검증을 통과한다.", () => {
    assert.doesNotThrow(() =>
      validateLoadBalancersSpec({ public: spec("internet-facing", "public") }, NETWORK, BUCKETS),
    );
  });

  it("내부용은 NAT로 송신하는 서브넷 그룹에도 배치할 수 있다.", () => {
    assert.doesNotThrow(() => validateLoadBalancersSpec({ api: spec("internal", "app") }, NETWORK, BUCKETS));
  });

  it("없는 서브넷 그룹이면 오류가 발생한다.", () => {
    assert.throws(
      () => validateLoadBalancersSpec({ public: spec("internet-facing", "missing") }, NETWORK, BUCKETS),
      /missing 서브넷 그룹이 없습니다/,
    );
  });

  it("외부용을 NAT로 송신하는 서브넷 그룹에 배치하면 오류가 발생한다.", () => {
    assert.throws(
      () => validateLoadBalancersSpec({ public: spec("internet-facing", "app") }, NETWORK, BUCKETS),
      /loadBalancers\.public\.subnetGroup: internet-facing/,
    );
  });

  it("AZ 가 하나뿐인 서브넷 그룹이면 오류가 발생한다.", () => {
    assert.throws(
      () => validateLoadBalancersSpec({ edge: spec("internet-facing", "edge") }, NETWORK, BUCKETS),
      /AZ/,
    );
  });
});

describe("로드 밸런서와 로그 버킷 검증", () => {
  const withLogs = (bucket: string): LoadBalancerSpec => ({
    scheme: "internet-facing",
    subnetGroup: "public",
    idleTimeout: 60,
    accessLogs: { bucket, prefix: "public" },
    protect: false,
  });

  it("ELB 로그 전송을 허용한 버킷이면 검증을 통과한다.", () => {
    assert.doesNotThrow(() => validateLoadBalancersSpec({ public: withLogs("alb-logs") }, NETWORK, BUCKETS));
  });

  it("없는 버킷이면 오류가 발생한다.", () => {
    assert.throws(
      () => validateLoadBalancersSpec({ public: withLogs("missing") }, NETWORK, BUCKETS),
      /loadBalancers\.public\.accessLogs\.bucket: missing 버킷이 없습니다/,
    );
  });

  it("ELB 로그 전송을 허용하지 않은 버킷이면 오류가 발생한다.", () => {
    assert.throws(
      () => validateLoadBalancersSpec({ public: withLogs("uploads") }, NETWORK, BUCKETS),
      /uploads 버킷은 logDelivery가 elb여야 합니다/,
    );
  });
});

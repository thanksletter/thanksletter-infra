import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NetworkSpec } from "../network";
import type { LoadBalancerSpec } from "./spec";
import { parseLoadBalancerSpec, validateLoadBalancerSpec } from "./validate";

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

describe("로드 밸런서 설정 검사", () => {
  it("설정을 읽는다.", () => {
    const spec = parseLoadBalancerSpec({ subnetGroup: "public", idleTimeout: 120, protect: true });

    assert.deepEqual(spec, { subnetGroup: "public", idleTimeout: 120, protect: true });
  });

  it("선택 설정을 적지 않으면 유휴 시간 60초, 삭제 보호 끔으로 둔다.", () => {
    assert.deepEqual(parseLoadBalancerSpec({ subnetGroup: "public" }), {
      subnetGroup: "public",
      idleTimeout: 60,
      protect: false,
    });
  });

  it("서브넷 그룹이 없으면 오류가 발생한다.", () => {
    assert.throws(() => parseLoadBalancerSpec({}), /loadBalancer\.subnetGroup/);
  });

  it("유휴 시간이 범위를 벗어나면 오류가 발생한다.", () => {
    for (const idleTimeout of [0, 4001, 1.5, "60"]) {
      assert.throws(
        () => parseLoadBalancerSpec({ subnetGroup: "public", idleTimeout }),
        /loadBalancer\.idleTimeout/,
      );
    }
  });

  it("삭제 보호 값이 true, false 가 아니면 오류가 발생한다.", () => {
    assert.throws(
      () => parseLoadBalancerSpec({ subnetGroup: "public", protect: "yes" }),
      /loadBalancer\.protect/,
    );
  });

  it("모르는 키가 있으면 오류가 발생한다.", () => {
    assert.throws(
      () => parseLoadBalancerSpec({ subnetGroup: "public", subnets: [] }),
      /loadBalancer\.subnets/,
    );
  });
});

describe("로드 밸런서와 네트워크 검사", () => {
  const spec = (subnetGroup: string): LoadBalancerSpec => ({ subnetGroup, idleTimeout: 60, protect: false });

  it("인터넷으로 나가는 두 AZ 서브넷 그룹이면 통과한다.", () => {
    assert.doesNotThrow(() => validateLoadBalancerSpec(spec("public"), NETWORK));
  });

  it("없는 서브넷 그룹이면 오류가 발생한다.", () => {
    assert.throws(
      () => validateLoadBalancerSpec(spec("missing"), NETWORK),
      /missing 서브넷 그룹이 없습니다/,
    );
  });

  it("NAT 로 나가는 서브넷 그룹이면 오류가 발생한다.", () => {
    assert.throws(() => validateLoadBalancerSpec(spec("app"), NETWORK), /internet/);
  });

  it("AZ 가 하나뿐인 서브넷 그룹이면 오류가 발생한다.", () => {
    assert.throws(() => validateLoadBalancerSpec(spec("edge"), NETWORK), /AZ/);
  });
});

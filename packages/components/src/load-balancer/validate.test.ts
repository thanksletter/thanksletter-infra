import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NetworkSpec } from "../network";
import { parseLoadBalancerSpec, validateLoadBalancerSpec } from "./validate";

const NETWORK: NetworkSpec = {
  vpcCidr: "10.0.0.0/16",
  natGateways: "single",
  subnetGroups: [
    {
      name: "public",
      egress: "internet",
      subnets: [
        { az: "ap-northeast-2a", cidr: "10.0.1.0/24" },
        { az: "ap-northeast-2c", cidr: "10.0.3.0/24" },
      ],
    },
    {
      name: "app",
      egress: "nat",
      subnets: [
        { az: "ap-northeast-2a", cidr: "10.0.11.0/24" },
        { az: "ap-northeast-2c", cidr: "10.0.12.0/24" },
      ],
    },
    {
      name: "edge",
      egress: "internet",
      subnets: [{ az: "ap-northeast-2a", cidr: "10.0.5.0/24" }],
    },
  ],
};

describe("로드 밸런서 설정 검사", () => {
  it("설정을 읽는다.", () => {
    const spec = parseLoadBalancerSpec({ subnetGroup: "public", idleTimeout: 120, protect: true });

    assert.deepEqual(spec, { subnetGroup: "public", idleTimeout: 120, protect: true });
  });

  it("선택 설정을 적지 않으면 서브넷 그룹만 둔다.", () => {
    assert.deepEqual(parseLoadBalancerSpec({ subnetGroup: "public" }), { subnetGroup: "public" });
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
  it("인터넷으로 나가는 두 AZ 서브넷 그룹이면 통과한다.", () => {
    assert.doesNotThrow(() => validateLoadBalancerSpec({ subnetGroup: "public" }, NETWORK));
  });

  it("없는 서브넷 그룹이면 오류가 발생한다.", () => {
    assert.throws(
      () => validateLoadBalancerSpec({ subnetGroup: "missing" }, NETWORK),
      /missing 서브넷 그룹이 없습니다/,
    );
  });

  it("NAT 로 나가는 서브넷 그룹이면 오류가 발생한다.", () => {
    assert.throws(() => validateLoadBalancerSpec({ subnetGroup: "app" }, NETWORK), /internet/);
  });

  it("AZ 가 하나뿐인 서브넷 그룹이면 오류가 발생한다.", () => {
    assert.throws(() => validateLoadBalancerSpec({ subnetGroup: "edge" }, NETWORK), /AZ/);
  });
});

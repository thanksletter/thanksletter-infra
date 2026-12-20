import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { type MockInputs, recordPulumiMocks, usePulumiMocks, valueOf } from "../pulumi-mocks";
import { Network, type NetworkArgs } from "./network";

const DEFAULT_SECURITY_GROUP_TYPE = "aws:ec2/defaultSecurityGroup:DefaultSecurityGroup";

const ARGS: NetworkArgs = {
  vpcCidr: "10.0.0.0/16",
  natGateways: "none",
  natGatewayAz: null,
  protect: false,
  subnetGroups: [
    {
      name: "public",
      egress: "internet",
      mapPublicIpOnLaunch: true,
      subnets: [{ az: "ap-northeast-2a", cidr: "10.0.1.0/24", name: null }],
    },
  ],
};

async function createDefaultSecurityGroups(name: string): Promise<MockInputs[]> {
  const recorder = await recordPulumiMocks();
  new Network(name, ARGS);
  await recorder.settle();
  return recorder.inputsOf(DEFAULT_SECURITY_GROUP_TYPE);
}

describe("네트워크", () => {
  describe("기본 보안 그룹", () => {
    it("VPC의 기본 보안 그룹을 관리한다.", async () => {
      const groups = await createDefaultSecurityGroups("default-sg");

      assert.equal(groups.length, 1);
    });

    it("들어오는 규칙을 모두 제거한다.", async () => {
      const groups = await createDefaultSecurityGroups("default-sg-ingress");

      assert.deepEqual(groups[0].ingress, []);
    });

    it("나가는 규칙을 모두 제거한다.", async () => {
      const groups = await createDefaultSecurityGroups("default-sg-egress");

      assert.deepEqual(groups[0].egress, []);
    });
  });

  describe("서브넷 조회", () => {
    before(usePulumiMocks);

    it("서브넷 그룹과 AZ 이름으로 서브넷 ID를 조회한다.", async () => {
      const network = new Network("subnet-lookup", ARGS);

      const id = await valueOf(network.subnetIdIn("public", "ap-northeast-2a"));

      assert.deepEqual([id], await Promise.all(Object.values(network.subnetIds.public).map(valueOf)));
    });

    it("서브넷 그룹의 라우팅 테이블 ID를 조회한다.", async () => {
      const network = new Network("route-table-lookup", ARGS);

      const ids = await Promise.all(network.routeTableIdsIn("public").map(valueOf));

      assert.equal(ids.length, 1);
    });

    it("없는 서브넷 그룹의 라우팅 테이블을 조회하면 오류가 발생한다.", () => {
      const network = new Network("route-table-lookup-missing", ARGS);

      assert.throws(() => network.routeTableIdsIn("db"), /db 서브넷 그룹의 라우팅 테이블이 없습니다/);
    });

    it("없는 서브넷을 조회하면 오류가 발생한다.", () => {
      const network = new Network("subnet-lookup-missing", ARGS);

      assert.throws(() => network.subnetIdIn("public", "ap-northeast-2c"), /public 서브넷 그룹에 ap-northeast-2c 서브넷이 없습니다/);
    });
  });
});

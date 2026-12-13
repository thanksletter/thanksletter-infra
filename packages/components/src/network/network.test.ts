import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type MockInputs, recordPulumiMocks } from "../pulumi-mocks";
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
});

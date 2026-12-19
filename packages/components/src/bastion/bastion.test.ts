import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { type ResourceRecorder, recordPulumiMocks, valueOf } from "../pulumi-mocks";
import { Bastion, type BastionArgs } from "./bastion";

const INGRESS_RULE_TYPE = "aws:vpc/securityGroupIngressRule:SecurityGroupIngressRule";
const EGRESS_RULE_TYPE = "aws:vpc/securityGroupEgressRule:SecurityGroupEgressRule";
const POLICY_ATTACHMENT_TYPE = "aws:iam/rolePolicyAttachment:RolePolicyAttachment";

const ARGS: BastionArgs = {
  name: "thanksletter-bastion-db",
  amiId: "ami-123",
  vpcId: "vpc-123",
  subnetId: "subnet-api-a",
  instanceType: "t4g.nano",
  volumeSize: 8,
  protect: false,
};

let recorder: ResourceRecorder;

function rulesOf(type: string, prefix: string) {
  const names = recorder.namesOf(type);
  return recorder.inputsOf(type).filter((_, index) => names[index].startsWith(prefix));
}

describe("bastion", () => {
  before(async () => {
    recorder = await recordPulumiMocks();
  });

  describe("EC2 인스턴스", () => {
    it("지정한 인스턴스 유형을 사용한다.", async () => {
      const bastion = new Bastion("bastion-type", ARGS);

      const instanceType = await valueOf(bastion.instance.instanceType);

      assert.equal(instanceType, "t4g.nano");
    });

    it("지정한 서브넷에 배치한다.", async () => {
      const bastion = new Bastion("bastion-subnet", ARGS);

      const subnetId = await valueOf(bastion.instance.subnetId);

      assert.equal(subnetId, "subnet-api-a");
    });

    it("공인 IP를 부여하지 않는다.", async () => {
      const bastion = new Bastion("bastion-public-ip", ARGS);

      const associated = await valueOf(bastion.instance.associatePublicIpAddress);

      assert.equal(associated, false);
    });

    it("메타데이터는 토큰을 사용한 요청만 허용한다.", async () => {
      const bastion = new Bastion("bastion-imds", ARGS);

      const options = await valueOf(bastion.instance.metadataOptions);

      assert.equal(options.httpTokens, "required");
    });

    it("디스크를 암호화한다.", async () => {
      const bastion = new Bastion("bastion-volume", ARGS);

      const volume = await valueOf(bastion.instance.rootBlockDevice);

      assert.equal(volume.encrypted, true);
    });

    it("CPU 크레딧을 초과해 추가 요금이 발생하지 않도록 standard 모드를 사용한다.", async () => {
      const bastion = new Bastion("bastion-credit", ARGS);

      const credit = await valueOf(bastion.instance.creditSpecification);

      assert.equal(credit?.cpuCredits, "standard");
    });

    it("삭제 보호를 켜면 API로 인스턴스를 종료할 수 없다.", async () => {
      const bastion = new Bastion("bastion-protect", { ...ARGS, protect: true });

      const disabled = await valueOf(bastion.instance.disableApiTermination);

      assert.equal(disabled, true);
    });
  });

  describe("보안 그룹", () => {
    it("들어오는 연결을 허용하지 않는다.", async () => {
      const bastion = new Bastion("bastion-ingress", ARGS);
      await valueOf(bastion.instance.id);

      const ingress = rulesOf(INGRESS_RULE_TYPE, "bastion-ingress-");

      assert.deepEqual(ingress, []);
    });

    it("SSM 연결을 위해 HTTPS 요청만 내보낸다.", async () => {
      const bastion = new Bastion("bastion-egress", ARGS);
      await valueOf(bastion.instance.id);

      const egress = rulesOf(EGRESS_RULE_TYPE, "bastion-egress-");

      assert.deepEqual(
        egress.map(({ ipProtocol, fromPort, toPort, cidrIpv4 }) => ({ ipProtocol, fromPort, toPort, cidrIpv4 })),
        [{ ipProtocol: "tcp", fromPort: 443, toPort: 443, cidrIpv4: "0.0.0.0/0" }],
      );
    });
  });

  describe("IAM 역할", () => {
    it("SSM 관리 정책만 연결한다.", async () => {
      const bastion = new Bastion("bastion-role", ARGS);
      await valueOf(bastion.instance.id);

      const attachments = rulesOf(POLICY_ATTACHMENT_TYPE, "bastion-role-");

      assert.deepEqual(
        attachments.map(({ policyArn }) => policyArn),
        ["arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"],
      );
    });
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type MockInputs, recordPulumiMocks } from "../pulumi-mocks";
import { Database, type DatabaseArgs } from "./database";

const INSTANCE_TYPE = "aws:rds/instance:Instance";
const SUBNET_GROUP_TYPE = "aws:rds/subnetGroup:SubnetGroup";
const PARAMETER_GROUP_TYPE = "aws:rds/parameterGroup:ParameterGroup";
const LOG_GROUP_TYPE = "aws:cloudwatch/logGroup:LogGroup";
const INGRESS_RULE_TYPE = "aws:vpc/securityGroupIngressRule:SecurityGroupIngressRule";
const EGRESS_RULE_TYPE = "aws:vpc/securityGroupEgressRule:SecurityGroupEgressRule";

const ARGS: DatabaseArgs = {
  identifier: "thanksletter-main",
  engineVersion: "8.4",
  instanceClass: "db.t4g.micro",
  allocatedStorage: 20,
  maxAllocatedStorage: 100,
  backupRetentionDays: 7,
  parameters: { character_set_server: "utf8mb4", time_zone: "Asia/Seoul" },
  logExports: ["error", "slowquery"],
  logRetentionDays: 7,
  vpcId: "vpc-123",
  subnetIds: ["subnet-db-a", "subnet-db-c"],
  clientSecurityGroupIds: ["sg-api-dev", "sg-api-prod"],
  port: 13306,
  masterUsername: "tl_admin",
  backupWindow: "20:30-21:30",
  maintenanceWindow: "wed:22:00-wed:23:00",
  iamAuthentication: false,
  applyImmediately: false,
  protect: false,
};

interface Created {
  instance: MockInputs;
  subnetGroup: MockInputs;
  parameterGroup: MockInputs;
  logGroups: MockInputs[];
  ingressRules: MockInputs[];
  egressRules: MockInputs[];
}

async function createDatabase(name: string, args: DatabaseArgs = ARGS): Promise<Created> {
  const recorder = await recordPulumiMocks();
  new Database(name, args);
  await recorder.settle();
  return {
    instance: recorder.inputsOf(INSTANCE_TYPE)[0],
    subnetGroup: recorder.inputsOf(SUBNET_GROUP_TYPE)[0],
    parameterGroup: recorder.inputsOf(PARAMETER_GROUP_TYPE)[0],
    logGroups: recorder.inputsOf(LOG_GROUP_TYPE),
    ingressRules: recorder.inputsOf(INGRESS_RULE_TYPE),
    egressRules: recorder.inputsOf(EGRESS_RULE_TYPE),
  };
}

describe("데이터베이스", () => {
  describe("RDS 인스턴스", () => {
    it("MySQL로 생성한다.", async () => {
      const { instance } = await createDatabase("db-engine");

      assert.equal(instance.engine, "mysql");
    });

    it("지정한 엔진 버전을 사용한다.", async () => {
      const { instance } = await createDatabase("db-version");

      assert.equal(instance.engineVersion, "8.4");
    });

    it("지정한 인스턴스 클래스를 사용한다.", async () => {
      const { instance } = await createDatabase("db-class");

      assert.equal(instance.instanceClass, "db.t4g.micro");
    });

    it("IAM 인증을 켜면 RDS IAM 인증을 활성화한다.", async () => {
      const { instance } = await createDatabase("db-iam", { ...ARGS, iamAuthentication: true });

      assert.equal(instance.iamDatabaseAuthenticationEnabled, true);
    });

    it("즉시 적용을 켜면 변경을 유지 관리 시간까지 미루지 않는다.", async () => {
      const { instance } = await createDatabase("db-apply", { ...ARGS, applyImmediately: true });

      assert.equal(instance.applyImmediately, true);
    });

    it("gp3 저장 공간을 사용한다.", async () => {
      const { instance } = await createDatabase("db-storage-type");

      assert.equal(instance.storageType, "gp3");
    });

    it("저장 데이터를 암호화한다.", async () => {
      const { instance } = await createDatabase("db-encrypted");

      assert.equal(instance.storageEncrypted, true);
    });

    it("공개 접속을 허용하지 않는다.", async () => {
      const { instance } = await createDatabase("db-public");

      assert.equal(instance.publiclyAccessible, false);
    });

    it("마스터 비밀번호를 RDS가 관리한다.", async () => {
      const { instance } = await createDatabase("db-password");

      assert.equal(instance.manageMasterUserPassword, true);
    });

    it("지정한 포트를 사용한다.", async () => {
      const { instance } = await createDatabase("db-port");

      assert.equal(instance.port, 13306);
    });

    it("지정한 마스터 계정 이름을 사용한다.", async () => {
      const { instance } = await createDatabase("db-username");

      assert.equal(instance.username, "tl_admin");
    });

    it("지정한 기간만큼 백업을 보관한다.", async () => {
      const { instance } = await createDatabase("db-backup");

      assert.equal(instance.backupRetentionPeriod, 7);
    });

    it("지정한 시간에 백업한다.", async () => {
      const { instance } = await createDatabase("db-backup-window");

      assert.equal(instance.backupWindow, "20:30-21:30");
    });

    it("지정한 시간에 점검한다.", async () => {
      const { instance } = await createDatabase("db-maintenance-window");

      assert.equal(instance.maintenanceWindow, "wed:22:00-wed:23:00");
    });

    it("지정한 로그를 CloudWatch로 내보낸다.", async () => {
      const { instance } = await createDatabase("db-log-exports");

      assert.deepEqual(instance.enabledCloudwatchLogsExports, ["error", "slowquery"]);
    });

    it("삭제할 때 마지막 스냅샷을 남긴다.", async () => {
      const { instance } = await createDatabase("db-final-snapshot");

      assert.equal(instance.finalSnapshotIdentifier, "thanksletter-main-final");
    });

    it("데이터베이스 보안 그룹을 적용한다.", async () => {
      const { instance } = await createDatabase("db-sg");

      assert.deepEqual(instance.vpcSecurityGroupIds, ["db-sg-sg-id"]);
    });
  });

  describe("삭제 보호를 활성화하면", () => {
    it("RDS 삭제 보호를 켠다.", async () => {
      const { instance } = await createDatabase("db-deletion", { ...ARGS, protect: true });

      assert.equal(instance.deletionProtection, true);
    });
  });

  describe("CloudWatch 로그 그룹", () => {
    it("내보낼 로그마다 로그 그룹을 생성한다.", async () => {
      const { logGroups } = await createDatabase("db-log-groups");

      assert.deepEqual(logGroups.map((group) => group.name), [
        "/aws/rds/instance/thanksletter-main/error",
        "/aws/rds/instance/thanksletter-main/slowquery",
      ]);
    });

    it("지정한 기간만 보관한다.", async () => {
      const { logGroups } = await createDatabase("db-log-retention");

      assert.equal(logGroups[0].retentionInDays, 7);
    });
  });

  describe("서브넷 그룹", () => {
    it("지정한 서브넷을 사용한다.", async () => {
      const { subnetGroup } = await createDatabase("db-subnets");

      assert.deepEqual(subnetGroup.subnetIds, ["subnet-db-a", "subnet-db-c"]);
    });
  });

  describe("파라미터 그룹", () => {
    it("엔진 버전에 맞는 계열을 사용한다.", async () => {
      const { parameterGroup } = await createDatabase("db-family");

      assert.equal(parameterGroup.family, "mysql8.4");
    });

    it("이름에 엔진 계열을 넣는다.", async () => {
      const { parameterGroup } = await createDatabase("db-param-name");

      assert.equal(parameterGroup.name, "thanksletter-main-mysql8-4");
    });

    it("지정한 파라미터를 적용한다.", async () => {
      const { parameterGroup } = await createDatabase("db-params");

      assert.deepEqual(parameterGroup.parameters, [
        { name: "character_set_server", value: "utf8mb4" },
        { name: "time_zone", value: "Asia/Seoul" },
      ]);
    });
  });

  describe("접속을 허용할 보안 그룹을 지정하면", () => {
    it("보안 그룹마다 인바운드 규칙을 생성한다.", async () => {
      const { ingressRules } = await createDatabase("db-clients");

      assert.equal(ingressRules.length, 2);
    });

    it("지정한 보안 그룹에서 들어오는 접속만 허용한다.", async () => {
      const { ingressRules } = await createDatabase("db-client-source");

      assert.equal(ingressRules[0].referencedSecurityGroupId, "sg-api-dev");
    });

    it("데이터베이스 포트만 허용한다.", async () => {
      const { ingressRules } = await createDatabase("db-client-port");

      assert.deepEqual([ingressRules[0].fromPort, ingressRules[0].toPort], [13306, 13306]);
    });

    it("보안 그룹마다 데이터베이스로 나가는 규칙을 생성한다.", async () => {
      const { egressRules } = await createDatabase("db-client-egress");

      assert.equal(egressRules.length, 2);
    });

    it("접속하는 보안 그룹에 나가는 규칙을 추가한다.", async () => {
      const { egressRules } = await createDatabase("db-client-egress-source");

      assert.equal(egressRules[0].securityGroupId, "sg-api-dev");
    });

    it("데이터베이스 보안 그룹으로만 나가는 접속을 허용한다.", async () => {
      const { egressRules } = await createDatabase("db-client-egress-target");

      assert.equal(egressRules[0].referencedSecurityGroupId, "db-client-egress-target-sg-id");
    });

    it("데이터베이스 포트로만 나가는 접속을 허용한다.", async () => {
      const { egressRules } = await createDatabase("db-client-egress-port");

      assert.deepEqual([egressRules[0].fromPort, egressRules[0].toPort], [13306, 13306]);
    });
  });

  describe("접속을 허용할 보안 그룹이 없으면", () => {
    it("인바운드 규칙을 생성하지 않는다.", async () => {
      const { ingressRules } = await createDatabase("db-no-clients", { ...ARGS, clientSecurityGroupIds: [] });

      assert.equal(ingressRules.length, 0);
    });

    it("나가는 규칙을 생성하지 않는다.", async () => {
      const { egressRules } = await createDatabase("db-no-clients-egress", { ...ARGS, clientSecurityGroupIds: [] });

      assert.equal(egressRules.length, 0);
    });
  });
});

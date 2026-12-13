import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { usePulumiMocks, valueOf } from "../pulumi-mocks";
import { Database, type DatabaseArgs } from "./database";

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
  protect: false,
};

describe("데이터베이스", () => {
  before(usePulumiMocks);

  describe("RDS 인스턴스", () => {
    it("MySQL로 생성한다.", async () => {
      const database = new Database("db-engine", ARGS);

      const engine = await valueOf(database.instance.engine);

      assert.equal(engine, "mysql");
    });

    it("지정한 엔진 버전을 사용한다.", async () => {
      const database = new Database("db-version", ARGS);

      const version = await valueOf(database.instance.engineVersion);

      assert.equal(version, "8.4");
    });

    it("지정한 인스턴스 클래스를 사용한다.", async () => {
      const database = new Database("db-class", ARGS);

      const instanceClass = await valueOf(database.instance.instanceClass);

      assert.equal(instanceClass, "db.t4g.micro");
    });

    it("gp3 저장 공간을 사용한다.", async () => {
      const database = new Database("db-storage-type", ARGS);

      const storageType = await valueOf(database.instance.storageType);

      assert.equal(storageType, "gp3");
    });

    it("저장 데이터를 암호화한다.", async () => {
      const database = new Database("db-encrypted", ARGS);

      const encrypted = await valueOf(database.instance.storageEncrypted);

      assert.equal(encrypted, true);
    });

    it("공개 접속을 허용하지 않는다.", async () => {
      const database = new Database("db-public", ARGS);

      const publiclyAccessible = await valueOf(database.instance.publiclyAccessible);

      assert.equal(publiclyAccessible, false);
    });

    it("마스터 비밀번호를 RDS가 관리한다.", async () => {
      const database = new Database("db-password", ARGS);

      const managed = await valueOf(database.instance.manageMasterUserPassword);

      assert.equal(managed, true);
    });

    it("지정한 포트를 사용한다.", async () => {
      const database = new Database("db-port", ARGS);

      const port = await valueOf(database.instance.port);

      assert.equal(port, 13306);
    });

    it("지정한 마스터 계정 이름을 사용한다.", async () => {
      const database = new Database("db-username", ARGS);

      const username = await valueOf(database.instance.username);

      assert.equal(username, "tl_admin");
    });

    it("지정한 기간만큼 백업을 보관한다.", async () => {
      const database = new Database("db-backup", ARGS);

      const days = await valueOf(database.instance.backupRetentionPeriod);

      assert.equal(days, 7);
    });

    it("지정한 시간에 백업한다.", async () => {
      const database = new Database("db-backup-window", ARGS);

      const window = await valueOf(database.instance.backupWindow);

      assert.equal(window, "20:30-21:30");
    });

    it("지정한 시간에 점검한다.", async () => {
      const database = new Database("db-maintenance-window", ARGS);

      const window = await valueOf(database.instance.maintenanceWindow);

      assert.equal(window, "wed:22:00-wed:23:00");
    });

    it("지정한 로그를 CloudWatch로 내보낸다.", async () => {
      const database = new Database("db-log-exports", ARGS);

      const logExports = await valueOf(database.instance.enabledCloudwatchLogsExports);

      assert.deepEqual(logExports, ["error", "slowquery"]);
    });

    it("삭제할 때 마지막 스냅샷을 남긴다.", async () => {
      const database = new Database("db-final-snapshot", ARGS);

      const identifier = await valueOf(database.instance.finalSnapshotIdentifier);

      assert.equal(identifier, "thanksletter-main-final");
    });

    it("데이터베이스 보안 그룹을 적용한다.", async () => {
      const database = new Database("db-sg", ARGS);

      const securityGroups = await valueOf(database.instance.vpcSecurityGroupIds);

      assert.deepEqual(securityGroups, ["db-sg-sg-id"]);
    });
  });

  describe("삭제 보호를 활성화하면", () => {
    it("RDS 삭제 보호를 켠다.", async () => {
      const database = new Database("db-deletion", { ...ARGS, protect: true });

      const deletionProtection = await valueOf(database.instance.deletionProtection);

      assert.equal(deletionProtection, true);
    });
  });

  describe("CloudWatch 로그 그룹", () => {
    it("내보낼 로그마다 로그 그룹을 생성한다.", async () => {
      const database = new Database("db-log-groups", ARGS);

      const names = await Promise.all(database.logGroups.map((group) => valueOf(group.name)));

      assert.deepEqual(names, [
        "/aws/rds/instance/thanksletter-main/error",
        "/aws/rds/instance/thanksletter-main/slowquery",
      ]);
    });

    it("지정한 기간만 보관한다.", async () => {
      const database = new Database("db-log-retention", ARGS);

      const retention = await valueOf(database.logGroups[0].retentionInDays);

      assert.equal(retention, 7);
    });
  });

  describe("서브넷 그룹", () => {
    it("지정한 서브넷을 사용한다.", async () => {
      const database = new Database("db-subnets", ARGS);

      const subnetIds = await valueOf(database.subnetGroup.subnetIds);

      assert.deepEqual(subnetIds, ["subnet-db-a", "subnet-db-c"]);
    });
  });

  describe("파라미터 그룹", () => {
    it("엔진 버전에 맞는 계열을 사용한다.", async () => {
      const database = new Database("db-family", ARGS);

      const family = await valueOf(database.parameterGroup.family);

      assert.equal(family, "mysql8.4");
    });

    it("이름에 엔진 계열을 넣는다.", async () => {
      const database = new Database("db-param-name", ARGS);

      const groupName = await valueOf(database.parameterGroup.name);

      assert.equal(groupName, "thanksletter-main-mysql8-4");
    });

    it("지정한 파라미터를 적용한다.", async () => {
      const database = new Database("db-params", ARGS);

      const parameters = await valueOf(database.parameterGroup.parameters);

      assert.deepEqual(parameters, [
        { name: "character_set_server", value: "utf8mb4" },
        { name: "time_zone", value: "Asia/Seoul" },
      ]);
    });
  });

  describe("접속을 허용할 보안 그룹을 지정하면", () => {
    it("보안 그룹마다 인바운드 규칙을 생성한다.", () => {
      const database = new Database("db-clients", ARGS);

      assert.equal(database.ingressRules.length, 2);
    });

    it("지정한 보안 그룹에서 들어오는 접속만 허용한다.", async () => {
      const database = new Database("db-client-source", ARGS);

      const source = await valueOf(database.ingressRules[0].referencedSecurityGroupId);

      assert.equal(source, "sg-api-dev");
    });

    it("데이터베이스 포트만 허용한다.", async () => {
      const database = new Database("db-client-port", ARGS);

      const ports = await Promise.all([
        valueOf(database.ingressRules[0].fromPort),
        valueOf(database.ingressRules[0].toPort),
      ]);

      assert.deepEqual(ports, [13306, 13306]);
    });
  });

  describe("접속을 허용할 보안 그룹이 없으면", () => {
    it("인바운드 규칙을 생성하지 않는다.", () => {
      const database = new Database("db-no-clients", { ...ARGS, clientSecurityGroupIds: [] });

      assert.equal(database.ingressRules.length, 0);
    });
  });
});

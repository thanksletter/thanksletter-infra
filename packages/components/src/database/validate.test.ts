import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseServicesSpec } from "../container-service";
import { parseNetworkSpec, validateNetworkSpec } from "../network";
import {
  type DatabaseReferences,
  parameterGroupFamily,
  parseDatabaseSecretsSpec,
  parseDatabasesSpec,
  validateDatabaseSecretsSpec,
  validateDatabasesSpec,
} from "./validate";

const SECRET = {
  port: 13306,
  masterUsername: "tl_admin",
  backupWindow: "20:30-21:30",
  maintenanceWindow: "wed:22:00-wed:23:00",
};

const DATABASE = {
  engineVersion: "8.4",
  instanceClass: "db.t4g.micro",
  subnetGroup: "db",
};

const NETWORK = parseNetworkSpec({
  vpcCidr: "10.0.0.0/16",
  natGateways: "single",
  natGatewayAz: "ap-northeast-2a",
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
      name: "api",
      egress: "nat",
      subnets: [
        { az: "ap-northeast-2a", cidr: "10.0.21.0/24" },
        { az: "ap-northeast-2c", cidr: "10.0.22.0/24" },
      ],
    },
    {
      name: "db",
      egress: "none",
      subnets: [
        { az: "ap-northeast-2a", cidr: "10.0.31.0/24" },
        { az: "ap-northeast-2c", cidr: "10.0.32.0/24" },
      ],
    },
    {
      name: "single",
      egress: "none",
      subnets: [{ az: "ap-northeast-2a", cidr: "10.0.41.0/24" }],
    },
  ],
});
validateNetworkSpec(NETWORK);

const SERVICES = parseServicesSpec({
  api: {
    repository: "api",
    loadBalancer: "public",
    subnetGroup: "api",
    healthCheckPath: "/healthz",
    cpu: 256,
    memory: 512,
    environments: { dev: { hosts: ["api.dev.thanksletter.com"], listenerPriority: 200 } },
  },
});

const REFERENCES: DatabaseReferences = { network: NETWORK, services: SERVICES };

describe("데이터베이스 설정", () => {
  describe("필수 값만 지정하면", () => {
    it("저장 공간, 백업, 삭제 보호 기본값을 적용한다.", () => {
      const databases = parseDatabasesSpec({ main: DATABASE });

      assert.deepEqual(databases.main, {
        ...DATABASE,
        allocatedStorage: 20,
        maxAllocatedStorage: 0,
        backupRetentionDays: 7,
        parameters: {},
        logExports: [],
        logRetentionDays: 7,
        clients: [],
        iamAuthentication: false,
        applyImmediately: false,
        protect: false,
      });
    });
  });

  describe("파라미터를 지정하면", () => {
    it("이름과 값을 그대로 읽는다.", () => {
      const databases = parseDatabasesSpec({
        main: { ...DATABASE, parameters: { character_set_server: "utf8mb4", max_connections: "200" } },
      });

      assert.deepEqual(databases.main.parameters, { character_set_server: "utf8mb4", max_connections: "200" });
    });
  });

  describe("파라미터 값이 문자열이 아니면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabasesSpec({ main: { ...DATABASE, parameters: { max_connections: 200 } } }),
        /databases\.main\.parameters\.max_connections: 값을 문자열로 지정해야 합니다/,
      );
    });
  });

  describe("파라미터 이름에 대문자나 하이픈이 있으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabasesSpec({ main: { ...DATABASE, parameters: { "max-Connections": "200" } } }),
        /databases\.main\.parameters\.max-Connections: 파라미터 이름은/,
      );
    });
  });

  describe("CloudWatch로 내보낼 로그를 지정하면", () => {
    it("지정한 로그 종류를 읽는다.", () => {
      const databases = parseDatabasesSpec({ main: { ...DATABASE, logExports: ["error", "slowquery"] } });

      assert.deepEqual(databases.main.logExports, ["error", "slowquery"]);
    });
  });

  describe("지원하지 않는 로그 종류를 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabasesSpec({ main: { ...DATABASE, logExports: ["query"] } }),
        /databases\.main\.logExports\[0\]: audit, error, general, slowquery, iam-db-auth-error 중 하나여야 합니다/,
      );
    });
  });

  describe("로그 보관 기간을 CloudWatch가 지원하지 않는 값으로 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabasesSpec({ main: { ...DATABASE, logRetentionDays: 10 } }),
        /databases\.main\.logRetentionDays: 1, 3, 5, 7/,
      );
    });
  });

  describe("엔진 버전 형식이 올바르지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabasesSpec({ main: { ...DATABASE, engineVersion: "latest" } }),
        /databases\.main\.engineVersion: latest 는 올바른 엔진 버전 형식이 아닙니다/,
      );
    });
  });

  describe("인스턴스 클래스 형식이 올바르지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabasesSpec({ main: { ...DATABASE, instanceClass: "t4g.micro" } }),
        /databases\.main\.instanceClass: t4g\.micro 는 올바른 인스턴스 클래스 형식이 아닙니다/,
      );
    });
  });

  describe("저장 공간이 20GB보다 작으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabasesSpec({ main: { ...DATABASE, allocatedStorage: 10 } }),
        /databases\.main\.allocatedStorage: 20~65536 사이의 정수/,
      );
    });
  });

  describe("최대 저장 공간이 저장 공간보다 크지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabasesSpec({ main: { ...DATABASE, allocatedStorage: 20, maxAllocatedStorage: 20 } }),
        /databases\.main\.maxAllocatedStorage: allocatedStorage 보다 크거나 0 이어야 합니다/,
      );
    });
  });

  describe("백업 보관 기간이 35일을 넘으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabasesSpec({ main: { ...DATABASE, backupRetentionDays: 36 } }),
        /databases\.main\.backupRetentionDays: 1~35 사이의 정수/,
      );
    });
  });

  describe("알 수 없는 키를 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(() => parseDatabasesSpec({ main: { ...DATABASE, password: "x" } }), /databases\.main\.password/);
    });
  });
});

describe("파라미터 그룹 계열", () => {
  describe("패치 버전까지 지정하면", () => {
    it("주 버전과 부 버전만 사용한다.", () => {
      assert.equal(parameterGroupFamily("8.4.3"), "mysql8.4");
    });
  });
});

describe("데이터베이스 참조 검증", () => {
  describe("격리된 서브넷 그룹과 있는 서비스를 지정하면", () => {
    it("오류가 발생하지 않는다.", () => {
      const databases = parseDatabasesSpec({ main: { ...DATABASE, clients: ["api"] } });

      assert.doesNotThrow(() => validateDatabasesSpec(databases, REFERENCES));
    });
  });

  describe("서브넷 그룹이 없으면", () => {
    it("오류가 발생한다.", () => {
      const databases = parseDatabasesSpec({ main: { ...DATABASE, subnetGroup: "data" } });

      assert.throws(
        () => validateDatabasesSpec(databases, REFERENCES),
        /databases\.main\.subnetGroup: data 서브넷 그룹이 없습니다/,
      );
    });
  });

  describe("외부로 나가는 경로가 있는 서브넷 그룹을 지정하면", () => {
    it("오류가 발생한다.", () => {
      const databases = parseDatabasesSpec({ main: { ...DATABASE, subnetGroup: "api" } });

      assert.throws(
        () => validateDatabasesSpec(databases, REFERENCES),
        /databases\.main\.subnetGroup: egress가 none인 서브넷 그룹에만 배치할 수 있습니다/,
      );
    });
  });

  describe("서브넷 그룹이 AZ 하나에만 있으면", () => {
    it("오류가 발생한다.", () => {
      const databases = parseDatabasesSpec({ main: { ...DATABASE, subnetGroup: "single" } });

      assert.throws(
        () => validateDatabasesSpec(databases, REFERENCES),
        /databases\.main\.subnetGroup: 서로 다른 AZ의 서브넷이 2개 이상 있어야 합니다/,
      );
    });
  });

  describe("접속을 허용할 서비스가 없으면", () => {
    it("오류가 발생한다.", () => {
      const databases = parseDatabasesSpec({ main: { ...DATABASE, clients: ["worker"] } });

      assert.throws(
        () => validateDatabasesSpec(databases, REFERENCES),
        /databases\.main\.clients: worker 서비스가 없습니다/,
      );
    });
  });
});

describe("데이터베이스 비밀 설정", () => {
  describe("모든 값을 지정하면", () => {
    it("그대로 읽는다.", () => {
      const secrets = parseDatabaseSecretsSpec({ main: SECRET });

      assert.deepEqual(secrets.main, SECRET);
    });
  });

  describe("포트를 지정하지 않으면", () => {
    it("오류가 발생한다.", () => {
      const { port: _port, ...withoutPort } = SECRET;

      assert.throws(
        () => parseDatabaseSecretsSpec({ main: withoutPort }),
        /databaseSecrets\.main\.port: 값을 지정해야 합니다/,
      );
    });
  });

  describe("포트가 RDS MySQL 허용 범위보다 작으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabaseSecretsSpec({ main: { ...SECRET, port: 1000 } }),
        /databaseSecrets\.main\.port: 1150~65535 사이의 정수/,
      );
    });
  });

  describe("마스터 계정 이름이 16자를 넘으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabaseSecretsSpec({ main: { ...SECRET, masterUsername: "a".repeat(17) } }),
        /databaseSecrets\.main\.masterUsername: .* 는 올바른 마스터 계정 이름 형식이 아닙니다/,
      );
    });
  });

  describe("백업 시간이 시:분-시:분 형식이 아니면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabaseSecretsSpec({ main: { ...SECRET, backupWindow: "24:00-01:00" } }),
        /databaseSecrets\.main\.backupWindow: 24:00-01:00 는 올바른 백업 시간 형식이 아닙니다/,
      );
    });
  });

  describe("점검 시간에 요일이 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseDatabaseSecretsSpec({ main: { ...SECRET, maintenanceWindow: "19:00-20:00" } }),
        /databaseSecrets\.main\.maintenanceWindow: 19:00-20:00 는 올바른 점검 시간 형식이 아닙니다/,
      );
    });
  });

  describe("데이터베이스의 비밀 설정이 없으면", () => {
    it("오류가 발생한다.", () => {
      const databases = parseDatabasesSpec({ main: DATABASE });
      const secrets = parseDatabaseSecretsSpec({ audit: SECRET });

      assert.throws(
        () => validateDatabaseSecretsSpec(secrets, databases),
        /databaseSecrets\.main: main 데이터베이스의 비밀 설정을 지정해야 합니다/,
      );
    });
  });

  describe("없는 데이터베이스의 비밀 설정을 지정하면", () => {
    it("오류가 발생한다.", () => {
      const databases = parseDatabasesSpec({ main: DATABASE });
      const secrets = parseDatabaseSecretsSpec({ main: SECRET, audit: SECRET });

      assert.throws(
        () => validateDatabaseSecretsSpec(secrets, databases),
        /databaseSecrets\.audit: audit 데이터베이스가 없습니다/,
      );
    });
  });
});

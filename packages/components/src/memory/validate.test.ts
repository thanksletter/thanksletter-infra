import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseServicesSpec } from "../container-service";
import { parseNetworkSpec, validateNetworkSpec } from "../network";
import { parseBucketsSpec } from "../storage";
import {
  type MemoryReferences,
  parseMemoriesSpec,
  parseMemorySecretsSpec,
  redisMaxMemoryMb,
  validateMemoriesSpec,
  validateMemorySecretsSpec,
} from "./validate";

const MEMORY = {
  instanceType: "t4g.micro",
  subnetGroup: "cache",
  az: "ap-northeast-2a",
  artifactBucket: "artifacts",
  environments: ["dev", "prod"],
};

const INSTANCE = {
  port: 16379,
  containerMemoryMb: 256,
  redisConfig: { maxmemory: "100mb", "maxmemory-policy": "noeviction", appendonly: "yes" },
};

const SECRET = {
  swapMb: 512,
  environments: { dev: INSTANCE, prod: { ...INSTANCE, port: 16380 } },
};

function secretWithDev(dev: Record<string, unknown>) {
  return { ...SECRET, environments: { ...SECRET.environments, dev } };
}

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
      name: "cache",
      egress: "none",
      subnets: [
        { az: "ap-northeast-2a", cidr: "10.0.41.0/24" },
        { az: "ap-northeast-2c", cidr: "10.0.42.0/24" },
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
  ],
});
validateNetworkSpec(NETWORK);

const SERVICES = parseServicesSpec({
  api: {
    repository: "api",
    loadBalancer: "public",
    subnetGroup: "api",
    healthCheckPath: "/api/health",
    cpu: 256,
    memory: 512,
    environments: { dev: { hosts: ["api-dev.thanksletter.com"], listenerPriority: 300 } },
  },
});

const BUCKETS = parseBucketsSpec({ artifacts: { versioning: false } });

const REFERENCES: MemoryReferences = { network: NETWORK, services: SERVICES, buckets: BUCKETS };

describe("메모리 저장소 설정", () => {
  describe("필수 값만 지정하면", () => {
    it("디스크, 삭제 보호 기본값을 적용한다.", () => {
      const memories = parseMemoriesSpec({ main: MEMORY });

      assert.deepEqual(memories.main, {
        ...MEMORY,
        volumeSize: 8,
        clients: [],
        passwordVersions: { dev: 1, prod: 1 },
        protect: false,
      });
    });
  });

  describe("비밀번호 버전을 지정하면", () => {
    it("환경별로 읽는다.", () => {
      const memories = parseMemoriesSpec({ main: { ...MEMORY, passwordVersions: { dev: 2 } } });

      assert.deepEqual(memories.main.passwordVersions, { dev: 2, prod: 1 });
    });
  });

  describe("비밀번호 버전에 없는 환경을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemoriesSpec({ main: { ...MEMORY, environments: ["dev"], passwordVersions: { prod: 1 } } }),
        /memories\.main\.passwordVersions\.prod: 허용되지 않은 설정 키입니다/,
      );
    });
  });

  describe("비밀번호 버전이 1보다 작으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemoriesSpec({ main: { ...MEMORY, passwordVersions: { dev: 0 } } }),
        /memories\.main\.passwordVersions\.dev: 1~1000000 사이의 정수/,
      );
    });
  });

  describe("ARM이 아닌 인스턴스 유형을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemoriesSpec({ main: { ...MEMORY, instanceType: "t3.nano" } }),
        /memories\.main\.instanceType: t3\.nano 는 ARM\(Graviton\) 인스턴스 유형이 아닙니다/,
      );
    });
  });

  describe("환경을 지정하지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemoriesSpec({ main: { ...MEMORY, environments: [] } }),
        /memories\.main\.environments/,
      );
    });
  });

  describe("없는 환경을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemoriesSpec({ main: { ...MEMORY, environments: ["stage"] } }),
        /memories\.main\.environments\[0\]: 환경 이름은 dev, prod 중 하나여야 합니다/,
      );
    });
  });

  describe("같은 환경을 두 번 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemoriesSpec({ main: { ...MEMORY, environments: ["dev", "dev"] } }),
        /memories\.main\.environments\[1\]: dev 환경이 중복되었습니다/,
      );
    });
  });

  describe("디스크가 8GB보다 작으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemoriesSpec({ main: { ...MEMORY, volumeSize: 4 } }),
        /memories\.main\.volumeSize: 8~64 사이의 정수/,
      );
    });
  });

  describe("Redis 값을 평문 설정에 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemoriesSpec({ main: { ...MEMORY, containerMemoryMb: 256 } }),
        /memories\.main\.containerMemoryMb: 허용되지 않은 설정 키입니다/,
      );
    });
  });

  describe("참조 확인", () => {
    describe("설정이 올바르면", () => {
      it("오류 없이 통과한다.", () => {
        const memories = parseMemoriesSpec({ main: { ...MEMORY, clients: ["api"] } });

        assert.doesNotThrow(() => validateMemoriesSpec(memories, REFERENCES));
      });
    });

    describe("없는 서브넷 그룹을 지정하면", () => {
      it("오류가 발생한다.", () => {
        const memories = parseMemoriesSpec({ main: { ...MEMORY, subnetGroup: "memory" } });

        assert.throws(
          () => validateMemoriesSpec(memories, REFERENCES),
          /memories\.main\.subnetGroup: memory 서브넷 그룹이 없습니다/,
        );
      });
    });

    describe("외부로 나갈 수 있는 서브넷 그룹을 지정하면", () => {
      it("오류가 발생한다.", () => {
        const memories = parseMemoriesSpec({ main: { ...MEMORY, subnetGroup: "api" } });

        assert.throws(
          () => validateMemoriesSpec(memories, REFERENCES),
          /memories\.main\.subnetGroup: egress가 none인 서브넷 그룹에만 배치할 수 있습니다/,
        );
      });
    });

    describe("없는 배포 파일 버킷을 지정하면", () => {
      it("오류가 발생한다.", () => {
        const memories = parseMemoriesSpec({ main: { ...MEMORY, artifactBucket: "redis" } });

        assert.throws(
          () => validateMemoriesSpec(memories, REFERENCES),
          /memories\.main\.artifactBucket: redis 버킷이 없습니다/,
        );
      });
    });

    describe("서브넷 그룹에 없는 AZ를 지정하면", () => {
      it("오류가 발생한다.", () => {
        const memories = parseMemoriesSpec({ main: { ...MEMORY, az: "ap-northeast-2b" } });

        assert.throws(
          () => validateMemoriesSpec(memories, REFERENCES),
          /memories\.main\.az: cache 서브넷 그룹에 ap-northeast-2b 서브넷이 없습니다/,
        );
      });
    });

    describe("한 서비스를 두 메모리 저장소에 연결하면", () => {
      it("오류가 발생한다.", () => {
        const memories = parseMemoriesSpec({
          main: { ...MEMORY, clients: ["api"] },
          session: { ...MEMORY, clients: ["api"] },
        });

        assert.throws(
          () => validateMemoriesSpec(memories, REFERENCES),
          /memories\.session\.clients: api 서비스는 main 메모리 저장소에 이미 연결되어 있습니다/,
        );
      });
    });

    describe("없는 서비스를 접근 대상으로 지정하면", () => {
      it("오류가 발생한다.", () => {
        const memories = parseMemoriesSpec({ main: { ...MEMORY, clients: ["admin"] } });

        assert.throws(
          () => validateMemoriesSpec(memories, REFERENCES),
          /memories\.main\.clients: admin 서비스가 없습니다/,
        );
      });
    });
  });
});

describe("메모리 저장소 비밀 설정", () => {
  describe("값을 모두 지정하면", () => {
    it("지정한 값을 그대로 읽는다.", () => {
      const secrets = parseMemorySecretsSpec({ main: SECRET });

      assert.deepEqual(secrets.main, SECRET);
    });
  });

  describe("스왑 크기를 지정하지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemorySecretsSpec({ main: { environments: SECRET.environments } }),
        /memorySecrets\.main\.swapMb: 값을 지정해야 합니다/,
      );
    });
  });

  describe("없는 환경의 Redis 설정을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemorySecretsSpec({ main: { ...SECRET, environments: { stage: INSTANCE } } }),
        /memorySecrets\.main\.environments\.stage: 환경 이름은 dev, prod 중 하나여야 합니다/,
      );
    });
  });

  describe("환경끼리 같은 포트를 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemorySecretsSpec({ main: { ...SECRET, environments: { dev: INSTANCE, prod: INSTANCE } } }),
        /memorySecrets\.main\.environments: 환경마다 다른 포트를 지정해야 합니다/,
      );
    });
  });

  describe("포트를 지정하지 않으면", () => {
    it("오류가 발생한다.", () => {
      const withoutPort = { containerMemoryMb: INSTANCE.containerMemoryMb, redisConfig: INSTANCE.redisConfig };

      assert.throws(
        () => parseMemorySecretsSpec({ main: secretWithDev(withoutPort) }),
        /memorySecrets\.main\.environments\.dev\.port: 값을 지정해야 합니다/,
      );
    });
  });

  describe("1024보다 작은 포트를 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemorySecretsSpec({ main: secretWithDev({ ...INSTANCE, port: 80 }) }),
        /memorySecrets\.main\.environments\.dev\.port: 1024~65535 사이의 정수/,
      );
    });
  });

  describe("컨테이너 메모리가 Redis 최대 메모리의 2배보다 작으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemorySecretsSpec({ main: secretWithDev({ ...INSTANCE, containerMemoryMb: 199 }) }),
        /memorySecrets\.main\.environments\.dev\.containerMemoryMb: Redis 최대 메모리의 2배 이상이어야 합니다/,
      );
    });
  });

  describe("컨테이너 메모리가 Redis 최대 메모리의 정확히 2배이면", () => {
    it("그대로 읽는다.", () => {
      const secrets = parseMemorySecretsSpec({ main: secretWithDev({ ...INSTANCE, containerMemoryMb: 200 }) });

      assert.equal(secrets.main.environments.dev?.containerMemoryMb, 200);
    });
  });

  describe("Redis 최대 메모리를 지정하지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseMemorySecretsSpec({ main: secretWithDev({ ...INSTANCE, redisConfig: { appendonly: "yes" } }) }),
        /memorySecrets\.main\.environments\.dev\.redisConfig\.maxmemory: MB 단위로 지정해야 합니다/,
      );
    });
  });

  describe("Redis 최대 메모리를 MB가 아닌 단위로 지정하면", () => {
    it("오류가 발생한다.", () => {
      const redisConfig = { ...INSTANCE.redisConfig, maxmemory: "1gb" };

      assert.throws(
        () => parseMemorySecretsSpec({ main: secretWithDev({ ...INSTANCE, redisConfig }) }),
        /memorySecrets\.main\.environments\.dev\.redisConfig\.maxmemory: MB 단위로 지정해야 합니다/,
      );
    });
  });

  describe("지원하지 않는 메모리 정책을 지정하면", () => {
    it("오류가 발생한다.", () => {
      const redisConfig = { ...INSTANCE.redisConfig, "maxmemory-policy": "lru" };

      assert.throws(
        () => parseMemorySecretsSpec({ main: secretWithDev({ ...INSTANCE, redisConfig }) }),
        /memorySecrets\.main\.environments\.dev\.redisConfig\.maxmemory-policy: noeviction, volatile-lru/,
      );
    });
  });

  describe("접속 정보와 관련된 Redis 설정을 지정하면", () => {
    it("오류가 발생한다.", () => {
      const redisConfig = { ...INSTANCE.redisConfig, requirepass: "secret" };

      assert.throws(
        () => parseMemorySecretsSpec({ main: secretWithDev({ ...INSTANCE, redisConfig }) }),
        /memorySecrets\.main\.environments\.dev\.redisConfig\.requirepass: 접속 정보와 관련된 설정은 지정할 수 없습니다/,
      );
    });
  });

  describe("Redis 설정 값에 줄바꿈이 있으면", () => {
    it("오류가 발생한다.", () => {
      const redisConfig = { ...INSTANCE.redisConfig, appendonly: "yes\nport 6379" };

      assert.throws(
        () => parseMemorySecretsSpec({ main: secretWithDev({ ...INSTANCE, redisConfig }) }),
        /memorySecrets\.main\.environments\.dev\.redisConfig\.appendonly: 값을 한 줄 문자열로 지정해야 합니다/,
      );
    });
  });

  describe("메모리 저장소에 대응하는 비밀 설정이 없으면", () => {
    it("오류가 발생한다.", () => {
      const memories = parseMemoriesSpec({ main: MEMORY });

      assert.throws(
        () => validateMemorySecretsSpec({}, memories),
        /memorySecrets\.main: main 메모리 저장소의 비밀 설정을 지정해야 합니다/,
      );
    });
  });

  describe("없는 메모리 저장소의 비밀 설정을 지정하면", () => {
    it("오류가 발생한다.", () => {
      const memories = parseMemoriesSpec({ main: MEMORY });
      const secrets = parseMemorySecretsSpec({ main: SECRET, session: SECRET });

      assert.throws(
        () => validateMemorySecretsSpec(secrets, memories),
        /memorySecrets\.session: session 메모리 저장소가 없습니다/,
      );
    });
  });

  describe("메모리 저장소의 환경에 Redis 설정이 없으면", () => {
    it("오류가 발생한다.", () => {
      const memories = parseMemoriesSpec({ main: MEMORY });
      const secrets = parseMemorySecretsSpec({ main: { ...SECRET, environments: { dev: INSTANCE } } });

      assert.throws(
        () => validateMemorySecretsSpec(secrets, memories),
        /memorySecrets\.main\.environments\.prod: prod 환경의 Redis 설정을 지정해야 합니다/,
      );
    });
  });

  describe("메모리 저장소에 없는 환경의 Redis 설정을 지정하면", () => {
    it("오류가 발생한다.", () => {
      const memories = parseMemoriesSpec({ main: { ...MEMORY, environments: ["dev"] } });
      const secrets = parseMemorySecretsSpec({ main: SECRET });

      assert.throws(
        () => validateMemorySecretsSpec(secrets, memories),
        /memorySecrets\.main\.environments\.prod: main 메모리 저장소에 prod 환경이 없습니다/,
      );
    });
  });
});

describe("Redis 최대 메모리", () => {
  it("MB 단위 값을 숫자로 읽는다.", () => {
    assert.equal(redisMaxMemoryMb({ maxmemory: "100mb" }), 100);
  });
});

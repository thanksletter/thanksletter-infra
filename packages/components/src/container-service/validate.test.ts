import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCertificateSpec } from "../certificate";
import { parseRepositoriesSpec } from "../container-registry";
import { parseEnvironmentsSpec, validateEnvironmentsSpec } from "../environment";
import { parseLoadBalancersSpec, validateLoadBalancersSpec } from "../load-balancer";
import { parseNetworkSpec, validateNetworkSpec } from "../network";
import type { BucketsSpec } from "../storage";
import type { ServiceSpec } from "./spec";
import {
  coversHost,
  parseContainerPortsSpec,
  parseServicesSpec,
  type ServiceReferences,
  validateContainerPortsSpec,
  validateServiceBuckets,
  validateServicesSpec,
} from "./validate";

const DEV = {
  desiredCount: 1,
  hosts: ["dev.thanksletter.com"],
  listenerPriority: 100,
  bakeTimeMinutes: 5,
  buckets: [] as string[],
};

const SERVICE = {
  repository: "web",
  loadBalancer: "public",
  subnetGroup: "app",
  healthCheckPath: "/healthz",
  cpu: 256,
  memory: 512,
  environments: { dev: DEV },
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
      name: "app",
      egress: "nat",
      subnets: [
        { az: "ap-northeast-2a", cidr: "10.0.11.0/24" },
        { az: "ap-northeast-2c", cidr: "10.0.12.0/24" },
      ],
    },
  ],
});

validateNetworkSpec(NETWORK);

const CERTIFICATE = parseCertificateSpec({
  zoneName: "thanksletter.com",
  domainName: "thanksletter.com",
  subjectAlternativeNames: ["*.thanksletter.com"],
});

const LOAD_BALANCERS = parseLoadBalancersSpec({
  public: { scheme: "internet-facing", subnetGroup: "public", idleTimeout: 120 },
  internal: { scheme: "internal", subnetGroup: "app", idleTimeout: 120 },
});
validateLoadBalancersSpec(LOAD_BALANCERS, NETWORK);

const REPOSITORIES = parseRepositoriesSpec({
  web: { lifecycleRules: [{ tagStatus: "untagged", expireDays: 7 }] },
});

const ENVIRONMENTS = parseEnvironmentsSpec({
  dev: {
    dns: [
      {
        zoneName: "thanksletter.com",
        loadBalancer: "public",
        records: ["dev.thanksletter.com", "admin.thanksletter.com", "admin.dev.thanksletter.com"],
      },
      { zoneName: "thanksletter.com", loadBalancer: "public", records: ["api-dev.thanksletter.com"] },
    ],
  },
  prod: {},
});
validateEnvironmentsSpec(ENVIRONMENTS, LOAD_BALANCERS);

const REFERENCES: ServiceReferences = {
  network: NETWORK,
  certificate: CERTIFICATE,
  loadBalancers: LOAD_BALANCERS,
  repositories: REPOSITORIES,
  environments: ENVIRONMENTS,
};

const PARSED: ServiceSpec = {
  ...SERVICE,
  logRetentionDays: 7,
  deploymentStrategy: "rolling",
  bakeTimeMinutes: 5,
  secretVariables: [],
  environments: new Map([["dev", DEV]]),
  protect: false,
};

describe("컨테이너 서비스 설정", () => {
  describe("모든 값을 지정하면", () => {
    it("서비스 이름별로 지정한 설정을 읽는다.", () => {
      const services = parseServicesSpec({ web: { ...SERVICE, logRetentionDays: 14, protect: true } });

      assert.deepEqual(services, { web: { ...PARSED, logRetentionDays: 14, protect: true } });
    });
  });

  describe("로그 보관 기간과 삭제 보호를 지정하지 않으면", () => {
    it("보관 7일, 삭제 보호 비활성화를 사용한다.", () => {
      const services = parseServicesSpec({ web: SERVICE });

      assert.deepEqual(services, { web: PARSED });
    });
  });

  describe("블루/그린 배포와 비밀 환경 변수를 지정하면", () => {
    it("지정한 배포 방식과 변수 이름을 읽는다.", () => {
      const services = parseServicesSpec({
        web: { ...SERVICE, deploymentStrategy: "blueGreen", bakeTimeMinutes: 10, secretVariables: ["ENCRYPTION_SALT"] },
      });

      assert.deepEqual(services, {
        web: { ...PARSED, deploymentStrategy: "blueGreen", bakeTimeMinutes: 10, secretVariables: ["ENCRYPTION_SALT"] },
      });
    });
  });

  describe("지원하지 않는 배포 방식을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, deploymentStrategy: "canary" } }),
        /services\.web\.deploymentStrategy: rolling, blueGreen 중 하나여야 합니다/,
      );
    });
  });

  describe("비밀 환경 변수 이름이 대문자 형식이 아니면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, secretVariables: ["encryption-salt"] } }),
        /services\.web\.secretVariables\[0\]: encryption-salt 는 영문 대문자, 숫자, 밑줄로 된 환경 변수 이름이어야 합니다/,
      );
    });
  });

  describe("서비스가 직접 지정하는 환경 변수를 비밀 환경 변수로 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, secretVariables: ["PORT"] } }),
        /services\.web\.secretVariables\[0\]: PORT 는 서비스가 직접 지정하는 환경 변수입니다/,
      );
    });
  });

  describe("비밀 환경 변수가 중복되면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, secretVariables: ["ENCRYPTION_SALT", "ENCRYPTION_SALT"] } }),
        /services\.web\.secretVariables: 중복된 환경 변수가 있습니다/,
      );
    });
  });

  describe("환경의 작업 개수를 지정하지 않으면", () => {
    it("작업 1개를 사용한다.", () => {
      const services = parseServicesSpec({
        web: { ...SERVICE, environments: { dev: { hosts: DEV.hosts, listenerPriority: 100 } } },
      });

      assert.equal(services.web.environments.get("dev")?.desiredCount, 1);
    });
  });

  describe("환경의 버킷을 지정하면", () => {
    it("지정한 버킷 목록을 읽는다.", () => {
      const services = parseServicesSpec({
        web: { ...SERVICE, environments: { dev: { ...DEV, buckets: ["dev-note-photos"] } } },
      });

      assert.deepEqual(services.web.environments.get("dev")?.buckets, ["dev-note-photos"]);
    });
  });

  describe("서비스 버킷 검증", () => {
    const BUCKETS = { "dev-note-photos": {} } as unknown as BucketsSpec;
    const withBucket = (bucket: string) =>
      parseServicesSpec({ web: { ...SERVICE, environments: { dev: { ...DEV, buckets: [bucket] } } } });

    it("있는 버킷이면 통과한다.", () => {
      assert.doesNotThrow(() => validateServiceBuckets(withBucket("dev-note-photos"), BUCKETS));
    });

    it("없는 버킷이면 거부한다.", () => {
      assert.throws(
        () => validateServiceBuckets(withBucket("missing"), BUCKETS),
        /services\.web\.environments\.dev\.buckets: missing 버킷이 없습니다/,
      );
    });
  });

  describe("환경의 관찰 시간을 지정하지 않으면", () => {
    it("서비스의 관찰 시간을 사용한다.", () => {
      const services = parseServicesSpec({
        web: { ...SERVICE, bakeTimeMinutes: 7, environments: { dev: { hosts: DEV.hosts, listenerPriority: 100 } } },
      });

      assert.equal(services.web.environments.get("dev")?.bakeTimeMinutes, 7);
    });
  });

  describe("환경의 관찰 시간을 지정하면", () => {
    it("서비스의 관찰 시간 대신 환경의 관찰 시간을 사용한다.", () => {
      const services = parseServicesSpec({
        web: { ...SERVICE, bakeTimeMinutes: 5, environments: { dev: { ...DEV, bakeTimeMinutes: 1 } } },
      });

      assert.equal(services.web.environments.get("dev")?.bakeTimeMinutes, 1);
    });

    it("1440분을 넘으면 거부한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, environments: { dev: { ...DEV, bakeTimeMinutes: 1441 } } } }),
        /environments\.dev\.bakeTimeMinutes: 0~1440/,
      );
    });
  });

  describe("호스트에 대문자가 있으면", () => {
    it("소문자로 바꿔 읽는다.", () => {
      const services = parseServicesSpec({
        web: { ...SERVICE, environments: { dev: { ...DEV, hosts: ["Dev.Thanksletter.com"] } } },
      });

      assert.deepEqual(services.web.environments.get("dev")?.hosts, ["dev.thanksletter.com"]);
    });
  });

  describe("서비스가 하나도 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(() => parseServicesSpec({}), /services:/);
    });
  });

  describe("허용되지 않은 키를 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, image: "nginx" } }),
        /services\.web\.image: 허용되지 않은 설정 키/,
      );
    });
  });

  describe("필수 값을 지정하지 않으면", () => {
    for (const key of ["repository", "loadBalancer", "subnetGroup", "healthCheckPath", "cpu", "memory"]) {
      it(`${key}는 오류가 발생한다.`, () => {
        assert.throws(
          () => parseServicesSpec({ web: { ...SERVICE, [key]: undefined } }),
          new RegExp(`services\\.web\\.${key}: 값을 지정해야 합니다`),
        );
      });
    }
  });

  describe("Fargate가 지원하지 않는 CPU를 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, cpu: 300 } }),
        /services\.web\.cpu: 256, 512, 1024, 2048, 4096 중 하나/,
      );
    });
  });

  describe("CPU에 맞지 않는 메모리를 지정하면", () => {
    for (const [cpu, memory] of [
      [256, 1536],
      [256, 4096],
      [512, 512],
      [1024, 2500],
    ]) {
      it(`cpu ${cpu}, memory ${memory}는 오류가 발생한다.`, () => {
        assert.throws(
          () => parseServicesSpec({ web: { ...SERVICE, cpu, memory } }),
          new RegExp(`services\\.web\\.memory: cpu ${cpu} 에는 .+ 중 하나`),
        );
      });
    }
  });

  describe("CPU에 맞는 메모리를 지정하면", () => {
    for (const [cpu, memory] of [
      [256, 2048],
      [512, 4096],
      [4096, 30720],
    ]) {
      it(`cpu ${cpu}, memory ${memory}를 읽는다.`, () => {
        const services = parseServicesSpec({ web: { ...SERVICE, cpu, memory } });

        assert.deepEqual([services.web.cpu, services.web.memory], [cpu, memory]);
      });
    }
  });

  describe("CloudWatch가 지원하지 않는 로그 보관 기간을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, logRetentionDays: 10 } }),
        /services\.web\.logRetentionDays: 1, 3, 5, 7, 14/,
      );
    });
  });

  describe("환경이 하나도 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(() => parseServicesSpec({ web: { ...SERVICE, environments: {} } }), /services\.web\.environments:/);
    });
  });

  describe("dev, prod가 아닌 환경을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, environments: { stage: DEV } } }),
        /services\.web\.environments\.stage: 환경 이름은 dev, prod 중 하나/,
      );
    });
  });

  describe("환경의 리스너 우선순위를 지정하지 않으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, environments: { dev: { hosts: DEV.hosts } } } }),
        /services\.web\.environments\.dev\.listenerPriority: 값을 지정해야 합니다/,
      );
    });
  });

  describe("환경의 호스트가 하나도 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, environments: { dev: { ...DEV, hosts: [] } } } }),
        /services\.web\.environments\.dev\.hosts: 값이 1개 이상인 목록/,
      );
    });
  });

  describe("환경의 호스트가 3개를 넘으면", () => {
    it("오류가 발생한다.", () => {
      const hosts = ["a.thanksletter.com", "b.thanksletter.com", "c.thanksletter.com", "d.thanksletter.com"];

      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, environments: { dev: { ...DEV, hosts } } } }),
        /services\.web\.environments\.dev\.hosts: 리스너 규칙 하나에는 호스트를 3개까지/,
      );
    });
  });

  describe("환경의 호스트가 도메인 형식이 아니면", () => {
    for (const host of ["bad host.thanksletter.com", "-dev.thanksletter.com", "thanksletter", `${"a".repeat(64)}.thanksletter.com`]) {
      it(`${host}는 오류가 발생한다.`, () => {
        assert.throws(
          () => parseServicesSpec({ web: { ...SERVICE, environments: { dev: { ...DEV, hosts: [host] } } } }),
          /services\.web\.environments\.dev\.hosts: .+ 는 올바른 도메인이 아닙니다/,
        );
      });
    }
  });

  describe("환경의 작업 개수가 범위를 벗어나면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseServicesSpec({ web: { ...SERVICE, environments: { dev: { ...DEV, desiredCount: 11 } } } }),
        /services\.web\.environments\.dev\.desiredCount: 0~10 사이의 정수/,
      );
    });
  });
});

describe("인증서 도메인 포함 여부", () => {
  describe("인증서 도메인과 같으면", () => {
    it("포함한다.", () => {
      assert.equal(coversHost(CERTIFICATE, "thanksletter.com"), true);
    });
  });

  describe("와일드카드 바로 아래 한 단계 도메인이면", () => {
    it("포함한다.", () => {
      assert.equal(coversHost(CERTIFICATE, "dev.thanksletter.com"), true);
    });
  });

  describe("와일드카드 아래 두 단계 도메인이면", () => {
    it("포함하지 않는다.", () => {
      assert.equal(coversHost(CERTIFICATE, "admin.dev.thanksletter.com"), false);
    });
  });

  describe("다른 영역의 도메인이면", () => {
    it("포함하지 않는다.", () => {
      assert.equal(coversHost(CERTIFICATE, "dev.example.com"), false);
    });
  });
});

describe("컨테이너 서비스 참조 검증", () => {
  describe("참조하는 설정이 모두 있으면", () => {
    it("오류가 발생하지 않는다.", () => {
      assert.doesNotThrow(() => validateServicesSpec({ web: PARSED }, REFERENCES));
    });
  });

  describe("컨테이너 저장소가 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateServicesSpec({ web: { ...PARSED, repository: "api" } }, REFERENCES),
        /services\.web\.repository: api 컨테이너 저장소가 없습니다/,
      );
    });
  });

  describe("로드 밸런서가 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateServicesSpec({ web: { ...PARSED, loadBalancer: "admin" } }, REFERENCES),
        /services\.web\.loadBalancer: admin 로드 밸런서가 없습니다/,
      );
    });
  });

  describe("서브넷 그룹이 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateServicesSpec({ web: { ...PARSED, subnetGroup: "db" } }, REFERENCES),
        /services\.web\.subnetGroup: db 서브넷 그룹이 없습니다/,
      );
    });
  });

  describe("NAT를 사용하지 않는 서브넷 그룹을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateServicesSpec({ web: { ...PARSED, subnetGroup: "public" } }, REFERENCES),
        /services\.web\.subnetGroup: egress가 nat인 서브넷 그룹에만/,
      );
    });
  });

  describe("호스트가 인증서에 포함되지 않으면", () => {
    it("오류가 발생한다.", () => {
      const web: ServiceSpec = {
        ...PARSED,
        environments: new Map([["dev", { ...DEV, hosts: ["admin.dev.thanksletter.com"] }]]),
      };

      assert.throws(
        () => validateServicesSpec({ web }, REFERENCES),
        /services\.web\.environments\.dev\.hosts: admin\.dev\.thanksletter\.com 는 인증서에 포함되지 않은 도메인/,
      );
    });
  });

  describe("호스트가 해당 환경의 DNS 레코드가 아니면", () => {
    it("오류가 발생한다.", () => {
      const web: ServiceSpec = { ...PARSED, environments: new Map([["dev", { ...DEV, hosts: ["thanksletter.com"] }]]) };

      assert.throws(
        () => validateServicesSpec({ web }, REFERENCES),
        /services\.web\.environments\.dev\.hosts: thanksletter\.com 는 dev 환경의 DNS 레코드가 아닙니다/,
      );
    });
  });

  describe("호스트가 환경의 두 번째 DNS 설정에 있으면", () => {
    it("오류 없이 통과한다.", () => {
      const api: ServiceSpec = {
        ...PARSED,
        environments: new Map([["dev", { ...DEV, hosts: ["api-dev.thanksletter.com"], listenerPriority: 300 }]]),
      };

      assert.doesNotThrow(() => validateServicesSpec({ web: PARSED, api }, REFERENCES));
    });
  });

  describe("DNS가 없는 환경을 지정하면", () => {
    it("오류가 발생한다.", () => {
      const web: ServiceSpec = { ...PARSED, environments: new Map([["prod", DEV]]) };

      assert.throws(
        () => validateServicesSpec({ web }, REFERENCES),
        /services\.web\.environments\.prod\.hosts: dev\.thanksletter\.com 는 prod 환경의 DNS 레코드가 아닙니다/,
      );
    });
  });

  describe("호스트의 DNS 레코드가 다른 로드 밸런서를 가리키면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateServicesSpec({ web: { ...PARSED, loadBalancer: "internal" } }, REFERENCES),
        /services\.web\.environments\.dev\.hosts: dev\.thanksletter\.com 레코드는 public 로드 밸런서를 가리킵니다/,
      );
    });
  });

  describe("같은 로드 밸런서에서 리스너 우선순위가 겹치면", () => {
    it("오류가 발생한다.", () => {
      const admin: ServiceSpec = {
        ...PARSED,
        environments: new Map([["dev", { ...DEV, hosts: ["admin.thanksletter.com"] }]]),
      };

      assert.throws(
        () => validateServicesSpec({ web: PARSED, admin }, REFERENCES),
        /services\.admin\.environments\.dev\.listenerPriority: 100 우선순위는 web\.dev 에서 이미 사용합니다/,
      );
    });
  });

  describe("호스트가 다른 서비스와 겹치면", () => {
    it("오류가 발생한다.", () => {
      const admin: ServiceSpec = {
        ...PARSED,
        environments: new Map([["dev", { ...DEV, listenerPriority: 200 }]]),
      };

      assert.throws(
        () => validateServicesSpec({ web: PARSED, admin }, REFERENCES),
        /services\.admin\.environments\.dev\.hosts: dev\.thanksletter\.com 호스트는 web\.dev 에서 이미 사용합니다/,
      );
    });
  });
});

describe("컨테이너 포트 설정", () => {
  describe("서비스와 환경마다 포트를 지정하면", () => {
    it("환경별 포트를 읽는다.", () => {
      const ports = parseContainerPortsSpec({ web: { dev: 8081, prod: 8080 } });

      assert.deepEqual(ports, { web: new Map([["dev", 8081], ["prod", 8080]]) });
    });
  });

  describe("포트가 범위를 벗어나면", () => {
    for (const port of [0, 65536]) {
      it(`${port}는 오류가 발생한다.`, () => {
        assert.throws(
          () => parseContainerPortsSpec({ web: { dev: port } }),
          /containerPorts\.web\.dev: 1~65535 사이의 정수/,
        );
      });
    }
  });

  describe("dev, prod가 아닌 환경을 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => parseContainerPortsSpec({ web: { stage: 8081 } }),
        /containerPorts\.web\.stage: 환경 이름은 dev, prod 중 하나/,
      );
    });
  });

  describe("서비스가 하나도 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(() => parseContainerPortsSpec({}), /containerPorts:/);
    });
  });
});

describe("컨테이너 포트 참조 검증", () => {
  describe("서비스의 모든 환경에 포트가 있으면", () => {
    it("오류가 발생하지 않는다.", () => {
      assert.doesNotThrow(() => validateContainerPortsSpec({ web: new Map([["dev", 8081]]) }, { web: PARSED }));
    });
  });

  describe("서비스 환경의 포트가 없으면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateContainerPortsSpec({ web: new Map([["prod", 8080]]) }, { web: PARSED }),
        /containerPorts\.web\.dev: web 서비스의 dev 컨테이너 포트를 지정해야 합니다/,
      );
    });
  });

  describe("없는 서비스의 포트를 지정하면", () => {
    it("오류가 발생한다.", () => {
      assert.throws(
        () => validateContainerPortsSpec({ web: new Map([["dev", 8081]]), api: new Map([["dev", 8082]]) }, { web: PARSED }),
        /containerPorts\.api\.dev: api 서비스에 dev 환경이 없습니다/,
      );
    });
  });
});

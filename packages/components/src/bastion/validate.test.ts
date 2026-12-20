import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseDatabasesSpec } from "../database";
import { parseMemoriesSpec } from "../memory";
import { parseNetworkSpec, validateNetworkSpec } from "../network";
import { parseBastionsSpec, validateBastionsSpec } from "./validate";

const BASTION = {
  instanceType: "t4g.nano",
  subnetGroup: "api",
  az: "ap-northeast-2a",
  databases: ["main"],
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
  ],
});
validateNetworkSpec(NETWORK);

const DATABASES = parseDatabasesSpec({
  main: { engineVersion: "8.4", instanceClass: "db.t4g.micro", subnetGroup: "db" },
});

const MEMORIES = parseMemoriesSpec({
  main: { instanceType: "t4g.micro", subnetGroup: "db", az: "ap-northeast-2a", artifactBucket: "artifacts", environments: ["dev"] },
});

function validate(bastion: Record<string, unknown>): void {
  validateBastionsSpec(parseBastionsSpec({ db: bastion }), { network: NETWORK, databases: DATABASES, memories: MEMORIES });
}

describe("bastion 설정", () => {
  describe("필수 값만 지정하면", () => {
    it("디스크 8GB, 삭제 보호 해제를 기본값으로 사용한다.", () => {
      const bastions = parseBastionsSpec({ db: BASTION });

      assert.deepEqual(bastions.db, { ...BASTION, memories: [], volumeSize: 8, protect: false });
    });
  });

  it("ARM 인스턴스 유형이 아니면 거부한다.", () => {
    assert.throws(() => parseBastionsSpec({ db: { ...BASTION, instanceType: "t3.nano" } }), /ARM\(Graviton\)/);
  });

  it("데이터베이스와 메모리 저장소 중 접속할 대상이 없으면 거부한다.", () => {
    assert.throws(() => parseBastionsSpec({ db: { ...BASTION, databases: [] } }), /접속할 대상을 하나 이상/);
  });

  it("메모리 저장소만 지정해도 통과한다.", () => {
    assert.doesNotThrow(() => validate({ ...BASTION, databases: [], memories: ["main"] }));
  });

  it("없는 메모리 저장소면 거부한다.", () => {
    assert.throws(() => validate({ ...BASTION, memories: ["other"] }), /other 메모리 저장소가 없습니다/);
  });

  it("NAT를 사용하는 서브넷 그룹이면 통과한다.", () => {
    assert.doesNotThrow(() => validate(BASTION));
  });

  it("NAT를 사용하지 않는 서브넷 그룹이면 거부한다.", () => {
    assert.throws(() => validate({ ...BASTION, subnetGroup: "db" }), /egress가 nat인/);
  });

  it("없는 서브넷 그룹이면 거부한다.", () => {
    assert.throws(() => validate({ ...BASTION, subnetGroup: "cache" }), /cache 서브넷 그룹이 없습니다/);
  });

  it("서브넷 그룹에 없는 가용 영역이면 거부한다.", () => {
    assert.throws(() => validate({ ...BASTION, az: "ap-northeast-2b" }), /ap-northeast-2b 서브넷이 없습니다/);
  });

  it("없는 데이터베이스면 거부한다.", () => {
    assert.throws(() => validate({ ...BASTION, databases: ["other"] }), /other 데이터베이스가 없습니다/);
  });
});

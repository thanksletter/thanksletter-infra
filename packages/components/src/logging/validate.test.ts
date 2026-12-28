import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseLoggingsSpec } from "./validate";

const KAFKA = {
  instanceType: "t4g.medium",
  volumeSize: 20,
  heapMb: 1024,
  containerMemoryMb: 2560,
  partitions: 3,
  retentionHours: 72,
  retentionMbPerPartition: 512,
};
const ELK = {
  instanceType: "t4g.large",
  volumeSize: 50,
  elasticsearchHeapMb: 2048,
  elasticsearchMemoryMb: 3584,
  logstashHeapMb: 768,
  logstashMemoryMb: 1408,
  kibanaHeapMb: 1024,
  kibanaMemoryMb: 1536,
};
const LOGGING = {
  subnetGroup: "api",
  az: "ap-northeast-2a",
  clients: ["api"],
  environments: ["dev", "prod"],
  kafka: KAFKA,
  elk: ELK,
};

describe("로그 수집 설정 검증", () => {
  it("올바른 설정은 그대로 반환한다.", () => {
    assert.deepEqual(parseLoggingsSpec({ main: LOGGING }).main, { ...LOGGING, protect: false });
  });

  it("힙이 컨테이너 메모리보다 크면 오류가 발생한다.", () => {
    const elk = { ...ELK, kibanaHeapMb: 2048 };

    assert.throws(() => parseLoggingsSpec({ main: { ...LOGGING, elk } }), /kibanaHeapMb/);
  });

  it("토픽 보관 용량이 디스크의 70%를 초과하면 오류가 발생한다.", () => {
    const kafka = { ...KAFKA, retentionMbPerPartition: 4096 };

    assert.throws(() => parseLoggingsSpec({ main: { ...LOGGING, kafka } }), /70%/);
  });

  it("ARM 인스턴스 유형이 아니면 오류가 발생한다.", () => {
    const kafka = { ...KAFKA, instanceType: "t3.medium" };

    assert.throws(() => parseLoggingsSpec({ main: { ...LOGGING, kafka } }), /Graviton/);
  });

  it("지원하지 않는 환경이면 오류가 발생한다.", () => {
    assert.throws(() => parseLoggingsSpec({ main: { ...LOGGING, environments: ["qa"] } }), /environments/);
  });
});

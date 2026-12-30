import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseMonitoringsSpec } from "./validate";

const MONITORING = {
  subnetGroup: "api",
  az: "ap-northeast-2a",
  clients: ["api"],
  environments: ["prod"],
  logging: "main",
  instanceType: "t4g.small",
  volumeSize: 20,
  retentionDays: 15,
  retentionSizeGb: 10,
  prometheusMemoryMb: 768,
  grafanaMemoryMb: 512,
};

describe("모니터링 설정 검증", () => {
  it("올바른 설정은 그대로 반환한다.", () => {
    assert.deepEqual(parseMonitoringsSpec({ main: MONITORING }).main, { ...MONITORING, protect: false });
  });

  it("지표 보관 용량이 디스크의 60%를 초과하면 오류가 발생한다.", () => {
    assert.throws(() => parseMonitoringsSpec({ main: { ...MONITORING, retentionSizeGb: 13 } }), /60%/);
  });

  it("ARM 인스턴스 유형이 아니면 오류가 발생한다.", () => {
    assert.throws(() => parseMonitoringsSpec({ main: { ...MONITORING, instanceType: "t3.small" } }), /Graviton/);
  });
});

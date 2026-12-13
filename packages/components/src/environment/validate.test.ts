import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LoadBalancersSpec } from "../load-balancer";
import { parseEnvironmentsSpec, validateEnvironmentsSpec } from "./validate";

const DNS = {
  zoneName: "thanksletter.com",
  loadBalancer: "public",
  records: ["dev.thanksletter.com"],
};

const LOAD_BALANCERS: LoadBalancersSpec = {
  public: { scheme: "internet-facing", subnetGroup: "public", idleTimeout: 60, protect: false },
};

describe("환경 설정 검사", () => {
  it("환경마다 설정을 읽는다.", () => {
    const specs = parseEnvironmentsSpec({ dev: { dns: DNS }, prod: {} });

    assert.deepEqual(specs.get("dev"), { dns: DNS });
    assert.deepEqual(specs.get("prod"), { dns: null });
  });

  it("환경이 하나도 없으면 오류가 발생한다.", () => {
    assert.throws(() => parseEnvironmentsSpec({}), /environments:/);
  });

  it("dev, prod 가 아닌 환경 이름이면 오류가 발생한다.", () => {
    assert.throws(() => parseEnvironmentsSpec({ stage: {} }), /environments\.stage/);
  });

  it("모르는 키가 있으면 오류가 발생한다.", () => {
    assert.throws(() => parseEnvironmentsSpec({ dev: { ecs: {} } }), /environments\.dev\.ecs/);
  });

  it("DNS 설정이 잘못되면 환경 경로와 함께 오류가 발생한다.", () => {
    assert.throws(
      () => parseEnvironmentsSpec({ dev: { dns: { ...DNS, records: [] } } }),
      /environments\.dev\.dns\.records/,
    );
  });
});

describe("환경과 로드 밸런서 검사", () => {
  it("있는 로드 밸런서를 가리키면 통과한다.", () => {
    assert.doesNotThrow(() =>
      validateEnvironmentsSpec(parseEnvironmentsSpec({ dev: { dns: DNS } }), LOAD_BALANCERS),
    );
  });

  it("없는 로드 밸런서를 가리키면 오류가 발생한다.", () => {
    const specs = parseEnvironmentsSpec({ dev: { dns: { ...DNS, loadBalancer: "internal" } } });

    assert.throws(
      () => validateEnvironmentsSpec(specs, LOAD_BALANCERS),
      /environments\.dev\.dns\.loadBalancer: internal/,
    );
  });
});

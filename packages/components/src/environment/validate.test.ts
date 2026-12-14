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
  public: { scheme: "internet-facing", ingress: "internet", subnetGroup: "public", idleTimeout: 60, protect: false },
};

describe("환경 설정 검증", () => {
  it("환경마다 설정을 읽는다.", () => {
    const specs = parseEnvironmentsSpec({ dev: { dns: [DNS] }, prod: {} });

    assert.deepEqual(specs.get("dev"), { dns: [{ ...DNS, distribution: null, redirects: [] }] });
    assert.deepEqual(specs.get("prod"), { dns: [] });
  });

  it("환경이 하나도 없으면 오류가 발생한다.", () => {
    assert.throws(() => parseEnvironmentsSpec({}), /environments:/);
  });

  it("dev, prod 가 아닌 환경 이름이면 오류가 발생한다.", () => {
    assert.throws(() => parseEnvironmentsSpec({ stage: {} }), /environments\.stage/);
  });

  it("DNS 설정을 목록이 아닌 값으로 지정하면 오류가 발생한다.", () => {
    assert.throws(() => parseEnvironmentsSpec({ dev: { dns: DNS } }), /environments\.dev\.dns: DNS 설정 목록을 지정해야 합니다/);
  });

  it("허용되지 않은 설정 키가 있으면 오류가 발생한다.", () => {
    assert.throws(() => parseEnvironmentsSpec({ dev: { ecs: {} } }), /environments\.dev\.ecs/);
  });

  it("DNS 설정이 잘못되면 환경 경로와 함께 오류가 발생한다.", () => {
    assert.throws(
      () => parseEnvironmentsSpec({ dev: { dns: [{ ...DNS, records: [] }] } }),
      /environments\.dev\.dns\[0\]\.records/,
    );
  });
});

describe("환경과 로드 밸런서 검증", () => {
  it("정의된 로드 밸런서를 참조하면 검증을 통과한다.", () => {
    assert.doesNotThrow(() =>
      validateEnvironmentsSpec(parseEnvironmentsSpec({ dev: { dns: [DNS] } }), LOAD_BALANCERS),
    );
  });

  it("정의되지 않은 로드 밸런서를 참조하면 오류가 발생한다.", () => {
    const specs = parseEnvironmentsSpec({ dev: { dns: [{ ...DNS, loadBalancer: "internal" }] } });

    assert.throws(
      () => validateEnvironmentsSpec(specs, LOAD_BALANCERS),
      /environments\.dev\.dns\[0\]\.loadBalancer: internal/,
    );
  });

  it("다른 환경에서 같은 레코드를 사용하면 오류가 발생한다.", () => {
    const specs = parseEnvironmentsSpec({ dev: { dns: [DNS] }, prod: { dns: [DNS] } });

    assert.throws(
      () => validateEnvironmentsSpec(specs, LOAD_BALANCERS),
      /environments\.prod\.dns\[0\]\.records: dev\.thanksletter\.com 레코드는 dev 환경에서 이미 사용합니다/,
    );
  });

  it("대소문자만 다른 레코드도 동일한 레코드로 처리한다.", () => {
    const specs = parseEnvironmentsSpec({
      dev: { dns: [DNS] },
      prod: { dns: [{ ...DNS, records: ["DEV.thanksletter.com"] }] },
    });

    assert.throws(() => validateEnvironmentsSpec(specs, LOAD_BALANCERS), /dev 환경에서 이미 사용합니다/);
  });

  it("다른 환경의 레코드를 리디렉션 도메인으로 사용하면 오류가 발생한다.", () => {
    const specs = parseEnvironmentsSpec({
      dev: { dns: [DNS] },
      prod: { dns: [{ ...DNS, distribution: "web", records: ["thanksletter.com"], redirects: ["dev.thanksletter.com"] }] },
    });

    assert.throws(
      () => validateEnvironmentsSpec(specs, LOAD_BALANCERS),
      /environments\.prod\.dns\[0\]\.redirects: dev\.thanksletter\.com 레코드는 dev 환경에서 이미 사용합니다/,
    );
  });

  it("환경마다 다른 레코드를 사용하면 검증을 통과한다.", () => {
    const specs = parseEnvironmentsSpec({
      dev: { dns: [DNS] },
      prod: { dns: [{ ...DNS, records: ["thanksletter.com", "www.thanksletter.com"] }] },
    });

    assert.doesNotThrow(() => validateEnvironmentsSpec(specs, LOAD_BALANCERS));
  });

  it("같은 환경의 다른 DNS 설정에서 같은 레코드를 사용하면 오류가 발생한다.", () => {
    const specs = parseEnvironmentsSpec({ dev: { dns: [DNS, DNS] } });

    assert.throws(
      () => validateEnvironmentsSpec(specs, LOAD_BALANCERS),
      /environments\.dev\.dns\[1\]\.records: dev\.thanksletter\.com 레코드는 dev 환경에서 이미 사용합니다/,
    );
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseDnsSpec } from "./validate";

describe("DNS 설정 검증", () => {
  it("영역에 속한 도메인을 소문자로 변환한다.", () => {
    const spec = parseDnsSpec({
      zoneName: "Thanksletter.com",
      loadBalancer: "public",
      records: ["DEV.thanksletter.com", "thanksletter.com"],
    });

    assert.deepEqual(spec, {
      zoneName: "thanksletter.com",
      loadBalancer: "public",
      distribution: null,
      records: ["dev.thanksletter.com", "thanksletter.com"],
    });
  });

  it("배포를 지정하면 배포 이름을 읽는다.", () => {
    const spec = parseDnsSpec({
      zoneName: "thanksletter.com",
      loadBalancer: "public",
      distribution: "web",
      records: ["dev.thanksletter.com"],
    });

    assert.equal(spec.distribution, "web");
  });

  it("영역 밖의 도메인이면 오류가 발생한다.", () => {
    assert.throws(
      () => parseDnsSpec({ zoneName: "thanksletter.com", loadBalancer: "public", records: ["devthanksletter.com"] }),
      /devthanksletter\.com/,
    );
  });

  it("와일드카드 도메인이면 오류가 발생한다.", () => {
    assert.throws(
      () => parseDnsSpec({ zoneName: "thanksletter.com", loadBalancer: "public", records: ["*.thanksletter.com"] }),
      /와일드카드/,
    );
  });

  it("도메인이 중복되면 오류가 발생한다.", () => {
    assert.throws(
      () =>
        parseDnsSpec({
          zoneName: "thanksletter.com",
          loadBalancer: "public",
          records: ["dev.thanksletter.com", "Dev.thanksletter.com"],
        }),
      /중복/,
    );
  });

  it("요소가 누락된 레코드 목록이면 설정 오류가 발생한다.", () => {
    assert.throws(
      () => parseDnsSpec({ zoneName: "thanksletter.com", loadBalancer: "public", records: new Array(1) }),
      /dns\.records\[0\]/,
    );
  });

  it("참조할 로드 밸런서를 지정하지 않으면 오류가 발생한다.", () => {
    assert.throws(
      () => parseDnsSpec({ zoneName: "thanksletter.com", records: ["dev.thanksletter.com"] }),
      /dns\.loadBalancer/,
    );
  });

  it("레코드 목록이 비어 있으면 오류가 발생한다.", () => {
    assert.throws(() => parseDnsSpec({ zoneName: "thanksletter.com", loadBalancer: "public", records: [] }), /dns\.records/);
  });

  it("허용되지 않은 설정 키가 있으면 오류가 발생한다.", () => {
    assert.throws(
      () => parseDnsSpec({ zoneName: "thanksletter.com", loadBalancer: "public", records: ["dev.thanksletter.com"], ttl: 60 }),
      /dns\.ttl/,
    );
  });
});

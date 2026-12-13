import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCertificateSpec, validationDomain } from "./validate";

describe("인증서 설정 검증", () => {
  it("영역에 속한 도메인과 와일드카드 도메인을 허용한다.", () => {
    const spec = parseCertificateSpec({
      zoneName: "thanksletter.com",
      domainName: "thanksletter.com",
      subjectAlternativeNames: ["*.thanksletter.com"],
    });

    assert.deepEqual(spec, {
      zoneName: "thanksletter.com",
      domainName: "thanksletter.com",
      subjectAlternativeNames: ["*.thanksletter.com"],
      protect: false,
    });
  });

  it("추가 도메인을 지정하지 않으면 빈 목록으로 처리한다.", () => {
    const spec = parseCertificateSpec({ zoneName: "thanksletter.com", domainName: "thanksletter.com" });

    assert.deepEqual(spec.subjectAlternativeNames, []);
  });

  it("영역 밖의 도메인이면 오류가 발생한다.", () => {
    assert.throws(
      () => parseCertificateSpec({ zoneName: "thanksletter.com", domainName: "api.other.com" }),
      /api\.other\.com/,
    );
  });

  it("영역 이름으로 끝나기만 하는 다른 도메인이면 오류가 발생한다.", () => {
    assert.throws(
      () => parseCertificateSpec({ zoneName: "thanksletter.com", domainName: "fakethanksletter.com" }),
      /fakethanksletter\.com/,
    );
  });

  it("허용되지 않은 설정 키가 있으면 오류가 발생한다.", () => {
    assert.throws(
      () =>
        parseCertificateSpec({
          zoneName: "thanksletter.com",
          domainName: "thanksletter.com",
          domain: "thanksletter.com",
        }),
      /certificate\.domain/,
    );
  });

  it("대문자로 지정한 도메인은 소문자로 변환한다.", () => {
    const spec = parseCertificateSpec({
      zoneName: "Thanksletter.com",
      domainName: "THANKSLETTER.COM",
      subjectAlternativeNames: ["*.Thanksletter.com"],
    });

    assert.deepEqual(spec, {
      zoneName: "thanksletter.com",
      domainName: "thanksletter.com",
      subjectAlternativeNames: ["*.thanksletter.com"],
      protect: false,
    });
  });

  it("요소가 누락된 도메인 목록이면 설정 오류가 발생한다.", () => {
    assert.throws(
      () =>
        parseCertificateSpec({
          zoneName: "thanksletter.com",
          domainName: "thanksletter.com",
          subjectAlternativeNames: new Array(1),
        }),
      /certificate\.subjectAlternativeNames\[0\]/,
    );
  });

  it("삭제 보호 설정을 읽는다.", () => {
    const spec = parseCertificateSpec({
      zoneName: "thanksletter.com",
      domainName: "thanksletter.com",
      protect: true,
    });

    assert.equal(spec.protect, true);
  });

  it("삭제 보호 값이 true, false 가 아니면 오류가 발생한다.", () => {
    assert.throws(
      () =>
        parseCertificateSpec({
          zoneName: "thanksletter.com",
          domainName: "thanksletter.com",
          protect: "yes",
        }),
      /certificate\.protect/,
    );
  });

  it("도메인 값이 비어 있으면 오류가 발생한다.", () => {
    assert.throws(
      () => parseCertificateSpec({ zoneName: "thanksletter.com", domainName: "" }),
      /certificate\.domainName/,
    );
  });
});

describe("검증 도메인", () => {
  it("와일드카드 도메인은 상위 도메인으로 검증한다.", () => {
    assert.equal(validationDomain("*.thanksletter.com"), "thanksletter.com");
  });

  it("일반 도메인은 그대로 검증한다.", () => {
    assert.equal(validationDomain("api.thanksletter.com"), "api.thanksletter.com");
  });
});

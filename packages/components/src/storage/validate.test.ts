import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBucketsSpec } from "./validate";

describe("S3 버킷 설정 검증", () => {
  it("버킷 이름별로 지정한 설정을 읽는다.", () => {
    assert.deepEqual(
      parseBucketsSpec({
        "pulumi-state": {
          versioning: false,
          noncurrentVersions: { expireDays: 60, keep: 5 },
          protect: true,
          retainOnDelete: true,
        },
      }),
      {
        "pulumi-state": {
          versioning: false,
          noncurrentVersions: { expireDays: 60, keep: 5 },
          cors: null,
          protect: true,
          retainOnDelete: true,
        },
      },
    );
  });

  it("값을 지정하지 않으면 기본값을 사용한다.", () => {
    assert.deepEqual(parseBucketsSpec({ uploads: {} }), {
      uploads: {
        versioning: true,
        noncurrentVersions: { expireDays: 30, keep: 10 },
        cors: null,
        protect: false,
        retainOnDelete: false,
      },
    });
  });

  it("이전 버전 설정의 일부만 지정하면 나머지는 기본값으로 처리한다.", () => {
    assert.deepEqual(
      parseBucketsSpec({ uploads: { noncurrentVersions: { keep: 3 } } }).uploads.noncurrentVersions,
      { expireDays: 30, keep: 3 },
    );
  });

  it("이전 버전 보관 일수가 1~3650 범위를 벗어나면 오류가 발생한다.", () => {
    for (const expireDays of [0, 3651, 1.5, "30"]) {
      assert.throws(
        () => parseBucketsSpec({ uploads: { noncurrentVersions: { expireDays } } }),
        /buckets\.uploads\.noncurrentVersions\.expireDays: 1~3650/,
      );
    }
  });

  it("유지할 이전 버전 개수가 1~100 범위를 벗어나면 오류가 발생한다.", () => {
    for (const keep of [0, 101]) {
      assert.throws(
        () => parseBucketsSpec({ uploads: { noncurrentVersions: { keep } } }),
        /buckets\.uploads\.noncurrentVersions\.keep: 1~100/,
      );
    }
  });

  it("이전 버전 설정 형식이 올바르지 않으면 오류가 발생한다.", () => {
    assert.throws(
      () => parseBucketsSpec({ uploads: { noncurrentVersions: 30 } }),
      /buckets\.uploads\.noncurrentVersions: 키: 값 형태/,
    );
    assert.throws(
      () => parseBucketsSpec({ uploads: { noncurrentVersions: { days: 30 } } }),
      /buckets\.uploads\.noncurrentVersions\.days: 허용되지 않은 설정 키/,
    );
  });

  it("버킷이 하나도 없으면 오류가 발생한다.", () => {
    assert.throws(() => parseBucketsSpec({}), /buckets:/);
  });

  it("이름에 대문자나 밑줄이 있으면 오류가 발생한다.", () => {
    assert.throws(() => parseBucketsSpec({ Pulumi_State: {} }), /buckets\.Pulumi_State/);
  });

  it("이름이 50자를 넘으면 오류가 발생한다.", () => {
    assert.doesNotThrow(() => parseBucketsSpec({ ["a".repeat(50)]: {} }));
    assert.throws(() => parseBucketsSpec({ ["a".repeat(51)]: {} }), /50자 이하/);
  });

  it("이름이 S3 예약 접미사로 끝나면 오류가 발생한다.", () => {
    assert.throws(() => parseBucketsSpec({ "logs-s3alias": {} }), /-s3alias로 끝날 수 없습니다/);
  });

  it("설정 값이 true, false가 아니면 오류가 발생한다.", () => {
    for (const key of ["versioning", "protect", "retainOnDelete"]) {
      assert.throws(
        () => parseBucketsSpec({ uploads: { [key]: "yes" } }),
        new RegExp(`buckets\\.uploads\\.${key}`),
      );
    }
  });

  it("허용되지 않은 설정 키가 있으면 오류가 발생한다.", () => {
    assert.throws(() => parseBucketsSpec({ uploads: { acl: "private" } }), /buckets\.uploads\.acl/);
  });

  describe("CORS 설정", () => {
    const CORS = {
      allowedOrigins: ["https://app.example.com"],
      allowedMethods: ["GET", "PUT"],
      allowedHeaders: ["Content-Type"],
    };

    describe("최대 캐시 시간을 지정하지 않으면", () => {
      it("3000초를 사용한다.", () => {
        const buckets = parseBucketsSpec({ uploads: { cors: CORS } });

        assert.equal(buckets.uploads.cors?.maxAgeSeconds, 3000);
      });
    });

    describe("출처가 https 주소가 아니면", () => {
      it("오류가 발생한다.", () => {
        assert.throws(
          () => parseBucketsSpec({ uploads: { cors: { ...CORS, allowedOrigins: ["http://app.example.com"] } } }),
          /buckets\.uploads\.cors\.allowedOrigins\[0\]: http:\/\/app\.example\.com 는 경로 없는 https 주소여야 합니다/,
        );
      });
    });

    describe("출처에 경로가 있으면", () => {
      it("오류가 발생한다.", () => {
        assert.throws(
          () => parseBucketsSpec({ uploads: { cors: { ...CORS, allowedOrigins: ["https://app.example.com/"] } } }),
          /buckets\.uploads\.cors\.allowedOrigins\[0\]/,
        );
      });
    });

    describe("허용하지 않는 메서드를 지정하면", () => {
      it("오류가 발생한다.", () => {
        assert.throws(
          () => parseBucketsSpec({ uploads: { cors: { ...CORS, allowedMethods: ["DELETE"] } } }),
          /buckets\.uploads\.cors\.allowedMethods\[0\]: GET, HEAD, PUT 중 하나여야 합니다/,
        );
      });
    });

    describe("헤더 이름이 올바르지 않으면", () => {
      it("오류가 발생한다.", () => {
        assert.throws(
          () => parseBucketsSpec({ uploads: { cors: { ...CORS, allowedHeaders: ["Content Type"] } } }),
          /buckets\.uploads\.cors\.allowedHeaders\[0\]: Content Type 는 올바른 헤더 이름이 아닙니다/,
        );
      });
    });
  });
});

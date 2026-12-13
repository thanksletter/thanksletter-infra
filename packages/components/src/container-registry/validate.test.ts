import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseRepositoriesSpec } from "./validate";

const RULES = [
  { tagPrefixes: ["prod-"], keep: 30 },
  { tagStatus: "untagged", expireDays: 7 },
];

function parseRules(lifecycleRules: unknown[]) {
  return parseRepositoriesSpec({ web: { lifecycleRules } });
}

describe("컨테이너 저장소 설정 검증", () => {
  it("이름마다 설정을 읽는다.", () => {
    const specs = parseRepositoriesSpec({
      web: { imageTagMutability: "MUTABLE", scanOnPush: false, lifecycleRules: RULES, protect: true },
    });

    assert.deepEqual(specs, {
      web: {
        imageTagMutability: "MUTABLE",
        scanOnPush: false,
        lifecycleRules: [
          { tagStatus: "tagged", tagPrefixes: ["prod-"], count: { countType: "imageCountMoreThan", countNumber: 30 } },
          { tagStatus: "untagged", count: { countType: "sinceImagePushed", countUnit: "days", countNumber: 7 } },
        ],
        protect: true,
      },
    });
  });

  it("값을 지정하지 않으면 태그 변경 금지, 푸시 시 검사, 삭제 보호 비활성화로 처리한다.", () => {
    const web = parseRules(RULES).web;

    assert.equal(web.imageTagMutability, "IMMUTABLE");
    assert.equal(web.scanOnPush, true);
    assert.equal(web.protect, false);
  });

  it("저장소가 하나도 없으면 오류가 발생한다.", () => {
    assert.throws(() => parseRepositoriesSpec({}), /repositories:/);
  });

  it("이름에 대문자나 밑줄이 있으면 오류가 발생한다.", () => {
    assert.throws(
      () => parseRepositoriesSpec({ Web_1: { lifecycleRules: RULES } }),
      /repositories\.Web_1/,
    );
  });

  it("태그 변경 설정이 정해진 값이 아니면 오류가 발생한다.", () => {
    assert.throws(
      () => parseRepositoriesSpec({ web: { imageTagMutability: "immutable", lifecycleRules: RULES } }),
      /repositories\.web\.imageTagMutability/,
    );
  });

  it("검사와 삭제 보호 값이 true, false가 아니면 오류가 발생한다.", () => {
    assert.throws(
      () => parseRepositoriesSpec({ web: { scanOnPush: "yes", lifecycleRules: RULES } }),
      /repositories\.web\.scanOnPush/,
    );
    assert.throws(
      () => parseRepositoriesSpec({ web: { protect: "yes", lifecycleRules: RULES } }),
      /repositories\.web\.protect/,
    );
  });

  it("허용되지 않은 설정 키가 있으면 오류가 발생한다.", () => {
    assert.throws(
      () => parseRepositoriesSpec({ web: { tags: {}, lifecycleRules: RULES } }),
      /repositories\.web\.tags/,
    );
  });
});

describe("수명 주기 규칙 검증", () => {
  it("규칙이 없으면 오류가 발생한다.", () => {
    assert.throws(() => parseRepositoriesSpec({ web: {} }), /repositories\.web\.lifecycleRules/);
    assert.throws(() => parseRules([]), /repositories\.web\.lifecycleRules/);
  });

  it("태그 접두사를 지정하면 태그가 있는 이미지 규칙으로 처리한다.", () => {
    assert.equal(parseRules([{ tagPrefixes: ["dev-"], keep: 20 }]).web.lifecycleRules[0].tagStatus, "tagged");
  });

  it("보관 개수와 보관 기간을 모두 지정하거나 모두 생략하면 오류가 발생한다.", () => {
    assert.throws(
      () => parseRules([{ tagPrefixes: ["dev-"], keep: 20, expireDays: 7 }]),
      /lifecycleRules\[0\]\.keep: keep 와 expireDays 중 하나만/,
    );
    assert.throws(() => parseRules([{ tagPrefixes: ["dev-"] }]), /lifecycleRules\[0\]\.keep/);
  });

  it("개수나 기간이 범위를 벗어나면 오류가 발생한다.", () => {
    for (const keep of [0, 1001, 1.5, "20"]) {
      assert.throws(() => parseRules([{ tagPrefixes: ["dev-"], keep }]), /lifecycleRules\[0\]\.keep/);
    }
    for (const expireDays of [0, 3651]) {
      assert.throws(
        () => parseRules([{ tagStatus: "untagged", expireDays }]),
        /lifecycleRules\[0\]\.expireDays/,
      );
    }
  });

  it("태그 상태가 없거나 정해진 값이 아니면 오류가 발생한다.", () => {
    assert.throws(() => parseRules([{ keep: 20 }]), /lifecycleRules\[0\]\.tagStatus/);
    assert.throws(() => parseRules([{ tagStatus: "all", keep: 20 }]), /lifecycleRules\[0\]\.tagStatus/);
  });

  it("tagged 규칙에 접두사가 없으면 오류가 발생한다.", () => {
    assert.throws(
      () => parseRules([{ tagStatus: "tagged", keep: 20 }]),
      /lifecycleRules\[0\]\.tagPrefixes: tagged 규칙에는/,
    );
  });

  it("tagged가 아닌 규칙에 접두사를 지정하면 오류가 발생한다.", () => {
    assert.throws(
      () => parseRules([{ tagStatus: "untagged", tagPrefixes: ["dev-"], expireDays: 7 }]),
      /lifecycleRules\[0\]\.tagPrefixes: 태그 접두사는/,
    );
  });

  it("접두사가 비어 있거나 *가 포함되면 오류가 발생한다.", () => {
    assert.throws(() => parseRules([{ tagPrefixes: [], keep: 20 }]), /lifecycleRules\[0\]\.tagPrefixes/);
    assert.throws(() => parseRules([{ tagPrefixes: ["dev-*"], keep: 20 }]), /dev-\* 태그 접두사에는 \*를 사용할 수 없습니다/);
  });

  it("any 규칙이 마지막이 아니면 오류가 발생한다.", () => {
    assert.throws(
      () => parseRules([{ tagStatus: "any", keep: 100 }, { tagPrefixes: ["dev-"], keep: 20 }]),
      /lifecycleRules\[0\]: any 규칙은 맨 마지막에만 배치할 수 있습니다/,
    );
    assert.doesNotThrow(() => parseRules([{ tagPrefixes: ["dev-"], keep: 20 }, { tagStatus: "any", keep: 100 }]));
  });

  it("규칙이 객체가 아니거나 허용되지 않은 설정 키가 있으면 오류가 발생한다.", () => {
    assert.throws(() => parseRules(["keep-20"]), /lifecycleRules\[0\]/);
    assert.throws(
      () => parseRules([{ tagPrefixes: ["dev-"], keep: 20, tagPatterns: ["dev-*"] }]),
      /lifecycleRules\[0\]\.tagPatterns/,
    );
  });
});

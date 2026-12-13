import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigErrors, FieldReader, readNamedEntries, readStringAt } from "./validation";

const KEYS = ["name", "flag", "count", "mode", "items", "note"];
const MODES = ["a", "b"] as const;

function read(value: unknown): { reader: FieldReader; errors: ConfigErrors } {
  const errors = new ConfigErrors();
  const reader = FieldReader.of(value, "root", KEYS, errors);
  if (reader === null) {
    throw new Error("객체가 아닙니다.");
  }
  return { reader, errors };
}

describe("설정 값 읽기", () => {
  it("객체가 아니면 읽지 않고 오류를 남긴다.", () => {
    for (const value of [null, [], "text", 1]) {
      const errors = new ConfigErrors();

      assert.equal(FieldReader.of(value, "root", KEYS, errors), null);
      assert.equal(errors.ok, false);
    }
  });

  it("모르는 키를 오류로 남긴다.", () => {
    const { errors } = read({ unknownKey: 1 });

    assert.throws(() => errors.throwIfAny("설정"), /root\.unknownKey/);
  });

  it("값이 맞으면 고정된 타입으로 돌려준다.", () => {
    const { reader, errors } = read({ name: "x", flag: true, count: 3, mode: "b", items: ["p", "q"] });

    assert.equal(reader.string("name"), "x");
    assert.equal(reader.boolean("flag", false), true);
    assert.equal(reader.integer("count", { min: 1, max: 5, fallback: 1 }), 3);
    assert.equal(reader.oneOf("mode", MODES), "b");
    assert.deepEqual(reader.stringList("items", 1), ["p", "q"]);
    assert.equal(errors.ok, true);
  });

  it("선택 값을 적지 않으면 기본값이나 null 을 돌려준다.", () => {
    const { reader, errors } = read({ note: null });

    assert.equal(reader.boolean("flag", false), false);
    assert.equal(reader.integer("count", { min: 1, max: 5, fallback: 1 }), 1);
    assert.equal(reader.optionalString("note"), null);
    assert.deepEqual(reader.stringList("items", 0), []);
    assert.equal(errors.ok, true);
  });

  it("값이 틀리면 키마다 오류를 남긴다.", () => {
    const { reader, errors } = read({ name: "", flag: "yes", count: 9, mode: "c", items: ["p", 1] });

    reader.string("name");
    reader.boolean("flag", false);
    reader.integer("count", { min: 1, max: 5, fallback: 1 });
    reader.oneOf("mode", MODES);
    reader.stringList("items", 1);

    assert.throws(
      () => errors.throwIfAny("설정"),
      (error: Error) =>
        ["root.name", "root.flag", "root.count", "root.mode", "root.items[1]"].every((path) =>
          error.message.includes(path),
        ),
    );
  });

  it("빈 칸이 있는 목록도 칸마다 검사한다.", () => {
    const { reader, errors } = read({ items: new Array(2) });

    assert.deepEqual(reader.stringList("items", 1), []);
    assert.throws(() => errors.throwIfAny("설정"), /root\.items\[0\][\s\S]*root\.items\[1\]/);
  });
});

describe("이름 붙은 묶음 읽기", () => {
  it("이름과 설정을 차례로 돌려준다.", () => {
    const errors = new ConfigErrors();

    assert.deepEqual(readNamedEntries({ public: 1, "internal-api": 2 }, "root", errors), [
      ["public", 1],
      ["internal-api", 2],
    ]);
    assert.equal(errors.ok, true);
  });

  it("비어 있거나 객체가 아니면 오류를 남긴다.", () => {
    for (const value of [{}, [], null, "public"]) {
      const errors = new ConfigErrors();

      assert.deepEqual(readNamedEntries(value, "root", errors), []);
      assert.equal(errors.ok, false);
    }
  });
});

describe("중첩된 문자열 찾기", () => {
  const value = { public: { dnsName: "lb.example.com", port: 443, empty: "" } };

  it("경로를 따라 문자열을 찾는다.", () => {
    assert.equal(readStringAt(value, ["public", "dnsName"]), "lb.example.com");
  });

  it("경로가 없거나 문자열이 아니면 null 을 돌려준다.", () => {
    assert.equal(readStringAt(value, ["internal", "dnsName"]), null);
    assert.equal(readStringAt(value, ["public", "port"]), null);
    assert.equal(readStringAt(value, ["public", "empty"]), null);
    assert.equal(readStringAt("text", ["public"]), null);
  });
});

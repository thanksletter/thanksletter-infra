import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigErrors, FieldReader, readNamedEntries } from "./validation";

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
  it("객체가 아니면 읽기를 중단하고 오류를 기록한다.", () => {
    for (const value of [null, [], "text", 1]) {
      const errors = new ConfigErrors();

      assert.equal(FieldReader.of(value, "root", KEYS, errors), null);
      assert.equal(errors.ok, false);
    }
  });

  it("허용되지 않은 설정 키를 오류로 기록한다.", () => {
    const { errors } = read({ unknownKey: 1 });

    assert.throws(() => errors.throwIfAny("설정"), /root\.unknownKey/);
  });

  it("값이 유효하면 해당 타입으로 반환한다.", () => {
    const { reader, errors } = read({ name: "x", flag: true, count: 3, mode: "b", items: ["p", "q"] });

    assert.equal(reader.string("name"), "x");
    assert.equal(reader.boolean("flag", false), true);
    assert.equal(reader.integer("count", { min: 1, max: 5, fallback: 1 }), 3);
    assert.equal(reader.oneOf("mode", MODES), "b");
    assert.deepEqual(reader.stringList("items", 1), ["p", "q"]);
    assert.equal(errors.ok, true);
  });

  it("선택 값을 지정하지 않으면 기본값이나 null을 반환한다.", () => {
    const { reader, errors } = read({ note: null });

    assert.equal(reader.boolean("flag", false), false);
    assert.equal(reader.integer("count", { min: 1, max: 5, fallback: 1 }), 1);
    assert.equal(reader.optionalString("note"), null);
    assert.deepEqual(reader.stringList("items", 0), []);
    assert.equal(errors.ok, true);
  });

  it("값이 유효하지 않으면 키별로 오류를 기록한다.", () => {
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

  it("요소가 누락된 목록도 각 요소를 검증한다.", () => {
    const { reader, errors } = read({ items: new Array(2) });

    assert.deepEqual(reader.stringList("items", 1), []);
    assert.throws(() => errors.throwIfAny("설정"), /root\.items\[0\][\s\S]*root\.items\[1\]/);
  });
});

describe("이름별 설정 항목 읽기", () => {
  it("이름과 설정을 순서대로 반환한다.", () => {
    const errors = new ConfigErrors();

    assert.deepEqual(readNamedEntries({ public: 1, "internal-api": 2 }, "root", errors), [
      ["public", 1],
      ["internal-api", 2],
    ]);
    assert.equal(errors.ok, true);
  });

  it("비어 있거나 객체가 아니면 오류를 기록한다.", () => {
    for (const value of [{}, [], null, "public"]) {
      const errors = new ConfigErrors();

      assert.deepEqual(readNamedEntries(value, "root", errors), []);
      assert.equal(errors.ok, false);
    }
  });
});

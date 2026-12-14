import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBastionsSpec } from "../bastion";
import {
  parseAccessGroupsSpec,
  parseAccessUserSecretsSpec,
  parseAccessUsersSpec,
  validateAccessGroupsSpec,
  validateAccessUserSecretsSpec,
  validateAccessUsersSpec,
} from "./validate";

const BASTIONS = parseBastionsSpec({
  db: { instanceType: "t4g.nano", subnetGroup: "api", az: "ap-northeast-2a", databases: ["main"] },
});
const GROUPS = parseAccessGroupsSpec({ "db-access": { bastions: ["db"] } });
const USERS = parseAccessUsersSpec({ member: { groups: ["db-access"] } });
const PROFILE = { email: "member@example.com" };

describe("접근 그룹 설정", () => {
  it("세션 시간을 지정하지 않으면 8시간을 사용한다.", () => {
    assert.equal(GROUPS["db-access"].sessionHours, 8);
  });

  it("세션 시간이 12시간을 넘으면 거부한다.", () => {
    assert.throws(() => parseAccessGroupsSpec({ "db-access": { bastions: ["db"], sessionHours: 13 } }), /1~12/);
  });

  it("없는 bastion이면 거부한다.", () => {
    const groups = parseAccessGroupsSpec({ "db-access": { bastions: ["other"] } });

    assert.throws(() => validateAccessGroupsSpec(groups, BASTIONS), /other bastion이 없습니다/);
  });
});

describe("접근 사용자 설정", () => {
  it("그룹이 없으면 거부한다.", () => {
    assert.throws(() => parseAccessUsersSpec({ member: { groups: [] } }), /groups/);
  });

  it("MySQL 계정 이름 길이인 32자를 넘으면 거부한다.", () => {
    assert.throws(() => parseAccessUsersSpec({ ["a".repeat(33)]: { groups: ["db-access"] } }), /32자 이하/);
  });

  it("32자까지는 허용한다.", () => {
    assert.doesNotThrow(() => parseAccessUsersSpec({ ["a".repeat(32)]: { groups: ["db-access"] } }));
  });

  it("없는 접근 그룹이면 거부한다.", () => {
    const users = parseAccessUsersSpec({ member: { groups: ["other"] } });

    assert.throws(() => validateAccessUsersSpec(users, GROUPS), /other 접근 그룹이 없습니다/);
  });
});

describe("접근 사용자 비밀 설정", () => {
  it("이메일을 읽는다.", () => {
    const secrets = parseAccessUserSecretsSpec({ member: PROFILE });

    assert.deepEqual(secrets.member, PROFILE);
  });

  it("@ 뒤에 도메인이 없으면 거부한다.", () => {
    assert.throws(() => parseAccessUserSecretsSpec({ member: { email: "member@example" } }), /이메일 형식/);
  });

  it("@가 두 번 이상이면 거부한다.", () => {
    assert.throws(() => parseAccessUserSecretsSpec({ member: { email: "a@b@example.com" } }), /이메일 형식/);
  });

  it("이메일 형식이 아니면 거부한다.", () => {
    assert.throws(() => parseAccessUserSecretsSpec({ member: { ...PROFILE, email: "member" } }), /이메일 형식/);
  });

  it("사용자의 비밀 설정이 없으면 거부한다.", () => {
    const secrets = parseAccessUserSecretsSpec({ other: PROFILE });

    assert.throws(() => validateAccessUserSecretsSpec(secrets, USERS), /member 사용자의 비밀 설정을 지정해야 합니다/);
  });

  it("없는 사용자의 비밀 설정이면 거부한다.", () => {
    const secrets = parseAccessUserSecretsSpec({ member: PROFILE, other: PROFILE });

    assert.throws(() => validateAccessUserSecretsSpec(secrets, USERS), /other 사용자가 없습니다/);
  });
});

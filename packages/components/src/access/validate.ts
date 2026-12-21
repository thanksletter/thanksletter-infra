import type { BastionsSpec } from "../bastion";
import { ConfigErrors, parseNamedSpecs } from "../validation";
import type {
  AccessGroupSpec,
  AccessGroupsSpec,
  AccessUserSecretSpec,
  AccessUserSecretsSpec,
  AccessUserSpec,
  AccessUsersSpec,
} from "./spec";

const GROUP_ERROR_TITLE = "접근 그룹 설정이 올바르지 않습니다";
const USER_ERROR_TITLE = "접근 사용자 설정이 올바르지 않습니다";
const USER_SECRET_ERROR_TITLE = "접근 사용자 비밀 설정이 올바르지 않습니다";
const SESSION_HOURS = { min: 1, max: 12, fallback: 8 };
const MIN_BASTIONS = 1;
const MIN_GROUPS = 1;
const MAX_USER_NAME_LENGTH = 32;
const WHITESPACE_PATTERN = /\s/;

const GROUP_KEY = {
  bastions: "bastions",
  sessionHours: "sessionHours",
} as const satisfies { [K in keyof AccessGroupSpec]-?: K };
const GROUP_KEYS: readonly string[] = Object.values(GROUP_KEY);

const USER_KEY = {
  groups: "groups",
} as const satisfies { [K in keyof AccessUserSpec]-?: K };
const USER_KEYS: readonly string[] = Object.values(USER_KEY);

const USER_SECRET_KEY = {
  email: "email",
} as const satisfies { [K in keyof AccessUserSecretSpec]-?: K };
const USER_SECRET_KEYS: readonly string[] = Object.values(USER_SECRET_KEY);

export function isEmail(value: string): boolean {
  const at = value.indexOf("@");
  const domain = value.slice(at + 1);
  return (
    at > 0 &&
    !domain.includes("@") &&
    domain.includes(".") &&
    !domain.startsWith(".") &&
    !domain.endsWith(".") &&
    !WHITESPACE_PATTERN.test(value)
  );
}

export function parseAccessGroupsSpec(value: unknown, path = "accessGroups"): AccessGroupsSpec {
  return parseNamedSpecs(value, path, GROUP_KEYS, GROUP_ERROR_TITLE, (reader) => ({
    bastions: reader.stringList(GROUP_KEY.bastions, MIN_BASTIONS),
    sessionHours: reader.integer(GROUP_KEY.sessionHours, SESSION_HOURS),
  }));
}

export function validateAccessGroupsSpec(
  specs: AccessGroupsSpec,
  bastions: BastionsSpec,
  path = "accessGroups",
): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(specs)) {
    for (const bastion of spec.bastions) {
      if (!(bastion in bastions)) {
        errors.add(`${path}.${name}.${GROUP_KEY.bastions}: ${bastion} bastion이 없습니다.`);
      }
    }
  }
  errors.throwIfAny(GROUP_ERROR_TITLE);
}

export function parseAccessUsersSpec(value: unknown, path = "accessUsers"): AccessUsersSpec {
  return parseNamedSpecs(value, path, USER_KEYS, USER_ERROR_TITLE, (reader) => {
    const userName = reader.path.slice(path.length + 1);
    if (userName.length > MAX_USER_NAME_LENGTH) {
      reader.errors.add(`${reader.path}: MySQL 계정 이름으로 사용하므로 ${MAX_USER_NAME_LENGTH}자 이하여야 합니다.`);
    }
    return { groups: reader.stringList(USER_KEY.groups, MIN_GROUPS) };
  });
}

export function validateAccessUsersSpec(
  specs: AccessUsersSpec,
  groups: AccessGroupsSpec,
  path = "accessUsers",
): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(specs)) {
    for (const group of spec.groups) {
      if (!(group in groups)) {
        errors.add(`${path}.${name}.${USER_KEY.groups}: ${group} 접근 그룹이 없습니다.`);
      }
    }
  }
  errors.throwIfAny(USER_ERROR_TITLE);
}

export function parseAccessUserSecretsSpec(value: unknown, path = "accessUserSecrets"): AccessUserSecretsSpec {
  return parseNamedSpecs(value, path, USER_SECRET_KEYS, USER_SECRET_ERROR_TITLE, (reader) => {
    const email = reader.string(USER_SECRET_KEY.email);
    if (email !== "" && !isEmail(email)) {
      reader.errors.add(`${reader.at(USER_SECRET_KEY.email)}: 이메일 형식이 아닙니다.`);
    }
    return { email };
  });
}

export function validateAccessUserSecretsSpec(
  secrets: AccessUserSecretsSpec,
  users: AccessUsersSpec,
  path = "accessUserSecrets",
): void {
  const errors = new ConfigErrors();
  for (const name of Object.keys(users)) {
    if (!(name in secrets)) {
      errors.add(`${path}.${name}: ${name} 사용자의 비밀 설정을 지정해야 합니다.`);
    }
  }
  for (const name of Object.keys(secrets)) {
    if (!(name in users)) {
      errors.add(`${path}.${name}: ${name} 사용자가 없습니다.`);
    }
  }
  errors.throwIfAny(USER_SECRET_ERROR_TITLE);
}

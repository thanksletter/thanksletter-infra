import { ConfigErrors, FieldReader, readNamedEntries } from "../validation";
import type { GithubActionsRoleSpec, GithubActionsRolesSpec } from "./spec";

const ERROR_TITLE = "GitHub Actions 역할 설정이 올바르지 않습니다";
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_PATTERN = /^[A-Za-z0-9._\/-]+$/;
const MANAGED_POLICY_PATTERN = /^[A-Za-z0-9+=,.@_-]+$/;
const ENVIRONMENT_PATTERN = /^[A-Za-z0-9._-]+$/;
const OPTIONAL_LIST = 0;
const MIN_MANAGED_POLICIES = 1;
const MAX_SESSION_HOURS = { min: 1, max: 12, fallback: 1 };
const DEFAULT_PROTECT = false;

const ROLE_KEY = {
  repository: "repository",
  branches: "branches",
  environments: "environments",
  managedPolicies: "managedPolicies",
  maxSessionHours: "maxSessionHours",
  protect: "protect",
} as const satisfies { [K in keyof GithubActionsRoleSpec]-?: K };
const ROLE_KEYS: readonly string[] = Object.values(ROLE_KEY);

function checkEach(values: string[], pattern: RegExp, at: string, label: string, errors: ConfigErrors): void {
  values.forEach((value, index) => {
    if (!pattern.test(value)) {
      errors.add(`${at}[${index}]: ${value} 는 올바른 ${label} 이름이 아닙니다.`);
    }
  });
}

export function parseGithubActionsRolesSpec(value: unknown, path = "githubActionsRoles"): GithubActionsRolesSpec {
  const errors = new ConfigErrors();
  const specs: GithubActionsRolesSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, ROLE_KEYS, errors);
    if (reader === null) {
      continue;
    }
    const repository = reader.string(ROLE_KEY.repository);
    if (repository !== "" && !REPOSITORY_PATTERN.test(repository)) {
      errors.add(`${reader.at(ROLE_KEY.repository)}: 소유자/저장소 형식으로 지정해야 합니다.`);
    }
    const branches = reader.stringList(ROLE_KEY.branches, OPTIONAL_LIST);
    checkEach(branches, BRANCH_PATTERN, reader.at(ROLE_KEY.branches), "브랜치", errors);
    const environments = reader.stringList(ROLE_KEY.environments, OPTIONAL_LIST);
    checkEach(environments, ENVIRONMENT_PATTERN, reader.at(ROLE_KEY.environments), "환경", errors);
    if (branches.length + environments.length === 0) {
      errors.add(`${reader.path}: ${ROLE_KEY.branches} 또는 ${ROLE_KEY.environments} 를 하나 이상 지정해야 합니다.`);
    }
    const managedPolicies = reader.stringList(ROLE_KEY.managedPolicies, MIN_MANAGED_POLICIES);
    checkEach(managedPolicies, MANAGED_POLICY_PATTERN, reader.at(ROLE_KEY.managedPolicies), "관리형 정책", errors);
    specs[name] = {
      repository,
      branches,
      environments,
      managedPolicies,
      maxSessionHours: reader.integer(ROLE_KEY.maxSessionHours, MAX_SESSION_HOURS),
      protect: reader.boolean(ROLE_KEY.protect, DEFAULT_PROTECT),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

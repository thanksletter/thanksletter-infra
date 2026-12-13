import type { RepositoriesSpec } from "../container-registry";
import type { ServicesSpec } from "../container-service";
import { ENVS, type Env, isEnv } from "../env";
import { ConfigErrors, FieldReader, isFields, readNamedEntries } from "../validation";
import type { EcsDeploySpec, GithubActionsRoleSpec, GithubActionsRolesSpec } from "./spec";

const ERROR_TITLE = "GitHub Actions 역할 설정이 올바르지 않습니다";
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+@[0-9]+\/[A-Za-z0-9_.-]+@[0-9]+$/;
const BRANCH_PATTERN = /^[A-Za-z0-9._\/-]+$/;
const MANAGED_POLICY_PATTERN = /^[A-Za-z0-9+=,.@_-]+$/;
const ENVIRONMENT_PATTERN = /^[A-Za-z0-9._-]+$/;
const IAM_NAME_PREFIX_PATTERN = /^[A-Za-z0-9+=,.@_-]+-$/;
const OPTIONAL_LIST = 0;
const MIN_ECS_DEPLOY_ITEMS = 1;
const MAX_SESSION_HOURS = { min: 1, max: 12, fallback: 1 };
const DEFAULT_PROTECT = false;

const ROLE_KEY = {
  repository: "repository",
  branches: "branches",
  environments: "environments",
  managedPolicies: "managedPolicies",
  iamNamePrefix: "iamNamePrefix",
  ecsDeploy: "ecsDeploy",
  maxSessionHours: "maxSessionHours",
  protect: "protect",
} as const satisfies { [K in keyof GithubActionsRoleSpec]-?: K };
const ROLE_KEYS: readonly string[] = Object.values(ROLE_KEY);

const ECS_DEPLOY_KEY = {
  repositories: "repositories",
  services: "services",
} as const satisfies { [K in keyof EcsDeploySpec]-?: K };
const ECS_DEPLOY_KEYS: readonly string[] = Object.values(ECS_DEPLOY_KEY);

function checkEach(values: string[], pattern: RegExp, at: string, label: string, errors: ConfigErrors): void {
  values.forEach((value, index) => {
    if (!pattern.test(value)) {
      errors.add(`${at}[${index}]: ${value} 는 올바른 ${label} 이름이 아닙니다.`);
    }
  });
}

function parseEcsDeploy(value: unknown, path: string, errors: ConfigErrors): EcsDeploySpec | null {
  const reader = FieldReader.of(value, path, ECS_DEPLOY_KEYS, errors);
  if (reader === null || !isFields(value)) {
    return null;
  }
  const services: Record<string, Env[]> = {};
  const serviceEntries = reader.has(ECS_DEPLOY_KEY.services)
    ? readNamedEntries(value[ECS_DEPLOY_KEY.services], reader.at(ECS_DEPLOY_KEY.services), errors)
    : [];
  for (const [service, envs] of serviceEntries) {
    const at = `${reader.at(ECS_DEPLOY_KEY.services)}.${service}`;
    if (!Array.isArray(envs) || envs.length < MIN_ECS_DEPLOY_ITEMS) {
      errors.add(`${at}: 환경이 ${MIN_ECS_DEPLOY_ITEMS}개 이상인 목록을 지정해야 합니다.`);
      continue;
    }
    services[service] = [];
    envs.forEach((env: unknown, index) => {
      if (typeof env !== "string" || !isEnv(env)) {
        errors.add(`${at}[${index}]: 환경 이름은 ${ENVS.join(", ")} 중 하나여야 합니다.`);
        return;
      }
      services[service].push(env);
    });
  }
  return {
    repositories: reader.stringList(ECS_DEPLOY_KEY.repositories, MIN_ECS_DEPLOY_ITEMS),
    services,
  };
}

export function parseGithubActionsRolesSpec(value: unknown, path = "githubActionsRoles"): GithubActionsRolesSpec {
  const errors = new ConfigErrors();
  const specs: GithubActionsRolesSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, ROLE_KEYS, errors);
    if (reader === null || !isFields(entry)) {
      continue;
    }
    const repository = reader.string(ROLE_KEY.repository);
    if (repository !== "" && !REPOSITORY_PATTERN.test(repository)) {
      errors.add(`${reader.at(ROLE_KEY.repository)}: 소유자@소유자ID/저장소@저장소ID 형식으로 지정해야 합니다.`);
    }
    const branches = reader.stringList(ROLE_KEY.branches, OPTIONAL_LIST);
    checkEach(branches, BRANCH_PATTERN, reader.at(ROLE_KEY.branches), "브랜치", errors);
    const environments = reader.stringList(ROLE_KEY.environments, OPTIONAL_LIST);
    checkEach(environments, ENVIRONMENT_PATTERN, reader.at(ROLE_KEY.environments), "환경", errors);
    if (branches.length + environments.length === 0) {
      errors.add(`${reader.path}: ${ROLE_KEY.branches} 또는 ${ROLE_KEY.environments} 를 하나 이상 지정해야 합니다.`);
    }
    const managedPolicies = reader.stringList(ROLE_KEY.managedPolicies, OPTIONAL_LIST);
    checkEach(managedPolicies, MANAGED_POLICY_PATTERN, reader.at(ROLE_KEY.managedPolicies), "관리형 정책", errors);
    const iamNamePrefix = reader.has(ROLE_KEY.iamNamePrefix) ? reader.string(ROLE_KEY.iamNamePrefix) : null;
    if (iamNamePrefix !== null && !IAM_NAME_PREFIX_PATTERN.test(iamNamePrefix)) {
      errors.add(`${reader.at(ROLE_KEY.iamNamePrefix)}: ${iamNamePrefix} 는 하이픈으로 끝나는 IAM 이름 접두어가 아닙니다.`);
    }
    const ecsDeploy = reader.has(ROLE_KEY.ecsDeploy)
      ? parseEcsDeploy(entry[ROLE_KEY.ecsDeploy], reader.at(ROLE_KEY.ecsDeploy), errors)
      : null;
    if (managedPolicies.length === 0 && !reader.has(ROLE_KEY.ecsDeploy)) {
      errors.add(`${reader.path}: ${ROLE_KEY.managedPolicies} 또는 ${ROLE_KEY.ecsDeploy} 를 지정해야 합니다.`);
    }
    specs[name] = {
      repository,
      branches,
      environments,
      managedPolicies,
      iamNamePrefix,
      ecsDeploy,
      maxSessionHours: reader.integer(ROLE_KEY.maxSessionHours, MAX_SESSION_HOURS),
      protect: reader.boolean(ROLE_KEY.protect, DEFAULT_PROTECT),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

export interface GithubActionsRoleReferences {
  repositories: RepositoriesSpec;
  services: ServicesSpec;
}

export function validateGithubActionsRolesSpec(
  specs: GithubActionsRolesSpec,
  references: GithubActionsRoleReferences,
  path = "githubActionsRoles",
): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.ecsDeploy === null) {
      continue;
    }
    const at = `${path}.${name}.${ROLE_KEY.ecsDeploy}`;
    for (const repository of spec.ecsDeploy.repositories) {
      if (!(repository in references.repositories)) {
        errors.add(`${at}.${ECS_DEPLOY_KEY.repositories}: ${repository} 컨테이너 저장소가 없습니다.`);
      }
    }
    for (const [service, envs] of Object.entries(spec.ecsDeploy.services)) {
      const target = references.services[service];
      if (target === undefined) {
        errors.add(`${at}.${ECS_DEPLOY_KEY.services}.${service}: ${service} 서비스가 없습니다.`);
        continue;
      }
      for (const env of envs) {
        if (!target.environments.has(env)) {
          errors.add(`${at}.${ECS_DEPLOY_KEY.services}.${service}: ${service} 서비스에 ${env} 환경이 없습니다.`);
        }
      }
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}

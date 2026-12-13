export * from "./spec";
export {
  type GithubActionsRoleReferences,
  parseGithubActionsRolesSpec,
  validateGithubActionsRolesSpec,
} from "./validate";
export { GithubOidcProvider, type GithubOidcProviderArgs } from "./oidc-provider";
export {
  type EcsDeployTargets,
  GithubActionsRole,
  type GithubActionsRoleArgs,
} from "./role";

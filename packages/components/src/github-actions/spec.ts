export interface GithubActionsRoleSpec {
  repository: string;
  branches: string[];
  managedPolicies: string[];
  maxSessionHours: number;
  protect: boolean;
}

export type GithubActionsRolesSpec = Record<string, GithubActionsRoleSpec>;

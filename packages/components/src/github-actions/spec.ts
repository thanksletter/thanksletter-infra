export interface GithubActionsRoleSpec {
  repository: string;
  branches: string[];
  environments: string[];
  managedPolicies: string[];
  maxSessionHours: number;
  protect: boolean;
}

export type GithubActionsRolesSpec = Record<string, GithubActionsRoleSpec>;

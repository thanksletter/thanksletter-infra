import type { Env } from "../env";

export interface EcsDeploySpec {
  repositories: string[];
  services: Record<string, Env[]>;
}

export interface GithubActionsRoleSpec {
  repository: string;
  branches: string[];
  environments: string[];
  managedPolicies: string[];
  iamNamePrefix: string | null;
  ecsDeploy: EcsDeploySpec | null;
  maxSessionHours: number;
  protect: boolean;
}

export type GithubActionsRolesSpec = Record<string, GithubActionsRoleSpec>;

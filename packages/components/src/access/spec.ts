export interface AccessGroupSpec {
  bastions: string[];
  sessionHours: number;
}

export type AccessGroupsSpec = Record<string, AccessGroupSpec>;

export interface AccessUserSpec {
  groups: string[];
}

export type AccessUsersSpec = Record<string, AccessUserSpec>;

export interface AccessUserSecretSpec {
  email: string;
}

export type AccessUserSecretsSpec = Record<string, AccessUserSecretSpec>;

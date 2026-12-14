export interface DatabaseSpec {
  engineVersion: string;
  instanceClass: string;
  allocatedStorage: number;
  maxAllocatedStorage: number;
  subnetGroup: string;
  backupRetentionDays: number;
  parameters: Record<string, string>;
  logExports: string[];
  logRetentionDays: number;
  clients: string[];
  iamAuthentication: boolean;
  applyImmediately: boolean;
  protect: boolean;
}

export type DatabasesSpec = Record<string, DatabaseSpec>;

export interface DatabaseSecretSpec {
  port: number;
  masterUsername: string;
  backupWindow: string;
  maintenanceWindow: string;
}

export type DatabaseSecretsSpec = Record<string, DatabaseSecretSpec>;

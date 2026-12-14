import type { Env } from "../env";

export interface ServiceEnvironmentSpec {
  desiredCount: number;
  hosts: string[];
  listenerPriority: number;
  buckets: string[];
  bakeTimeMinutes: number;
}

export type ServiceEnvironmentsSpec = ReadonlyMap<Env, ServiceEnvironmentSpec>;

export const DEPLOYMENT_STRATEGIES = ["rolling", "blueGreen"] as const;
export type DeploymentStrategy = (typeof DEPLOYMENT_STRATEGIES)[number];

export interface ServiceSpec {
  repository: string;
  loadBalancer: string;
  subnetGroup: string;
  healthCheckPath: string;
  cpu: number;
  memory: number;
  logRetentionDays: number;
  deploymentStrategy: DeploymentStrategy;
  bakeTimeMinutes: number;
  secretVariables: string[];
  environments: ServiceEnvironmentsSpec;
  protect: boolean;
}

export type ServicesSpec = Record<string, ServiceSpec>;

export type ContainerPortsSpec = Record<string, ReadonlyMap<Env, number>>;

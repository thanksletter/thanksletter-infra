import type { Env } from "../env";

export interface ServiceEnvironmentSpec {
  desiredCount: number;
  hosts: string[];
  listenerPriority: number;
}

export type ServiceEnvironmentsSpec = ReadonlyMap<Env, ServiceEnvironmentSpec>;

export interface ServiceSpec {
  repository: string;
  loadBalancer: string;
  subnetGroup: string;
  healthCheckPath: string;
  cpu: number;
  memory: number;
  logRetentionDays: number;
  environments: ServiceEnvironmentsSpec;
  protect: boolean;
}

export type ServicesSpec = Record<string, ServiceSpec>;

export type ContainerPortsSpec = Record<string, ReadonlyMap<Env, number>>;

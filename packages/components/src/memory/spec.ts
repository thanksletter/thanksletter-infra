import type { Env } from "../env";

export const MAX_MEMORY_POLICIES = [
  "noeviction",
  "volatile-lru",
  "volatile-lfu",
  "volatile-ttl",
  "volatile-random",
  "allkeys-lru",
  "allkeys-lfu",
  "allkeys-random",
] as const;

export interface MemorySpec {
  instanceType: string;
  subnetGroup: string;
  az: string;
  volumeSize: number;
  artifactBucket: string;
  clients: string[];
  environments: Env[];
  passwordVersions: Partial<Record<Env, number>>;
  protect: boolean;
}

export type MemoriesSpec = Record<string, MemorySpec>;

export interface MemoryInstanceSpec {
  port: number;
  containerMemoryMb: number;
  redisConfig: Record<string, string>;
}

export type MemoryInstancesSpec = Partial<Record<Env, MemoryInstanceSpec>>;

export interface MemorySecretSpec {
  swapMb: number;
  environments: MemoryInstancesSpec;
}

export type MemorySecretsSpec = Record<string, MemorySecretSpec>;

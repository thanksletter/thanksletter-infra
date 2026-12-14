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
  logRetentionDays: number;
  clients: string[];
  protect: boolean;
}

export type MemoriesSpec = Record<string, MemorySpec>;

export interface MemorySecretSpec {
  port: number;
  containerMemoryMb: number;
  swapMb: number;
  redisConfig: Record<string, string>;
}

export type MemorySecretsSpec = Record<string, MemorySecretSpec>;

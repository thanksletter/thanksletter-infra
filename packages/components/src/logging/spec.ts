import type { Env } from "../env";

export interface KafkaSpec {
  instanceType: string;
  volumeSize: number;
  heapMb: number;
  containerMemoryMb: number;
  partitions: number;
  retentionHours: number;
  retentionMbPerPartition: number;
}

export interface ElkSpec {
  instanceType: string;
  volumeSize: number;
  elasticsearchHeapMb: number;
  elasticsearchMemoryMb: number;
  logstashHeapMb: number;
  logstashMemoryMb: number;
  kibanaHeapMb: number;
  kibanaMemoryMb: number;
}

export interface LoggingSpec {
  subnetGroup: string;
  az: string;
  clients: string[];
  environments: Env[];
  kafka: KafkaSpec;
  elk: ElkSpec;
  protect: boolean;
}

export type LoggingsSpec = Record<string, LoggingSpec>;

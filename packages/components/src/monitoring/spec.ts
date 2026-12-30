import type { Env } from "../env";

export interface MonitoringSpec {
  subnetGroup: string;
  az: string;
  clients: string[];
  environments: Env[];
  logging: string;
  instanceType: string;
  volumeSize: number;
  retentionDays: number;
  retentionSizeGb: number;
  prometheusMemoryMb: number;
  grafanaMemoryMb: number;
  protect: boolean;
}

export type MonitoringsSpec = Record<string, MonitoringSpec>;

export interface BastionSpec {
  instanceType: string;
  subnetGroup: string;
  az: string;
  volumeSize: number;
  databases: string[];
  memories: string[];
  protect: boolean;
}

export type BastionsSpec = Record<string, BastionSpec>;

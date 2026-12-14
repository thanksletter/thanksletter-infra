export interface BastionSpec {
  instanceType: string;
  subnetGroup: string;
  az: string;
  volumeSize: number;
  databases: string[];
  protect: boolean;
}

export type BastionsSpec = Record<string, BastionSpec>;

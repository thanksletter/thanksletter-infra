import type { DnsSpec } from "../dns";
import type { Env } from "../env";

export interface EnvironmentSpec {
  dns: DnsSpec[];
}

export type EnvironmentsSpec = ReadonlyMap<Env, EnvironmentSpec>;

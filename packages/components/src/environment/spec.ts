import type { DnsSpec } from "../dns";
import type { Env } from "../env";

export interface EnvironmentSpec {
  dns: DnsSpec | null;
}

export type EnvironmentsSpec = ReadonlyMap<Env, EnvironmentSpec>;

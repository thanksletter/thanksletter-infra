import * as pulumi from "@pulumi/pulumi";
import { type DnsSpec, type Env, ENVS, isEnv, parseDnsSpec } from "@thanksletter/components";

export interface AppConfig {
  env: Env;
  sharedStack: string;
  dns: DnsSpec | null;
}

export function loadAppConfig(): AppConfig {
  const stack = pulumi.getStack();
  if (!isEnv(stack)) {
    throw new Error(`스택 이름은 ${ENVS.join(", ")} 중 하나여야 합니다: ${stack}`);
  }
  const config = new pulumi.Config();
  const dns: unknown = config.getObject("dns");
  return {
    env: stack,
    sharedStack: config.require("sharedStack"),
    dns: dns === undefined ? null : parseDnsSpec(dns),
  };
}

import * as pulumi from "@pulumi/pulumi";
import { type DnsSpec, type Env, ENVS, isEnv, parseDnsSpec } from "@thanksletter/components";

export interface AppConfig {
  env: Env;
  sharedStack: string;
  dns?: DnsSpec;
}

export function loadAppConfig(): AppConfig {
  const stack = pulumi.getStack();
  if (!isEnv(stack)) {
    throw new Error(`스택 이름은 ${ENVS.join(", ")} 중 하나여야 합니다: ${stack}`);
  }
  const config = new pulumi.Config();
  const dns = config.getObject<unknown>("dns");
  return {
    env: stack,
    sharedStack: config.require("sharedStack"),
    ...(dns === undefined ? {} : { dns: parseDnsSpec(dns) }),
  };
}

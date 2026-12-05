import * as pulumi from "@pulumi/pulumi";
import { type Env, ENVS, isEnv } from "@thanksletter/components";

export interface AppConfig {
  env: Env;
  sharedStack: string;
}

export function loadAppConfig(): AppConfig {
  const stack = pulumi.getStack();
  if (!isEnv(stack)) {
    throw new Error(`스택 이름은 ${ENVS.join(", ")} 중 하나여야 합니다: ${stack}`);
  }
  const config = new pulumi.Config();
  return {
    env: stack,
    sharedStack: config.require("sharedStack"),
  };
}

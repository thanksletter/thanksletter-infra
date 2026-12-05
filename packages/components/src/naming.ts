import type { Env } from "./env";

const PROJECT = "thanksletter";

export function sharedName(name: string): string {
  return `${PROJECT}-${name}`;
}

export function envName(env: Env, name: string): string {
  return `${PROJECT}-${env}-${name}`;
}

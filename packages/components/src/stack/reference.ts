import type * as pulumi from "@pulumi/pulumi";
import { readStringAt } from "../validation";

export function requireStringOutput(
  stack: pulumi.StackReference,
  outputName: string,
  path: readonly string[] = [],
): pulumi.Output<string> {
  return stack.requireOutput(outputName).apply((value) => {
    const found = readStringAt(value, path);
    if (found === null) {
      const location = [outputName, ...path].join(".");
      throw new Error(`${stack.name} 스택의 ${location} 출력이 문자열이 아닙니다.`);
    }
    return found;
  });
}

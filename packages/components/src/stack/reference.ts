import type * as pulumi from "@pulumi/pulumi";

export function requireStringOutput(
  stack: pulumi.StackReference,
  name: string,
): pulumi.Output<string> {
  return stack.requireOutput(name).apply((value) => {
    if (typeof value !== "string" || value === "") {
      throw new Error(`${stack.name} 스택의 ${name} 출력이 문자열이 아닙니다.`);
    }
    return value;
  });
}

import * as pulumi from "@pulumi/pulumi";

const COMPONENT_TYPE_PREFIX = "thanksletter:";

export function mockArn(name: string): string {
  return `arn:aws:mock:::${name}`;
}

export async function usePulumiMocks(): Promise<void> {
  await pulumi.runtime.setMocks(
    {
      newResource(resource) {
        if (resource.type.startsWith(COMPONENT_TYPE_PREFIX)) {
          return { id: undefined, state: resource.inputs };
        }
        return {
          id: `${resource.name}-id`,
          state: { ...resource.inputs, arn: mockArn(resource.name) },
        };
      },
      call(call) {
        throw new Error(`예상하지 않은 조회가 실행되었습니다: ${call.token}`);
      },
    },
    "thanksletter",
    "main",
    false,
  );
}

export function valueOf<T>(output: pulumi.Output<T>): Promise<T> {
  return new Promise((resolve) => {
    output.apply((value) => {
      resolve(value);
      return value;
    });
  });
}

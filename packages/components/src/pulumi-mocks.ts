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

export type MockInputs = Record<string, unknown>;

export interface RecordOptions {
  state?: (type: string, name: string, inputs: MockInputs) => MockInputs;
  calls?: Record<string, (inputs: MockInputs) => MockInputs>;
}

export class ResourceRecorder {
  private readonly created: { type: string; name: string; inputs: MockInputs }[] = [];

  add(type: string, name: string, inputs: MockInputs): void {
    this.created.push({ type, name, inputs });
  }

  inputsOf(type: string, owner: string): MockInputs[] {
    return this.created
      .filter((resource) => resource.type === type && (resource.name === owner || resource.name.startsWith(`${owner}-`)))
      .map((resource) => resource.inputs);
  }
}

export async function recordPulumiMocks(options: RecordOptions = {}): Promise<ResourceRecorder> {
  const recorder = new ResourceRecorder();
  await pulumi.runtime.setMocks(
    {
      newResource(resource) {
        const inputs: MockInputs = resource.inputs;
        if (resource.type.startsWith(COMPONENT_TYPE_PREFIX)) {
          return { id: undefined, state: inputs };
        }
        recorder.add(resource.type, resource.name, inputs);
        const state = options.state?.(resource.type, resource.name, inputs) ?? {};
        return { id: `${resource.name}-id`, state: { ...inputs, arn: mockArn(resource.name), ...state } };
      },
      call(call) {
        const handler = options.calls?.[call.token];
        if (handler === undefined) {
          throw new Error(`예상하지 않은 조회가 실행되었습니다: ${call.token}`);
        }
        return handler(call.inputs);
      },
    },
    "thanksletter",
    "main",
    false,
  );
  return recorder;
}

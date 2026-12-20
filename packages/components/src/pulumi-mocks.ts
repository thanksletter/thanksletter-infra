import * as pulumi from "@pulumi/pulumi";

const COMPONENT_TYPE_PREFIX = "thanksletter:";

export function mockArn(name: string): string {
  return `arn:aws:mock:::${name}`;
}

export async function usePulumiMocks(): Promise<void> {
  await recordPulumiMocks();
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
  types?: readonly string[];
  id?: (type: string, name: string, inputs: MockInputs) => string | undefined;
  state?: (type: string, name: string, inputs: MockInputs) => MockInputs;
  calls?: Record<string, (inputs: MockInputs) => MockInputs>;
}

interface CreatedResource {
  type: string;
  name: string;
  inputs: MockInputs;
}

interface Query {
  token: string;
  inputs: MockInputs;
}

export class ResourceRecorder {
  private readonly created: CreatedResource[] = [];
  private readonly queries: Query[] = [];

  add(resource: CreatedResource): void {
    this.created.push(resource);
  }

  addQuery(query: Query): void {
    this.queries.push(query);
  }

  async settle(): Promise<void> {
    await pulumi.runtime.disconnect();
  }

  inputsOf(type: string): MockInputs[] {
    return this.created.filter((resource) => resource.type === type).map((resource) => resource.inputs);
  }

  namesOf(type: string): string[] {
    return this.created.filter((resource) => resource.type === type).map((resource) => resource.name);
  }

  names(): string[] {
    return this.created.map((resource) => resource.name);
  }

  queriesOf(token: string): MockInputs[] {
    return this.queries.filter((query) => query.token === token).map((query) => query.inputs);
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
        if (options.types !== undefined && !options.types.includes(resource.type)) {
          throw new Error(`예상하지 않은 리소스가 생성되었습니다: ${resource.type}`);
        }
        recorder.add({ type: resource.type, name: resource.name, inputs });
        const id = options.id?.(resource.type, resource.name, inputs) ?? `${resource.name}-id`;
        const state = options.state?.(resource.type, resource.name, inputs) ?? {};
        return { id, state: { ...inputs, arn: mockArn(resource.name), ...state } };
      },
      call(call) {
        const handler = options.calls?.[call.token];
        if (handler === undefined) {
          throw new Error(`예상하지 않은 조회가 실행되었습니다: ${call.token}`);
        }
        recorder.addQuery({ token: call.token, inputs: call.inputs });
        return handler(call.inputs);
      },
    },
    "thanksletter",
    "main",
    false,
  );
  return recorder;
}

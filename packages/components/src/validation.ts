export interface Fields {
  readonly [key: string]: unknown;
}

export interface IntegerRule {
  min: number;
  max: number;
  fallback: number;
}

const NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readNamedEntries(
  value: unknown,
  path: string,
  errors: ConfigErrors,
): [string, unknown][] {
  if (!isFields(value) || Object.keys(value).length === 0) {
    errors.add(`${path}: 이름: 설정 형태로 하나 이상 적어야 합니다.`);
    return [];
  }
  const entries: [string, unknown][] = [];
  for (const [name, entry] of Object.entries(value)) {
    if (!NAME_PATTERN.test(name)) {
      errors.add(`${path}.${name}: 이름은 영문 소문자, 숫자, 하이픈만 사용할 수 있습니다.`);
      continue;
    }
    entries.push([name, entry]);
  }
  return entries;
}

export function readStringAt(value: unknown, path: readonly string[]): string | null {
  let current: unknown = value;
  for (const key of path) {
    if (!isFields(current)) {
      return null;
    }
    current = current[key];
  }
  return typeof current === "string" && current !== "" ? current : null;
}

export class ConfigErrors {
  private readonly messages: string[] = [];

  add(message: string): void {
    this.messages.push(message);
  }

  get ok(): boolean {
    return this.messages.length === 0;
  }

  throwIfAny(title: string): void {
    if (!this.ok) {
      this.fail(title);
    }
  }

  fail(title: string): never {
    throw new Error(`${title}:\n${this.messages.map((m) => `  - ${m}`).join("\n")}`);
  }
}

export class FieldReader {
  private constructor(
    private readonly fields: Fields,
    readonly path: string,
    readonly errors: ConfigErrors,
  ) {}

  static of(
    value: unknown,
    path: string,
    allowedKeys: readonly string[],
    errors: ConfigErrors = new ConfigErrors(),
  ): FieldReader | null {
    if (!isFields(value)) {
      errors.add(`${path}: 키: 값 형태로 적어야 합니다.`);
      return null;
    }
    const reader = new FieldReader(value, path, errors);
    for (const key of Object.keys(value)) {
      if (!allowedKeys.includes(key)) {
        errors.add(`${reader.at(key)}: 알 수 없는 설정입니다.`);
      }
    }
    return reader;
  }

  static root(value: unknown, path: string, allowedKeys: readonly string[], title: string): FieldReader {
    const errors = new ConfigErrors();
    const reader = FieldReader.of(value, path, allowedKeys, errors);
    if (reader === null) {
      return errors.fail(title);
    }
    return reader;
  }

  at(key: string): string {
    return `${this.path}.${key}`;
  }

  has(key: string): boolean {
    const value = this.fields[key];
    return value !== undefined && value !== null;
  }

  string(key: string): string {
    const value = this.fields[key];
    if (typeof value !== "string" || value === "") {
      this.errors.add(`${this.at(key)}: 값을 적어야 합니다.`);
      return "";
    }
    return value;
  }

  optionalString(key: string): string | null {
    if (!this.has(key)) {
      return null;
    }
    return this.string(key);
  }

  boolean(key: string, fallback: boolean): boolean {
    const value = this.fields[key];
    if (value === undefined) {
      return fallback;
    }
    if (typeof value !== "boolean") {
      this.errors.add(`${this.at(key)}: true 또는 false 여야 합니다.`);
      return fallback;
    }
    return value;
  }

  integer(key: string, rule: IntegerRule): number {
    const value = this.fields[key];
    if (value === undefined) {
      return rule.fallback;
    }
    if (typeof value !== "number" || !Number.isInteger(value) || value < rule.min || value > rule.max) {
      this.errors.add(`${this.at(key)}: ${rule.min}~${rule.max} 사이의 정수여야 합니다.`);
      return rule.fallback;
    }
    return value;
  }

  oneOf<T extends string>(key: string, allowed: readonly T[]): T {
    const value = this.fields[key];
    const found = allowed.find((candidate) => candidate === value);
    if (found === undefined) {
      this.errors.add(`${this.at(key)}: ${allowed.join(", ")} 중 하나여야 합니다.`);
      return allowed[0];
    }
    return found;
  }

  stringList(key: string, minLength: number): string[] {
    const value = this.fields[key];
    if (value === undefined && minLength === 0) {
      return [];
    }
    if (!Array.isArray(value) || value.length < minLength) {
      this.errors.add(`${this.at(key)}: 값을 ${minLength}개 이상 목록으로 적어야 합니다.`);
      return [];
    }
    const items: string[] = [];
    for (let i = 0; i < value.length; i++) {
      const item: unknown = value[i];
      if (typeof item !== "string" || item === "") {
        this.errors.add(`${this.at(key)}[${i}]: 값을 적어야 합니다.`);
        continue;
      }
      items.push(item);
    }
    return items;
  }

  list(key: string, minLength: number): unknown[] {
    const value = this.fields[key];
    if (!Array.isArray(value) || value.length < minLength) {
      this.errors.add(`${this.at(key)}: 값을 ${minLength}개 이상 목록으로 적어야 합니다.`);
      return [];
    }
    return Array.from(value);
  }
}

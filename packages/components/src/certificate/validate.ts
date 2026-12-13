import type { CertificateSpec } from "./spec";

const CERTIFICATE_KEY = {
  zoneName: "zoneName",
  domainName: "domainName",
  subjectAlternativeNames: "subjectAlternativeNames",
  protect: "protect",
} as const satisfies { [K in keyof CertificateSpec]-?: K };
const CERTIFICATE_KEYS: readonly string[] = Object.values(CERTIFICATE_KEY);

export function parseCertificateSpec(value: unknown, path = "certificate"): CertificateSpec {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(
      `${path}: ${CERTIFICATE_KEY.zoneName}, ${CERTIFICATE_KEY.domainName} 을 키: 값 형태로 적어야 합니다.`,
    );
  }
  const fields = value as Record<string, unknown>;
  const errors: string[] = [];
  for (const key of Object.keys(fields)) {
    if (!CERTIFICATE_KEYS.includes(key)) {
      errors.push(`${path}.${key}: 알 수 없는 설정입니다.`);
    }
  }
  const zoneName = readDomain(
    fields[CERTIFICATE_KEY.zoneName],
    `${path}.${CERTIFICATE_KEY.zoneName}`,
    errors,
  );
  const domainName = readDomain(
    fields[CERTIFICATE_KEY.domainName],
    `${path}.${CERTIFICATE_KEY.domainName}`,
    errors,
  );
  const subjectAlternativeNames = readDomains(
    fields[CERTIFICATE_KEY.subjectAlternativeNames],
    `${path}.${CERTIFICATE_KEY.subjectAlternativeNames}`,
    errors,
  );
  const protect = readOptionalBoolean(
    fields[CERTIFICATE_KEY.protect],
    `${path}.${CERTIFICATE_KEY.protect}`,
    errors,
  );
  if (zoneName && domainName) {
    for (const domain of [domainName, ...subjectAlternativeNames]) {
      if (!belongsToZone(domain, zoneName)) {
        errors.push(`${path}: ${domain} 은 ${zoneName} 영역의 도메인이 아닙니다.`);
      }
    }
  }
  if (errors.length > 0 || zoneName === undefined || domainName === undefined) {
    throw new Error(`인증서 설정이 올바르지 않습니다:\n${errors.map((e) => `  - ${e}`).join("\n")}`);
  }
  return protect === undefined
    ? { zoneName, domainName, subjectAlternativeNames }
    : { zoneName, domainName, subjectAlternativeNames, protect };
}

export function validationDomain(domain: string): string {
  return domain.startsWith("*.") ? domain.slice(2) : domain;
}

function readDomain(value: unknown, path: string, errors: string[]): string | undefined {
  if (typeof value !== "string" || value === "") {
    errors.push(`${path}: 값을 적어야 합니다.`);
    return undefined;
  }
  return value.toLowerCase();
}

function readDomains(value: unknown, path: string, errors: string[]): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || v === "")) {
    errors.push(`${path}: 도메인 목록으로 적어야 합니다.`);
    return [];
  }
  return (value as string[]).map((domain) => domain.toLowerCase());
}

function readOptionalBoolean(value: unknown, path: string, errors: string[]): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    errors.push(`${path}: true 또는 false 여야 합니다.`);
    return undefined;
  }
  return value;
}

function belongsToZone(domain: string, zoneName: string): boolean {
  const base = validationDomain(domain);
  return base === zoneName || base.endsWith(`.${zoneName}`);
}

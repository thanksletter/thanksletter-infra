import { baseDomain, belongsToZone, normalizeDomain } from "../domain";
import { FieldReader } from "../validation";
import type { CertificateSpec } from "./spec";

const ERROR_TITLE = "인증서 설정이 올바르지 않습니다";
const DEFAULT_PROTECT = false;

const CERTIFICATE_KEY = {
  zoneName: "zoneName",
  domainName: "domainName",
  subjectAlternativeNames: "subjectAlternativeNames",
  protect: "protect",
} as const satisfies { [K in keyof CertificateSpec]-?: K };
const CERTIFICATE_KEYS: readonly string[] = Object.values(CERTIFICATE_KEY);

export function parseCertificateSpec(value: unknown, path = "certificate"): CertificateSpec {
  const reader = FieldReader.root(value, path, CERTIFICATE_KEYS, ERROR_TITLE);
  const errors = reader.errors;

  const spec: CertificateSpec = {
    zoneName: normalizeDomain(reader.string(CERTIFICATE_KEY.zoneName)),
    domainName: normalizeDomain(reader.string(CERTIFICATE_KEY.domainName)),
    subjectAlternativeNames: reader
      .stringList(CERTIFICATE_KEY.subjectAlternativeNames, 0)
      .map(normalizeDomain),
    protect: reader.boolean(CERTIFICATE_KEY.protect, DEFAULT_PROTECT),
  };

  if (errors.ok) {
    for (const domain of [spec.domainName, ...spec.subjectAlternativeNames]) {
      if (!belongsToZone(domain, spec.zoneName)) {
        errors.add(`${path}: ${domain} 은 ${spec.zoneName} 영역의 도메인이 아닙니다.`);
      }
    }
  }
  errors.throwIfAny(ERROR_TITLE);
  return spec;
}

export function validationDomain(domain: string): string {
  return baseDomain(domain);
}

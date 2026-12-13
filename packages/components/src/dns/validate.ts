import { belongsToZone, normalizeDomain } from "../domain";
import { FieldReader } from "../validation";
import type { DnsSpec } from "./spec";

const ERROR_TITLE = "DNS 설정이 올바르지 않습니다";
const WILDCARD_PREFIX = "*.";
const MIN_RECORDS = 1;

const DNS_KEY = {
  zoneName: "zoneName",
  loadBalancer: "loadBalancer",
  distribution: "distribution",
  records: "records",
} as const satisfies { [K in keyof DnsSpec]-?: K };
const DNS_KEYS: readonly string[] = Object.values(DNS_KEY);

export function parseDnsSpec(value: unknown, path = "dns"): DnsSpec {
  const reader = FieldReader.root(value, path, DNS_KEYS, ERROR_TITLE);
  const errors = reader.errors;
  const spec: DnsSpec = {
    zoneName: normalizeDomain(reader.string(DNS_KEY.zoneName)),
    loadBalancer: reader.string(DNS_KEY.loadBalancer),
    distribution: reader.optionalString(DNS_KEY.distribution),
    records: reader.stringList(DNS_KEY.records, MIN_RECORDS).map(normalizeDomain),
  };

  const at = reader.at(DNS_KEY.records);
  const seen = new Set<string>();
  for (const record of spec.records) {
    if (record.startsWith(WILDCARD_PREFIX)) {
      errors.add(`${at}: ${record} 형태의 와일드카드 레코드는 생성할 수 없습니다.`);
    } else if (spec.zoneName !== "" && !belongsToZone(record, spec.zoneName)) {
      errors.add(`${at}: ${record} 은 ${spec.zoneName} 영역의 도메인이 아닙니다.`);
    }
    if (seen.has(record)) {
      errors.add(`${at}: ${record} 이 중복되었습니다.`);
    }
    seen.add(record);
  }
  errors.throwIfAny(ERROR_TITLE);
  return spec;
}

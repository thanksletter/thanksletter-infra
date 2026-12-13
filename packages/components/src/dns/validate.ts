import { belongsToZone, normalizeDomain } from "../domain";
import { FieldReader } from "../validation";
import type { DnsSpec } from "./spec";

const ERROR_TITLE = "DNS 설정이 올바르지 않습니다";
const WILDCARD_PREFIX = "*.";
const MIN_RECORDS = 1;
const OPTIONAL_LIST = 0;

const DNS_KEY = {
  zoneName: "zoneName",
  loadBalancer: "loadBalancer",
  distribution: "distribution",
  records: "records",
  redirects: "redirects",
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
    redirects: reader.stringList(DNS_KEY.redirects, OPTIONAL_LIST).map(normalizeDomain),
  };

  const seen = new Set<string>();
  const entries = [
    ...spec.records.map((record) => [reader.at(DNS_KEY.records), record] as const),
    ...spec.redirects.map((record) => [reader.at(DNS_KEY.redirects), record] as const),
  ];
  for (const [at, record] of entries) {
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
  if (spec.redirects.length > 0 && spec.distribution === null) {
    errors.add(`${reader.at(DNS_KEY.redirects)}: 리디렉션은 CloudFront 배포를 지정한 경우에만 사용할 수 있습니다.`);
  }
  errors.throwIfAny(ERROR_TITLE);
  return spec;
}

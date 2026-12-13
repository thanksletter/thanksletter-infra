import { belongsToZone, normalizeDomain } from "../domain";
import type { DnsSpec } from "./spec";

const WILDCARD_PREFIX = "*.";

const DNS_KEY = {
  zoneName: "zoneName",
  records: "records",
} as const satisfies { [K in keyof DnsSpec]-?: K };
const DNS_KEYS: readonly string[] = Object.values(DNS_KEY);

export function parseDnsSpec(value: unknown, path = "dns"): DnsSpec {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${path}: ${DNS_KEY.zoneName}, ${DNS_KEY.records} 를 키: 값 형태로 적어야 합니다.`);
  }
  const fields = value as Record<string, unknown>;
  const errors: string[] = [];
  for (const key of Object.keys(fields)) {
    if (!DNS_KEYS.includes(key)) {
      errors.push(`${path}.${key}: 알 수 없는 설정입니다.`);
    }
  }

  const zoneValue = fields[DNS_KEY.zoneName];
  const zoneName =
    typeof zoneValue === "string" && zoneValue !== "" ? normalizeDomain(zoneValue) : undefined;
  if (zoneName === undefined) {
    errors.push(`${path}.${DNS_KEY.zoneName}: 값을 적어야 합니다.`);
  }

  const recordsValue = fields[DNS_KEY.records];
  let records: string[] = [];
  if (
    !Array.isArray(recordsValue) ||
    recordsValue.length === 0 ||
    recordsValue.some((r) => typeof r !== "string" || r === "")
  ) {
    errors.push(`${path}.${DNS_KEY.records}: 도메인을 하나 이상 목록으로 적어야 합니다.`);
  } else {
    records = (recordsValue as string[]).map(normalizeDomain);
  }

  for (const record of records) {
    if (record.startsWith(WILDCARD_PREFIX)) {
      errors.push(`${path}.${DNS_KEY.records}: ${record} 처럼 와일드카드 레코드는 만들 수 없습니다.`);
    } else if (zoneName && !belongsToZone(record, zoneName)) {
      errors.push(`${path}.${DNS_KEY.records}: ${record} 은 ${zoneName} 영역의 도메인이 아닙니다.`);
    }
  }
  const duplicates = records.filter((r, i) => records.indexOf(r) !== i);
  for (const record of new Set(duplicates)) {
    errors.push(`${path}.${DNS_KEY.records}: ${record} 이 중복되었습니다.`);
  }

  if (errors.length > 0 || zoneName === undefined) {
    throw new Error(`DNS 설정이 올바르지 않습니다:\n${errors.map((e) => `  - ${e}`).join("\n")}`);
  }
  return { zoneName, records };
}

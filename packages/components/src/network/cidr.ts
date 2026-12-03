/** IPv4 CIDR 블록 (시작 주소와 끝 주소를 32비트 정수로 가진다) */
export interface Ipv4Cidr {
  cidr: string;
  prefix: number;
  start: number;
  end: number;
}

const CIDR_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/;

/**
 * "10.0.1.0/24" 형식의 IPv4 CIDR을 읽는다. 형식이 틀리면 undefined.
 * 호스트 비트가 0이 아닌 값(예: 10.0.1.5/24)도 틀린 것으로 본다.
 */
export function parseCidr(cidr: string): Ipv4Cidr | undefined {
  const match = CIDR_PATTERN.exec(cidr);
  if (!match) {
    return undefined;
  }
  const octets = match.slice(1, 5).map(Number);
  const prefix = Number(match[5]);
  if (octets.some((o) => o > 255) || prefix > 32) {
    return undefined;
  }
  // 비트 연산은 부호 있는 32비트라서 곱셈으로 계산한다.
  const start = octets.reduce((acc, o) => acc * 256 + o, 0);
  const size = 2 ** (32 - prefix);
  if (start % size !== 0) {
    return undefined;
  }
  return { cidr, prefix, start, end: start + size - 1 };
}

/** outer가 inner를 완전히 포함하면 true */
export function cidrContains(outer: Ipv4Cidr, inner: Ipv4Cidr): boolean {
  return outer.start <= inner.start && inner.end <= outer.end;
}

/** 두 CIDR의 주소 범위가 조금이라도 겹치면 true */
export function cidrOverlaps(a: Ipv4Cidr, b: Ipv4Cidr): boolean {
  return a.start <= b.end && b.start <= a.end;
}

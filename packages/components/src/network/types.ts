/** NAT Gateway 배치 방식 */
export const NAT_GATEWAY_MODES = ["none", "single", "perAz"] as const;
export type NatGatewayMode = (typeof NAT_GATEWAY_MODES)[number];

export function isNatGatewayMode(value: string): value is NatGatewayMode {
  return (NAT_GATEWAY_MODES as readonly string[]).includes(value);
}

/** 서브넷 1개의 위치와 대역 */
export interface SubnetSpec {
  az: string;
  cidr: string;
}

/** 같은 역할의 서브넷 묶음 (예: public, app, api) */
export interface SubnetGroupSpec {
  name: string;
  /** true면 Internet Gateway로 라우팅하는 public 서브넷 */
  public: boolean;
  /** true면 인스턴스에 공인 IP를 자동으로 붙인다. public 여부와 별개이며 기본값 false */
  mapPublicIpOnLaunch?: boolean;
  subnets: SubnetSpec[];
}

/** 리소스 이름 생성 함수 (envName/sharedName을 감싼 것) */
export type NameFn = (name: string) => string;

/** 리전 AZ 이름 형식 (예: ap-northeast-2a). Local Zone·AZ ID는 허용하지 않는다. */
const AZ_NAME_PATTERN = /^[a-z]{2}(-[a-z]+)+-\d+[a-z]$/;

/** 리전 AZ 이름 형식(예: ap-northeast-2a)이면 true */
export function isAzName(az: string): boolean {
  return AZ_NAME_PATTERN.test(az);
}

/**
 * ap-northeast-2a → a
 * 한 VPC는 한 리전 안에 있으므로, 형식이 맞으면 마지막 글자로 AZ를 구분할 수 있다.
 */
export function azSuffix(az: string): string {
  if (!isAzName(az)) {
    throw new Error(`AZ 이름 형식이 올바르지 않습니다 (예: ap-northeast-2a): "${az}"`);
  }
  return az.slice(-1);
}

/**
 * 서브넷 묶음 안에서 겹치지 않는 이름 접미사를 만든다.
 * 같은 AZ가 다시 나오면 번호를 붙인다. 예: [2a, 2c, 2a] → ["a", "c", "a-2"]
 * 기존 이름이 바뀌지 않도록, 새 서브넷은 목록 끝에 추가한다.
 */
export function subnetSuffixes(subnets: SubnetSpec[]): string[] {
  const countByAz = new Map<string, number>();
  return subnets.map(({ az }) => {
    const count = (countByAz.get(az) ?? 0) + 1;
    countByAz.set(az, count);
    const suffix = azSuffix(az);
    return count === 1 ? suffix : `${suffix}-${count}`;
  });
}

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

/** ap-northeast-2a → a */
export function azSuffix(az: string): string {
  return az.slice(-1);
}

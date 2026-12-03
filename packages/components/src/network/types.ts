export const NAT_GATEWAY_MODES = ["none", "single", "perAz"] as const;
export type NatGatewayMode = (typeof NAT_GATEWAY_MODES)[number];

export function isNatGatewayMode(value: string): value is NatGatewayMode {
  return (NAT_GATEWAY_MODES as readonly string[]).includes(value);
}

export interface SubnetSpec {
  az: string;
  cidr: string;
}

export interface SubnetGroupSpec {
  name: string;
  public: boolean;
  mapPublicIpOnLaunch?: boolean;
  subnets: SubnetSpec[];
}

export type NameFn = (name: string) => string;

const AZ_NAME_PATTERN = /^[a-z]{2}(-[a-z]+)+-\d+[a-z]$/;

export function isAzName(az: string): boolean {
  return AZ_NAME_PATTERN.test(az);
}

export function azSuffix(az: string): string {
  if (!isAzName(az)) {
    throw new Error(`AZ 이름 형식이 올바르지 않습니다 (예: ap-northeast-2a): "${az}"`);
  }
  return az.slice(-1);
}

export function subnetSuffixes(subnets: SubnetSpec[]): string[] {
  const countByAz = new Map<string, number>();
  return subnets.map(({ az }) => {
    const count = (countByAz.get(az) ?? 0) + 1;
    countByAz.set(az, count);
    const suffix = azSuffix(az);
    return count === 1 ? suffix : `${suffix}-${count}`;
  });
}

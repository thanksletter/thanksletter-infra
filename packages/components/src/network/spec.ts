export const NAT_GATEWAY_MODES = ["none", "single", "perAz"] as const;
export type NatGatewayMode = (typeof NAT_GATEWAY_MODES)[number];

export function isNatGatewayMode(value: unknown): value is NatGatewayMode {
  return (NAT_GATEWAY_MODES as readonly unknown[]).includes(value);
}

export const SUBNET_EGRESS = ["internet", "nat", "none"] as const;
export type SubnetEgress = (typeof SUBNET_EGRESS)[number];

export function isSubnetEgress(value: unknown): value is SubnetEgress {
  return (SUBNET_EGRESS as readonly unknown[]).includes(value);
}

export interface SubnetSpec {
  az: string;
  cidr: string;
  name?: string;
}

export interface SubnetGroupSpec {
  name: string;
  egress: SubnetEgress;
  mapPublicIpOnLaunch?: boolean;
  subnets: SubnetSpec[];
}

export interface NetworkSpec {
  vpcCidr: string;
  natGateways: NatGatewayMode;
  natGatewayAz?: string;
  subnetGroups: SubnetGroupSpec[];
  protect?: boolean;
}

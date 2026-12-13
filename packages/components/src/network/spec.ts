export const NAT_GATEWAY_MODES = ["none", "single", "perAz"] as const;
export type NatGatewayMode = (typeof NAT_GATEWAY_MODES)[number];

export const SUBNET_EGRESS = ["internet", "nat", "none"] as const;
export type SubnetEgress = (typeof SUBNET_EGRESS)[number];

export interface SubnetSpec {
  az: string;
  cidr: string;
  name: string | null;
}

export interface SubnetGroupSpec {
  name: string;
  egress: SubnetEgress;
  mapPublicIpOnLaunch: boolean;
  subnets: SubnetSpec[];
}

export interface NetworkSpec {
  vpcCidr: string;
  natGateways: NatGatewayMode;
  natGatewayAz: string | null;
  subnetGroups: SubnetGroupSpec[];
  protect: boolean;
}

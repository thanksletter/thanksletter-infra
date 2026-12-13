export const LOAD_BALANCER_SCHEMES = ["internet-facing", "internal"] as const;
export type LoadBalancerScheme = (typeof LOAD_BALANCER_SCHEMES)[number];

export interface LoadBalancerSpec {
  scheme: LoadBalancerScheme;
  subnetGroup: string;
  idleTimeout: number;
  protect: boolean;
}

export type LoadBalancersSpec = Record<string, LoadBalancerSpec>;

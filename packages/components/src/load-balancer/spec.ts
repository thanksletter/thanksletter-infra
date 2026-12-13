export const LOAD_BALANCER_SCHEMES = ["internet-facing", "internal"] as const;
export type LoadBalancerScheme = (typeof LOAD_BALANCER_SCHEMES)[number];
export const LOAD_BALANCER_INGRESSES = ["internet", "cloudfront"] as const;
export type LoadBalancerIngress = (typeof LOAD_BALANCER_INGRESSES)[number];

export interface LoadBalancerSpec {
  scheme: LoadBalancerScheme;
  ingress: LoadBalancerIngress;
  subnetGroup: string;
  idleTimeout: number;
  protect: boolean;
}

export type LoadBalancersSpec = Record<string, LoadBalancerSpec>;

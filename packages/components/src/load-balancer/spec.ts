export interface LoadBalancerSpec {
  subnetGroup: string;
  idleTimeout?: number;
  protect?: boolean;
}

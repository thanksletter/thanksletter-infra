import * as pulumi from "@pulumi/pulumi";
import {
  type CertificateSpec,
  type LoadBalancerSpec,
  type NetworkSpec,
  parseCertificateSpec,
  parseLoadBalancerSpec,
  parseNetworkSpec,
  validateLoadBalancerSpec,
} from "@thanksletter/components";

export interface SharedConfig {
  network: NetworkSpec;
  certificate: CertificateSpec;
  loadBalancer: LoadBalancerSpec;
}

export function loadSharedConfig(): SharedConfig {
  const config = new pulumi.Config();
  const network = parseNetworkSpec(config.requireObject<unknown>("network"));
  const loadBalancer = parseLoadBalancerSpec(config.requireObject<unknown>("loadBalancer"));
  validateLoadBalancerSpec(loadBalancer, network);
  return {
    network,
    certificate: parseCertificateSpec(config.requireObject<unknown>("certificate")),
    loadBalancer,
  };
}

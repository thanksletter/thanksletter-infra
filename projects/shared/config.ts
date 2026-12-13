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
  const network = parseNetworkSpec(config.requireObject("network"));
  const loadBalancer = parseLoadBalancerSpec(config.requireObject("loadBalancer"));
  validateLoadBalancerSpec(loadBalancer, network);
  return {
    network,
    certificate: parseCertificateSpec(config.requireObject("certificate")),
    loadBalancer,
  };
}

import * as pulumi from "@pulumi/pulumi";
import {
  type CertificateSpec,
  type LoadBalancersSpec,
  type NetworkSpec,
  parseCertificateSpec,
  parseLoadBalancersSpec,
  parseNetworkSpec,
  validateLoadBalancersSpec,
} from "@thanksletter/components";

export interface SharedConfig {
  network: NetworkSpec;
  certificate: CertificateSpec;
  loadBalancers: LoadBalancersSpec;
}

export function loadSharedConfig(): SharedConfig {
  const config = new pulumi.Config();
  const network = parseNetworkSpec(config.requireObject("network"));
  const loadBalancers = parseLoadBalancersSpec(config.requireObject("loadBalancers"));
  validateLoadBalancersSpec(loadBalancers, network);
  return {
    network,
    certificate: parseCertificateSpec(config.requireObject("certificate")),
    loadBalancers,
  };
}

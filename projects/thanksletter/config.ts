import * as pulumi from "@pulumi/pulumi";
import {
  type CertificateSpec,
  type EnvironmentsSpec,
  type LoadBalancersSpec,
  type NetworkSpec,
  parseCertificateSpec,
  parseEnvironmentsSpec,
  parseLoadBalancersSpec,
  parseNetworkSpec,
  validateEnvironmentsSpec,
  validateLoadBalancersSpec,
} from "@thanksletter/components";

export interface ThanksletterConfig {
  network: NetworkSpec;
  certificate: CertificateSpec;
  loadBalancers: LoadBalancersSpec;
  environments: EnvironmentsSpec;
}

export function loadThanksletterConfig(): ThanksletterConfig {
  const config = new pulumi.Config();
  const network = parseNetworkSpec(config.requireObject("network"));
  const loadBalancers = parseLoadBalancersSpec(config.requireObject("loadBalancers"));
  validateLoadBalancersSpec(loadBalancers, network);
  const environments = parseEnvironmentsSpec(config.requireObject("environments"));
  validateEnvironmentsSpec(environments, loadBalancers);
  return {
    network,
    certificate: parseCertificateSpec(config.requireObject("certificate")),
    loadBalancers,
    environments,
  };
}

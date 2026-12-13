import * as pulumi from "@pulumi/pulumi";
import {
  type BucketsSpec,
  type CertificateSpec,
  type EnvironmentsSpec,
  type GithubActionsRolesSpec,
  type LoadBalancersSpec,
  type NetworkSpec,
  type RepositoriesSpec,
  parseBucketsSpec,
  parseCertificateSpec,
  parseEnvironmentsSpec,
  parseGithubActionsRolesSpec,
  parseLoadBalancersSpec,
  parseNetworkSpec,
  parseRepositoriesSpec,
  validateEnvironmentsSpec,
  validateLoadBalancersSpec,
} from "@thanksletter/components";

export interface ThanksletterConfig {
  network: NetworkSpec;
  certificate: CertificateSpec;
  loadBalancers: LoadBalancersSpec;
  repositories: RepositoriesSpec;
  buckets: BucketsSpec;
  githubActionsRoles: GithubActionsRolesSpec;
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
    repositories: parseRepositoriesSpec(config.requireObject("repositories")),
    buckets: parseBucketsSpec(config.requireObject("buckets")),
    githubActionsRoles: parseGithubActionsRolesSpec(config.requireObject("githubActionsRoles")),
    environments,
  };
}

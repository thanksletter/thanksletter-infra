import * as pulumi from "@pulumi/pulumi";
import {
  type BucketsSpec,
  type CertificateSpec,
  type ContainerPortsSpec,
  type EnvironmentsSpec,
  type GithubActionsRolesSpec,
  type LoadBalancersSpec,
  type NetworkSpec,
  type RepositoriesSpec,
  type ServicesSpec,
  parseBucketsSpec,
  parseCertificateSpec,
  parseContainerPortsSpec,
  parseEnvironmentsSpec,
  parseGithubActionsRolesSpec,
  parseLoadBalancersSpec,
  parseNetworkSpec,
  parseRepositoriesSpec,
  parseServicesSpec,
  validateContainerPortsSpec,
  validateGithubActionsRolesSpec,
  validateEnvironmentsSpec,
  validateLoadBalancersSpec,
  validateServicesSpec,
} from "@thanksletter/components";

export interface ThanksletterConfig {
  network: NetworkSpec;
  certificate: CertificateSpec;
  loadBalancers: LoadBalancersSpec;
  repositories: RepositoriesSpec;
  buckets: BucketsSpec;
  githubActionsRoles: GithubActionsRolesSpec;
  environments: EnvironmentsSpec;
  services: ServicesSpec;
  containerPorts: pulumi.Output<ContainerPortsSpec>;
}

export function loadThanksletterConfig(): ThanksletterConfig {
  const config = new pulumi.Config();
  const network = parseNetworkSpec(config.requireObject("network"));
  const buckets = parseBucketsSpec(config.requireObject("buckets"));
  const loadBalancers = parseLoadBalancersSpec(config.requireObject("loadBalancers"));
  validateLoadBalancersSpec(loadBalancers, network, buckets);
  const environments = parseEnvironmentsSpec(config.requireObject("environments"));
  validateEnvironmentsSpec(environments, loadBalancers);
  const certificate = parseCertificateSpec(config.requireObject("certificate"));
  const repositories = parseRepositoriesSpec(config.requireObject("repositories"));
  const services = parseServicesSpec(config.requireObject("services"));
  validateServicesSpec(services, { network, certificate, loadBalancers, repositories, environments });
  const githubActionsRoles = parseGithubActionsRolesSpec(config.requireObject("githubActionsRoles"));
  validateGithubActionsRolesSpec(githubActionsRoles, { repositories, services });
  return {
    network,
    certificate,
    loadBalancers,
    repositories,
    buckets,
    githubActionsRoles,
    environments,
    services,
    containerPorts: config.requireSecretObject<unknown>("containerPorts").apply((value) => {
      const containerPorts = parseContainerPortsSpec(value);
      validateContainerPortsSpec(containerPorts, services);
      return containerPorts;
    }),
  };
}

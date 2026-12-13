import * as pulumi from "@pulumi/pulumi";
import {
  type BucketsSpec,
  type CertificateSpec,
  type ContainerPortsSpec,
  type DatabaseSecretsSpec,
  type DatabasesSpec,
  type DistributionSecretsSpec,
  type DistributionsSpec,
  type EnvironmentsSpec,
  type GithubActionsRolesSpec,
  type LoadBalancersSpec,
  type NetworkSpec,
  type RepositoriesSpec,
  type ServicesSpec,
  parseBucketsSpec,
  parseCertificateSpec,
  parseContainerPortsSpec,
  parseDatabaseSecretsSpec,
  parseDatabasesSpec,
  parseDistributionSecretsSpec,
  parseDistributionsSpec,
  parseEnvironmentsSpec,
  parseGithubActionsRolesSpec,
  parseLoadBalancersSpec,
  parseNetworkSpec,
  parseRepositoriesSpec,
  parseServicesSpec,
  validateContainerPortsSpec,
  validateDatabaseSecretsSpec,
  validateDatabasesSpec,
  validateDistributionSecretsSpec,
  validateDistributionsSpec,
  validateGithubActionsRolesSpec,
  validateEnvironmentsSpec,
  validateLoadBalancersSpec,
  validateServicesSpec,
  type WebAclsSpec,
  parseWebAclsSpec,
  validateWebAclsSpec,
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
  databases: DatabasesSpec;
  databaseSecrets: pulumi.Output<DatabaseSecretsSpec>;
  distributions: DistributionsSpec;
  distributionSecrets: pulumi.Output<DistributionSecretsSpec>;
  webAcls: WebAclsSpec;
}

export function loadThanksletterConfig(): ThanksletterConfig {
  const config = new pulumi.Config();
  const network = parseNetworkSpec(config.requireObject("network"));
  const loadBalancers = parseLoadBalancersSpec(config.requireObject("loadBalancers"));
  validateLoadBalancersSpec(loadBalancers, network);
  const environments = parseEnvironmentsSpec(config.requireObject("environments"));
  validateEnvironmentsSpec(environments, loadBalancers);
  const certificate = parseCertificateSpec(config.requireObject("certificate"));
  const distributions = parseDistributionsSpec(config.requireObject("distributions"));
  validateDistributionsSpec(distributions, { certificate, loadBalancers, environments });
  const webAcls = parseWebAclsSpec(config.requireObject("webAcls"));
  validateWebAclsSpec(webAcls, distributions);
  const repositories = parseRepositoriesSpec(config.requireObject("repositories"));
  const services = parseServicesSpec(config.requireObject("services"));
  validateServicesSpec(services, { network, certificate, loadBalancers, repositories, environments });
  const githubActionsRoles = parseGithubActionsRolesSpec(config.requireObject("githubActionsRoles"));
  validateGithubActionsRolesSpec(githubActionsRoles, { repositories, services });
  const databases = parseDatabasesSpec(config.requireObject("databases"));
  validateDatabasesSpec(databases, { network, services });
  return {
    network,
    certificate,
    loadBalancers,
    repositories,
    buckets: parseBucketsSpec(config.requireObject("buckets")),
    githubActionsRoles,
    environments,
    services,
    containerPorts: config.requireSecretObject<unknown>("containerPorts").apply((value) => {
      const containerPorts = parseContainerPortsSpec(value);
      validateContainerPortsSpec(containerPorts, services);
      return containerPorts;
    }),
    databases,
    databaseSecrets: config.requireSecretObject<unknown>("databaseSecrets").apply((value) => {
      const databaseSecrets = parseDatabaseSecretsSpec(value);
      validateDatabaseSecretsSpec(databaseSecrets, databases);
      return databaseSecrets;
    }),
    distributions,
    distributionSecrets: config.requireSecretObject<unknown>("distributionSecrets").apply((value) => {
      const distributionSecrets = parseDistributionSecretsSpec(value);
      validateDistributionSecretsSpec(distributionSecrets, distributions);
      return distributionSecrets;
    }),
    webAcls,
  };
}

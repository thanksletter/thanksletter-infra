import * as pulumi from "@pulumi/pulumi";
import {
  parseBucketsSpec,
  parseMemorySecretsSpec,
  parseMemoriesSpec,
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
  validateMemorySecretsSpec,
  validateMemoriesSpec,
  validateContainerPortsSpec,
  validateDatabaseSecretsSpec,
  validateDatabasesSpec,
  validateDistributionSecretsSpec,
  validateDistributionsSpec,
  validateGithubActionsRolesSpec,
  validateEnvironmentsSpec,
  validateLoadBalancersSpec,
  validateServicesSpec,
  parseWebAclsSpec,
  validateWebAclsSpec,
} from "@thanksletter/components";

export function loadThanksletterConfig() {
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
  const buckets = parseBucketsSpec(config.requireObject("buckets"));
  const memories = parseMemoriesSpec(config.requireObject("memories"));
  validateMemoriesSpec(memories, { network, services, buckets });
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
    databases,
    databaseSecrets: config.requireSecretObject<unknown>("databaseSecrets").apply((value) => {
      const databaseSecrets = parseDatabaseSecretsSpec(value);
      validateDatabaseSecretsSpec(databaseSecrets, databases);
      return databaseSecrets;
    }),
    memories,
    memorySecrets: config.requireSecretObject<unknown>("memorySecrets").apply((value) => {
      const memorySecrets = parseMemorySecretsSpec(value);
      validateMemorySecretsSpec(memorySecrets, memories);
      return memorySecrets;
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

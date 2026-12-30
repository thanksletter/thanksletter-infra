import * as pulumi from "@pulumi/pulumi";
import {
  parseAccessGroupsSpec,
  parseAccessUserSecretsSpec,
  parseAccessUsersSpec,
  parseBastionsSpec,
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
  parseLoggingsSpec,
  parseMonitoringsSpec,
  parseNetworkSpec,
  parseRepositoriesSpec,
  parseServicesSpec,
  validateAccessGroupsSpec,
  validateAccessUserSecretsSpec,
  validateAccessUsersSpec,
  validateBastionsSpec,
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
  validateLoggingsSpec,
  validateMonitoringsSpec,
  validateServiceBuckets,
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
  validateServiceBuckets(services, buckets);
  const memories = parseMemoriesSpec(config.requireObject("memories"));
  validateMemoriesSpec(memories, { network, services, buckets });
  const bastions = parseBastionsSpec(config.requireObject("bastions"));
  validateBastionsSpec(bastions, { network, databases, memories });
  const loggings = parseLoggingsSpec(config.requireObject("loggings"));
  validateLoggingsSpec(loggings, { network, services });
  const monitorings = parseMonitoringsSpec(config.requireObject("monitorings"));
  validateMonitoringsSpec(monitorings, { network, services, loggings });
  const accessGroups = parseAccessGroupsSpec(config.requireObject("accessGroups"));
  validateAccessGroupsSpec(accessGroups, bastions);
  const accessUsers = parseAccessUsersSpec(config.requireObject("accessUsers"));
  validateAccessUsersSpec(accessUsers, accessGroups);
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
    bastions,
    loggings,
    monitorings,
    accessGroups,
    accessUsers,
    accessUserSecrets: config.requireSecretObject<unknown>("accessUserSecrets").apply((value) => {
      const accessUserSecrets = parseAccessUserSecretsSpec(value);
      validateAccessUserSecretsSpec(accessUserSecrets, accessUsers);
      return accessUserSecrets;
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

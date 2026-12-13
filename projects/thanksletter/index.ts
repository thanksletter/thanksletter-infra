import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import {
  AliasRecords,
  Bucket,
  Certificate,
  Cluster,
  Distribution,
  distributionAliases,
  distributionRedirects,
  type DistributionSecretsSpec,
  type ContainerPortsSpec,
  Database,
  type DatabaseSecretsSpec,
  type EcsDeploySpec,
  type EcsDeployTargets,
  type Env,
  envName,
  FargateService,
  GithubActionsRole,
  GithubOidcProvider,
  ORIGIN_VERIFY_HEADER,
  type OriginVerify,
  LoadBalancer,
  Network,
  Repository,
  resourceName,
  WebAcl,
  webAclFor,
} from "@thanksletter/components";
import { loadThanksletterConfig } from "./config";

const EDGE_REGION = "us-east-1";

const config = loadThanksletterConfig();

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message);
  }
  return value;
}

function createEach<S, R>(specs: Record<string, S>, create: (key: string, spec: S) => R): Map<string, R> {
  return new Map(Object.entries(specs).map(([key, spec]) => [key, create(key, spec)]));
}

function outputsOf<R, V>(resources: Map<string, R>, pick: (resource: R) => V): Record<string, V> {
  return Object.fromEntries([...resources].map(([key, resource]) => [key, pick(resource)]));
}

const network = new Network(resourceName("network"), config.network);
const certificate = new Certificate(resourceName("certificate"), {
  ...config.certificate,
  createValidationRecords: true,
});
const edgeProvider = new aws.Provider(resourceName("us-east-1"), { region: EDGE_REGION });
const edgeCertificate = new Certificate(
  resourceName("edge-certificate"),
  { ...config.certificate, createValidationRecords: false },
  { providers: { aws: edgeProvider }, dependsOn: [certificate] },
);
const loadBalancers = createEach(
  config.loadBalancers,
  (key, spec) =>
    new LoadBalancer(resourceName(`alb-${key}`), {
      ...spec,
      vpcId: network.vpcId,
      vpcCidr: config.network.vpcCidr,
      subnetIds: Object.values(network.subnetIds[spec.subnetGroup]),
      certificateArn: certificate.certificateArn,
    }),
);
const repositories = createEach(
  config.repositories,
  (key, spec) => new Repository(resourceName(`ecr-${key}`), { ...spec, repositoryName: resourceName(key) }),
);
const buckets = createEach(
  config.buckets,
  (key, spec) => new Bucket(resourceName(`s3-${key}`), { ...spec, bucketName: resourceName(key) }),
);

function requireLoadBalancer(key: string): LoadBalancer {
  return required(loadBalancers.get(key), `${key} 로드 밸런서가 없습니다.`);
}

function requireRepository(key: string): Repository {
  return required(repositories.get(key), `${key} 컨테이너 저장소가 없습니다.`);
}

function requireContainerPort(ports: ContainerPortsSpec, key: string, env: Env): number {
  return required(ports[key]?.get(env), `${key} 서비스의 ${env} 컨테이너 포트가 없습니다.`);
}

function requireDistributionSecret(secrets: DistributionSecretsSpec, key: string): DistributionSecretsSpec[string] {
  return required(secrets[key], `${key} 배포의 비밀 설정이 없습니다.`);
}

function originVerify(env: Env, loadBalancer: string): OriginVerify | null {
  const key = config.environments.get(env)?.dns?.distribution ?? null;
  if (key === null || config.distributions[key]?.loadBalancer !== loadBalancer) {
    return null;
  }
  return {
    header: ORIGIN_VERIFY_HEADER,
    token: config.distributionSecrets.apply((secrets) => requireDistributionSecret(secrets, key).originVerifyToken),
  };
}

const webAcls = createEach(
  config.webAcls,
  (key, spec) =>
    new WebAcl(
      resourceName(`waf-${key}`),
      { ...spec, webAclName: resourceName(`waf-${key}`) },
      { providers: { aws: edgeProvider } },
    ),
);

function webAclArnFor(distribution: string): pulumi.Output<string> | null {
  const key = webAclFor(config.webAcls, distribution);
  return key === null ? null : (webAcls.get(key)?.arn ?? null);
}

const distributions = createEach(config.distributions, (key, spec) => {
  const loadBalancer = requireLoadBalancer(spec.loadBalancer);
  return new Distribution(resourceName(`cdn-${key}`), {
    ...spec,
    zoneName: config.certificate.zoneName,
    aliases: distributionAliases(config.environments, key),
    redirects: distributionRedirects(config.environments, key),
    certificateArn: edgeCertificate.certificateArn,
    loadBalancerDnsName: loadBalancer.dnsName,
    loadBalancerZoneId: loadBalancer.zoneId,
    originVerifyToken: config.distributionSecrets.apply(
      (secrets) => requireDistributionSecret(secrets, key).originVerifyToken,
    ),
    webAclArn: webAclArnFor(key),
  });
});

function requireDistribution(key: string): Distribution {
  return required(distributions.get(key), `${key} 배포가 없습니다.`);
}

const cluster = new Cluster(resourceName("cluster"), {
  clusterName: resourceName("cluster"),
  containerInsights: false,
});
const region = aws.config.requireRegion();
const services = new Map(Object.entries(config.services).flatMap(([key, spec]) => {
  const loadBalancer = requireLoadBalancer(spec.loadBalancer);
  const repository = requireRepository(spec.repository);
  return [...spec.environments].map(([env, environment]) => {
    const service = new FargateService(envName(env, key), {
      ...spec,
      ...environment,
      serviceName: envName(env, key),
      containerName: key,
      region,
      clusterArn: cluster.arn,
      vpcId: network.vpcId,
      subnetIds: Object.values(network.subnetIds[spec.subnetGroup]),
      loadBalancerSecurityGroupId: loadBalancer.securityGroupId,
      listenerArn: loadBalancer.httpsListenerArn,
      repositoryUrl: repository.repositoryUrl,
      initialImageTag: `${env}-initial`,
      containerPort: config.containerPorts.apply((ports) => requireContainerPort(ports, key, env)),
      originVerify: originVerify(env, spec.loadBalancer),
    });
    return [envName(env, key), service] as const;
  });
}));

function requireService(key: string, env: Env): FargateService {
  return required(services.get(envName(env, key)), `${key} 서비스의 ${env} 환경이 없습니다.`);
}

function ecsDeployTargets(spec: EcsDeploySpec | null): EcsDeployTargets | null {
  if (spec === null) {
    return null;
  }
  const targets = Object.entries(spec.services).flatMap(([key, envs]) => envs.map((env) => requireService(key, env)));
  return {
    repositoryArns: spec.repositories.map((key) => requireRepository(key).arn),
    serviceArns: targets.map((service) => service.serviceArn),
    executionRoleArns: targets.map((service) => service.executionRoleArn),
  };
}

function requireDatabaseSecret(secrets: DatabaseSecretsSpec, key: string): DatabaseSecretsSpec[string] {
  return required(secrets[key], `${key} 데이터베이스의 비밀 설정이 없습니다.`);
}

const databases = createEach(config.databases, (key, spec) => {
  const secret = config.databaseSecrets.apply((secrets) => requireDatabaseSecret(secrets, key));
  return new Database(resourceName(`db-${key}`), {
    ...spec,
    identifier: resourceName(key),
    vpcId: network.vpcId,
    subnetIds: Object.values(network.subnetIds[spec.subnetGroup]),
    clientSecurityGroupIds: spec.clients.flatMap((client) =>
      [...config.services[client].environments.keys()].map((env) => requireService(client, env).securityGroupId),
    ),
    port: secret.port,
    masterUsername: secret.masterUsername,
    backupWindow: secret.backupWindow,
    maintenanceWindow: secret.maintenanceWindow,
  });
});

const githubOidcProvider = new GithubOidcProvider(resourceName("github-oidc"), {
  protect: Object.values(config.githubActionsRoles).some((spec) => spec.protect),
});
const githubActionsRoles = createEach(
  config.githubActionsRoles,
  (key, spec) =>
    new GithubActionsRole(resourceName(`github-${key}`), {
      ...spec,
      roleName: resourceName(`github-${key}`),
      providerArn: githubOidcProvider.arn,
      ecsDeployTargets: ecsDeployTargets(spec.ecsDeploy),
    }),
);

const environmentRecords = [...config.environments].flatMap(([env, spec]) => {
  if (spec.dns === null) {
    return [];
  }
  const target =
    spec.dns.distribution === null
      ? requireLoadBalancer(spec.dns.loadBalancer)
      : requireDistribution(spec.dns.distribution);
  const records = new AliasRecords(envName(env, "dns"), {
    zoneName: spec.dns.zoneName,
    records: [...spec.dns.records, ...spec.dns.redirects],
    target:
      target instanceof Distribution
        ? { dnsName: target.domainName, zoneId: target.hostedZoneId }
        : { dnsName: target.dnsName, zoneId: target.zoneId },
    ipv6: target instanceof Distribution,
  });
  return [[env, records.fqdns] as const];
});

export const vpcId = network.vpcId;
export const subnetIds = network.subnetIds;
export const natGatewayIds = network.natGatewayIds;
export const certificateArn = pulumi.secret(certificate.certificateArn);
export const loadBalancerDnsNames = outputsOf(loadBalancers, (loadBalancer) => loadBalancer.dnsName);
export const repositoryUrls = pulumi.secret(outputsOf(repositories, (repository) => repository.repositoryUrl));
export const bucketNames = outputsOf(buckets, (bucket) => bucket.bucketName);
export const githubActionsRoleArns = pulumi.secret(outputsOf(githubActionsRoles, (role) => role.arn));
export const domains = Object.fromEntries(environmentRecords);
export const distributionDomainNames = outputsOf(distributions, (distribution) => distribution.domainName);
export const webAclArns = pulumi.secret(outputsOf(webAcls, (webAcl) => webAcl.arn));
export const clusterName = cluster.clusterName;
export const databaseEndpoints = pulumi.secret(outputsOf(databases, (database) => database.endpoint));
export const databaseSecretArns = pulumi.secret(outputsOf(databases, (database) => database.masterUserSecretArn));
export const serviceTaskFamilies = outputsOf(services, (service) => service.taskDefinitionFamily);

import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import {
  AccessAttributes,
  AccessGroup,
  type AccessUserSecretsSpec,
  AccessUser,
  AliasRecords,
  Bastion,
  Bucket,
  MemoryServer,
  type MemorySecretsSpec,
  Certificate,
  Cluster,
  Distribution,
  distributionAliases,
  distributionDomain,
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
  LoggingServer,
  logProducerName,
  logTopicName,
  metricsVariables,
  MonitoringServer,
  Network,
  Repository,
  resourceName,
  WebAcl,
  webAclFor,
} from "@thanksletter/components";
import { loadThanksletterConfig } from "./config";

const EDGE_REGION = "us-east-1";

const config = loadThanksletterConfig();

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
const loadBalancers = new Map(
  Object.entries(config.loadBalancers).map(([key, spec]) => [
    key,
    new LoadBalancer(resourceName(`alb-${key}`), {
      ...spec,
      vpcId: network.vpcId,
      vpcCidr: config.network.vpcCidr,
      subnetIds: Object.values(network.subnetIds[spec.subnetGroup]),
      certificateArn: certificate.certificateArn,
    }),
  ]),
);

const repositories = new Map(
  Object.entries(config.repositories).map(([key, spec]) => [
    key,
    new Repository(resourceName(`ecr-${key}`), { ...spec, repositoryName: resourceName(key) }),
  ]),
);

const buckets = new Map(
  Object.entries(config.buckets).map(([key, spec]) => [
    key,
    new Bucket(resourceName(`s3-${key}`), { ...spec, bucketName: resourceName(key) }),
  ]),
);

function requireBucket(key: string): Bucket {
  const bucket = buckets.get(key);
  if (bucket === undefined) {
    throw new Error(`${key} 버킷이 없습니다.`);
  }
  return bucket;
}

function requireLoadBalancer(key: string): LoadBalancer {
  const loadBalancer = loadBalancers.get(key);
  if (loadBalancer === undefined) {
    throw new Error(`${key} 로드 밸런서가 없습니다.`);
  }
  return loadBalancer;
}

function requireRepository(key: string): Repository {
  const repository = repositories.get(key);
  if (repository === undefined) {
    throw new Error(`${key} 컨테이너 저장소가 없습니다.`);
  }
  return repository;
}

function requireContainerPort(ports: ContainerPortsSpec, key: string, env: Env): number {
  const port = ports[key]?.get(env);
  if (port === undefined) {
    throw new Error(`${key} 서비스의 ${env} 컨테이너 포트가 없습니다.`);
  }
  return port;
}

function requireDistributionSecret(secrets: DistributionSecretsSpec, key: string): DistributionSecretsSpec[string] {
  const secret = secrets[key];
  if (secret === undefined) {
    throw new Error(`${key} 배포의 비밀 설정이 없습니다.`);
  }
  return secret;
}

function originVerify(env: Env, loadBalancer: string, hosts: string[]): OriginVerify | null {
  const dns = config.environments
    .get(env)
    ?.dns.find((candidate) => hosts.some((host) => candidate.records.includes(host)));
  const key = dns?.distribution ?? null;
  if (key === null || config.distributions[key]?.loadBalancer !== loadBalancer) {
    return null;
  }
  return {
    header: ORIGIN_VERIFY_HEADER,
    token: config.distributionSecrets.apply((secrets) => requireDistributionSecret(secrets, key).originVerifyToken),
  };
}

const webAcls = new Map(
  Object.entries(config.webAcls).map(([key, spec]) => [
    key,
    new WebAcl(
      resourceName(`waf-${key}`),
      { ...spec, webAclName: resourceName(`waf-${key}`) },
      { providers: { aws: edgeProvider } },
    ),
  ]),
);

function webAclArnFor(distribution: string): pulumi.Output<string> | null {
  const key = webAclFor(config.webAcls, distribution);
  return key === null ? null : (webAcls.get(key)?.arn ?? null);
}

function requireDistributionDomain(key: string): string {
  const domain = distributionDomain(config.environments, key);
  if (domain === null) {
    throw new Error(`${key} 배포를 가리키는 환경 DNS 레코드가 없습니다.`);
  }
  return domain;
}

const distributions = new Map(
  Object.entries(config.distributions).map(([key, spec]) => {
    const loadBalancer = requireLoadBalancer(spec.loadBalancer);
    return [
      key,
      new Distribution(resourceName(`cdn-${key}`), {
        ...spec,
        zoneName: config.certificate.zoneName,
        aliases: distributionAliases(config.environments, key),
        redirects: distributionRedirects(config.environments, key),
        pathOrigins: spec.pathOrigins.map((pathOrigin) => ({
          path: pathOrigin.path,
          domain: requireDistributionDomain(pathOrigin.distribution),
        })),
        basicAuthCredentials: spec.basicAuth
          ? config.distributionSecrets.apply((secrets) => {
              const secret = requireDistributionSecret(secrets, key);
              return { username: secret.basicAuthUsername ?? "", password: secret.basicAuthPassword ?? "" };
            })
          : null,
        certificateArn: edgeCertificate.certificateArn,
        loadBalancerDnsName: loadBalancer.dnsName,
        loadBalancerZoneId: loadBalancer.zoneId,
        originVerifyToken: config.distributionSecrets.apply(
          (secrets) => requireDistributionSecret(secrets, key).originVerifyToken,
        ),
        webAclArn: webAclArnFor(key),
      }),
    ] as const;
  }),
);

function requireDistribution(key: string): Distribution {
  const distribution = distributions.get(key);
  if (distribution === undefined) {
    throw new Error(`${key} 배포가 없습니다.`);
  }
  return distribution;
}

const cluster = new Cluster(resourceName("cluster"), {
  clusterName: resourceName("cluster"),
  containerInsights: false,
});
const region = aws.config.requireRegion();

const MEMORY_AMI_PARAMETER = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64";

function requireMemorySecret(secrets: MemorySecretsSpec, key: string): MemorySecretsSpec[string] {
  const secret = secrets[key];
  if (secret === undefined) {
    throw new Error(`${key} 메모리 저장소의 비밀 설정이 없습니다.`);
  }
  return secret;
}

const memoryAmiId = aws.ssm.getParameterOutput({ name: MEMORY_AMI_PARAMETER }).value;
const memories = new Map(
  Object.entries(config.memories).map(([key, spec]) => [
    key,
    new MemoryServer(resourceName(`redis-${key}`), {
      ...spec,
      name: resourceName(`redis-${key}`),
      region,
      amiId: memoryAmiId,
      vpcId: network.vpcId,
      subnetId: network.subnetIdIn(spec.subnetGroup, spec.az),
      routeTableIds: network.routeTableIdsIn(spec.subnetGroup),
      artifactBucketName: requireBucket(spec.artifactBucket).bucketName,
      artifactBucketArn: requireBucket(spec.artifactBucket).arn,
      settings: config.memorySecrets.apply((secrets) => requireMemorySecret(secrets, key)),
    }),
  ]),
);

interface MemoryClient {
  environmentVariables: pulumi.Input<Record<string, string>>;
  secretArnVariables: Record<string, pulumi.Input<string>>;
  redeployTriggers: Record<string, pulumi.Input<string>>;
}

function memoryClient(service: string, env: Env): MemoryClient {
  const found = Object.entries(config.memories).find(
    ([, spec]) => spec.clients.includes(service) && spec.environments.includes(env),
  );
  const memory = found === undefined ? undefined : memories.get(found[0]);
  const secretArn = memory?.secretArns[env];
  const secretVersionId = memory?.secretVersionIds[env];
  if (memory === undefined || secretArn === undefined || secretVersionId === undefined) {
    return { environmentVariables: {}, secretArnVariables: {}, redeployTriggers: {} };
  }
  return {
    environmentVariables: pulumi.all({
      REDIS_HOST: memory.endpoint,
      REDIS_PORT: memory.port(env).apply(String),
    }),
    secretArnVariables: { REDIS_PASSWORD: secretArn },
    redeployTriggers: { REDIS_PASSWORD: secretVersionId },
  };
}

const loggings = new Map(
  Object.entries(config.loggings).map(([key, spec]) => [
    key,
    new LoggingServer(resourceName(`log-${key}`), {
      ...spec,
      name: resourceName(`log-${key}`),
      region,
      amiId: memoryAmiId,
      vpcId: network.vpcId,
      subnetId: network.subnetIdIn(spec.subnetGroup, spec.az),
    }),
  ]),
);

function loggingClient(service: string, env: Env): MemoryClient {
  const found = Object.entries(config.loggings).find(
    ([, spec]) => spec.clients.includes(service) && spec.environments.includes(env),
  );
  const logging = found === undefined ? undefined : loggings.get(found[0]);
  const producerSecret = logging?.producerSecrets.get(env);
  if (logging === undefined || producerSecret === undefined) {
    return { environmentVariables: {}, secretArnVariables: {}, redeployTriggers: {} };
  }
  return {
    environmentVariables: pulumi.all({
      LOG_KAFKA_SERVERS: logging.bootstrapServers,
      LOG_KAFKA_TOPIC: logTopicName(env),
      LOG_KAFKA_USERNAME: logProducerName(env),
    }),
    secretArnVariables: { LOG_KAFKA_PASSWORD: producerSecret.arn },
    redeployTriggers: { LOG_KAFKA_PASSWORD: producerSecret.version.versionId },
  };
}

function monitoringClient(service: string, env: Env): MemoryClient {
  const monitored = Object.values(config.monitorings).some(
    (spec) => spec.clients.includes(service) && spec.environments.includes(env),
  );
  return { environmentVariables: monitored ? metricsVariables() : {}, secretArnVariables: {}, redeployTriggers: {} };
}

function serviceClient(service: string, env: Env): MemoryClient {
  const clients = [memoryClient(service, env), loggingClient(service, env), monitoringClient(service, env)];
  return {
    environmentVariables: pulumi
      .all(clients.map((client) => pulumi.output(client.environmentVariables)))
      .apply((variables): Record<string, string> => Object.assign({}, ...variables)),
    secretArnVariables: Object.assign({}, ...clients.map((client) => client.secretArnVariables)),
    redeployTriggers: Object.assign({}, ...clients.map((client) => client.redeployTriggers)),
  };
}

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
      originVerify: originVerify(env, spec.loadBalancer, environment.hosts),
      ...serviceClient(key, env),
      bucketArns: environment.buckets.map((bucket) => requireBucket(bucket).arn),
    });
    return [envName(env, key), service] as const;
  });
}));

function requireService(key: string, env: Env): FargateService {
  const service = services.get(envName(env, key));
  if (service === undefined) {
    throw new Error(`${key} 서비스의 ${env} 환경이 없습니다.`);
  }
  return service;
}

for (const [key, spec] of Object.entries(config.loggings)) {
  for (const client of spec.clients) {
    for (const env of spec.environments) {
      if (config.services[client].environments.has(env)) {
        loggings.get(key)?.allowKafkaClient(`${client}-${env}`, requireService(client, env).securityGroupId);
      }
    }
  }
}

function requireLogging(key: string): LoggingServer {
  const logging = loggings.get(key);
  if (logging === undefined) {
    throw new Error(`${key} 로그 수집 서버가 없습니다.`);
  }
  return logging;
}

for (const [key, spec] of Object.entries(config.monitorings)) {
  const targets = spec.clients.flatMap((client) => spec.environments.map((env) => ({ client, env })));
  const monitoring = new MonitoringServer(resourceName(`monitoring-${key}`), {
    ...spec,
    name: resourceName(`monitoring-${key}`),
    region,
    amiId: memoryAmiId,
    vpcId: network.vpcId,
    subnetId: network.subnetIdIn(spec.subnetGroup, spec.az),
    clusterArn: cluster.arn,
    services: targets.map(({ client, env }) => ({ name: envName(env, client), environment: env })),
    logging: requireLogging(spec.logging),
  });
  for (const { client, env } of targets) {
    monitoring.allowMetrics(`${client}-${env}`, requireService(client, env).securityGroupId);
  }
}

for (const [key, spec] of Object.entries(config.memories)) {
  const memory = memories.get(key);
  for (const client of spec.clients) {
    for (const env of spec.environments) {
      if (memory !== undefined && config.services[client].environments.has(env)) {
        memory.allowClient(env, client, requireService(client, env).securityGroupId);
      }
    }
  }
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
    taskRoleArns: targets.map((service) => service.taskRoleArn),
  };
}
const bastions = new Map(
  Object.entries(config.bastions).map(([key, spec]) => [
    key,
    new Bastion(resourceName(`bastion-${key}`), {
      ...spec,
      name: resourceName(`bastion-${key}`),
      amiId: memoryAmiId,
      vpcId: network.vpcId,
      subnetId: network.subnetIdIn(spec.subnetGroup, spec.az),
    }),
  ]),
);

for (const [key, spec] of Object.entries(config.bastions)) {
  const bastion = bastions.get(key);
  for (const memoryKey of spec.memories) {
    const memory = memories.get(memoryKey);
    for (const env of config.memories[memoryKey].environments) {
      if (bastion !== undefined && memory !== undefined) {
        memory.allowClient(env, `bastion-${key}`, bastion.securityGroupId);
      }
    }
  }
}

function requireBastion(key: string): Bastion {
  const bastion = bastions.get(key);
  if (bastion === undefined) {
    throw new Error(`${key} bastion이 없습니다.`);
  }
  return bastion;
}

function requireDatabaseSecret(secrets: DatabaseSecretsSpec, key: string): DatabaseSecretsSpec[string] {
  const secret = secrets[key];
  if (secret === undefined) {
    throw new Error(`${key} 데이터베이스의 비밀 설정이 없습니다.`);
  }
  return secret;
}

const databases = new Map(
  Object.entries(config.databases).map(([key, spec]) => {
    const secret = config.databaseSecrets.apply((secrets) => requireDatabaseSecret(secrets, key));
    return [
      key,
      new Database(resourceName(`db-${key}`), {
        ...spec,
        identifier: resourceName(key),
        vpcId: network.vpcId,
        subnetIds: Object.values(network.subnetIds[spec.subnetGroup]),
        clientSecurityGroupIds: [
          ...spec.clients.flatMap((client) =>
            [...config.services[client].environments.keys()].map((env) => requireService(client, env).securityGroupId),
          ),
          ...Object.entries(config.bastions)
            .filter(([, bastion]) => bastion.databases.includes(key))
            .map(([bastion]) => requireBastion(bastion).securityGroupId),
        ],
        port: secret.port,
        masterUsername: secret.masterUsername,
        backupWindow: secret.backupWindow,
        maintenanceWindow: secret.maintenanceWindow,
      }),
    ] as const;
  }),
);

const ssoInstance = aws.ssoadmin.getInstancesOutput();
const ssoInstanceArn = ssoInstance.arns.apply((arns) => arns[0]);
const identityStoreId = ssoInstance.identityStoreIds.apply((ids) => ids[0]);
const accountId = aws.getCallerIdentityOutput().accountId;

function bastionMemoryTargets(keys: string[]): { secretArns: pulumi.Output<string>[]; parameterArns: pulumi.Output<string>[] } {
  const targets = [...new Set(keys.flatMap((key) => config.bastions[key].memories))].flatMap((memoryKey) => {
    const memory = memories.get(memoryKey);
    return config.memories[memoryKey].environments.flatMap((env) => {
      const secretArn = memory?.secretArns[env];
      const parameter = memory?.connectionParameters[env];
      return secretArn === undefined || parameter === undefined ? [] : [{ secretArn, parameterArn: parameter.arn }];
    });
  });
  return {
    secretArns: targets.map((target) => target.secretArn),
    parameterArns: targets.map((target) => target.parameterArn),
  };
}

const accessAttributes = new AccessAttributes(resourceName("sso-attributes"), { instanceArn: ssoInstanceArn });

function bastionDatabaseResourceIds(keys: string[]): pulumi.Output<string>[] {
  return [...new Set(keys.flatMap((key) => config.bastions[key].databases))]
    .filter((databaseKey) => config.databases[databaseKey].iamAuthentication)
    .flatMap((databaseKey) => {
      const database = databases.get(databaseKey);
      return database === undefined ? [] : [database.resourceId];
    });
}

const accessGroups = new Map(
  Object.entries(config.accessGroups).map(([key, spec]) => [
    key,
    new AccessGroup(resourceName(`access-${key}`), {
      ...spec,
      name: resourceName(key),
      region,
      instanceArn: ssoInstanceArn,
      identityStoreId,
      accountId,
      bastionInstanceArns: spec.bastions.map((bastion) => requireBastion(bastion).instanceArn),
      ...bastionMemoryTargets(spec.bastions),
      databaseResourceIds: bastionDatabaseResourceIds(spec.bastions),
    }, { dependsOn: [accessAttributes] }),
  ]),
);

function requireAccessGroup(key: string): AccessGroup {
  const group = accessGroups.get(key);
  if (group === undefined) {
    throw new Error(`${key} 접근 그룹이 없습니다.`);
  }
  return group;
}

function requireAccessUserSecret(secrets: AccessUserSecretsSpec, key: string): AccessUserSecretsSpec[string] {
  const secret = secrets[key];
  if (secret === undefined) {
    throw new Error(`${key} 사용자의 비밀 설정이 없습니다.`);
  }
  return secret;
}

const accessUsers = new Map(
  Object.entries(config.accessUsers).map(([key, spec]) => [
    key,
    new AccessUser(resourceName(`user-${key}`), {
      userName: key,
      identityStoreId,
      groupIds: spec.groups.map((group) => requireAccessGroup(group).groupId),
      profile: config.accessUserSecrets.apply((secrets) => requireAccessUserSecret(secrets, key)),
    }),
  ]),
);

const githubOidcProvider = new GithubOidcProvider(resourceName("github-oidc"), {
  protect: Object.values(config.githubActionsRoles).some((spec) => spec.protect),
});
const githubActionsRoles = new Map(
  Object.entries(config.githubActionsRoles).map(([key, spec]) => [
    key,
    new GithubActionsRole(resourceName(`github-${key}`), {
      ...spec,
      roleName: resourceName(`github-${key}`),
      providerArn: githubOidcProvider.arn,
      ecsDeployTargets: ecsDeployTargets(spec.ecsDeploy),
    }),
  ]),
);

const environmentRecords = [...config.environments]
  .filter(([, spec]) => spec.dns.length > 0)
  .map(([env, spec]) => {
  const fqdns = spec.dns.map((dns, index) => {
    const target =
      dns.distribution === null ? requireLoadBalancer(dns.loadBalancer) : requireDistribution(dns.distribution);
    const records = new AliasRecords(index === 0 ? envName(env, "dns") : envName(env, `dns-${dns.records[0]}`), {
      zoneName: dns.zoneName,
      records: [...dns.records, ...dns.redirects],
      target:
        target instanceof Distribution
          ? { dnsName: target.domainName, zoneId: target.hostedZoneId }
          : { dnsName: target.dnsName, zoneId: target.zoneId },
      ipv6: target instanceof Distribution,
    });
    return records.fqdns;
  });
  return [env, pulumi.all(fqdns).apply((lists) => lists.flat())] as const;
});

export const vpcId = network.vpcId;
export const subnetIds = network.subnetIds;
export const natGatewayIds = network.natGatewayIds;
export const certificateArn = pulumi.secret(certificate.certificateArn);
export const loadBalancerDnsNames = Object.fromEntries(
  [...loadBalancers].map(([key, loadBalancer]) => [key, loadBalancer.dnsName]),
);
export const repositoryUrls = pulumi.secret(
  Object.fromEntries([...repositories].map(([key, repository]) => [key, repository.repositoryUrl])),
);
export const bucketNames = Object.fromEntries(
  [...buckets].map(([key, bucket]) => [key, bucket.bucketName]),
);
export const githubActionsRoleArns = pulumi.secret(
  Object.fromEntries([...githubActionsRoles].map(([key, role]) => [key, role.arn])),
);
export const domains = Object.fromEntries(environmentRecords);
export const distributionDomainNames = Object.fromEntries(
  [...distributions].map(([key, distribution]) => [key, distribution.domainName]),
);
export const webAclArns = pulumi.secret(
  Object.fromEntries([...webAcls].map(([key, webAcl]) => [key, webAcl.arn])),
);
export const clusterName = cluster.clusterName;
export const databaseEndpoints = pulumi.secret(
  Object.fromEntries([...databases].map(([key, database]) => [key, database.endpoint])),
);
export const databaseSecretArns = pulumi.secret(
  Object.fromEntries([...databases].map(([key, database]) => [key, database.masterUserSecretArn])),
);
export const serviceTaskFamilies = Object.fromEntries(
  [...services].map(([name, service]) => [name, service.taskDefinitionFamily]),
);
export const memoryEndpoints = pulumi.secret(
  Object.fromEntries([...memories].map(([key, memory]) => [key, memory.endpoint])),
);
export const memorySecretArns = pulumi.secret(
  Object.fromEntries([...memories].map(([key, memory]) => [key, memory.secretArns])),
);
export const accessUserIds = pulumi.secret(
  Object.fromEntries([...accessUsers].map(([key, user]) => [key, user.user.userId])),
);

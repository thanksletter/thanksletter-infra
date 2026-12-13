import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import {
  AliasRecords,
  Bucket,
  Certificate,
  Cluster,
  type ContainerPortsSpec,
  elbAccountId,
  type EcsDeploySpec,
  type EcsDeployTargets,
  type Env,
  envName,
  FargateService,
  GithubActionsRole,
  GithubOidcProvider,
  LoadBalancer,
  Network,
  Repository,
  resourceName,
} from "@thanksletter/components";
import { loadThanksletterConfig } from "./config";

const config = loadThanksletterConfig();

const region = aws.config.requireRegion();
const accountId = aws.getCallerIdentityOutput().accountId;

const buckets = new Map(
  Object.entries(config.buckets).map(([key, spec]) => [
    key,
    new Bucket(resourceName(`s3-${key}`), {
      ...spec,
      bucketName: resourceName(key),
      logDelivery: spec.logDelivery === null ? null : { principalAccountId: elbAccountId(region), accountId },
    }),
  ]),
);

function requireBucket(key: string): Bucket {
  const bucket = buckets.get(key);
  if (bucket === undefined) {
    throw new Error(`${key} 버킷이 없습니다.`);
  }
  return bucket;
}

const network = new Network(resourceName("network"), config.network);
const certificate = new Certificate(resourceName("certificate"), config.certificate);
const loadBalancers = new Map(
  Object.entries(config.loadBalancers).map(([key, spec]) => {
    // 로그 버킷 정책이 먼저 적용되어야 ALB가 access logs 설정을 받아들인다.
    const logBucket = spec.accessLogs === null ? null : requireBucket(spec.accessLogs.bucket);
    const loadBalancer = new LoadBalancer(
      resourceName(`alb-${key}`),
      {
        ...spec,
        accessLogs:
          spec.accessLogs === null || logBucket === null
            ? null
            : { bucketName: logBucket.bucketName, prefix: spec.accessLogs.prefix },
        vpcId: network.vpcId,
        vpcCidr: config.network.vpcCidr,
        subnetIds: Object.values(network.subnetIds[spec.subnetGroup]),
        certificateArn: certificate.certificateArn,
      },
      { dependsOn: logBucket === null ? [] : [logBucket] },
    );
    return [key, loadBalancer] as const;
  }),
);

const repositories = new Map(
  Object.entries(config.repositories).map(([key, spec]) => [
    key,
    new Repository(resourceName(`ecr-${key}`), { ...spec, repositoryName: resourceName(key) }),
  ]),
);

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

const cluster = new Cluster(resourceName("cluster"), {
  clusterName: resourceName("cluster"),
  containerInsights: false,
});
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

const environmentRecords = [...config.environments].flatMap(([env, spec]) => {
  if (spec.dns === null) {
    return [];
  }
  const target = requireLoadBalancer(spec.dns.loadBalancer);
  const records = new AliasRecords(envName(env, "dns"), {
    zoneName: spec.dns.zoneName,
    records: spec.dns.records,
    target: { dnsName: target.dnsName, zoneId: target.zoneId },
  });
  return [[env, records.fqdns] as const];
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
export const clusterName = cluster.clusterName;
export const serviceTaskFamilies = Object.fromEntries(
  [...services].map(([name, service]) => [name, service.taskDefinitionFamily]),
);

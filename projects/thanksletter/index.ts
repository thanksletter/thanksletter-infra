import * as pulumi from "@pulumi/pulumi";
import {
  AliasRecords,
  Bucket,
  Certificate,
  envName,
  LoadBalancer,
  Network,
  Repository,
  resourceName,
} from "@thanksletter/components";
import { loadThanksletterConfig } from "./config";

const config = loadThanksletterConfig();

const network = new Network(resourceName("network"), config.network);
const certificate = new Certificate(resourceName("certificate"), config.certificate);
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

function requireLoadBalancer(key: string): LoadBalancer {
  const loadBalancer = loadBalancers.get(key);
  if (loadBalancer === undefined) {
    throw new Error(`${key} 로드 밸런서가 없습니다.`);
  }
  return loadBalancer;
}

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
export const domains = Object.fromEntries(environmentRecords);

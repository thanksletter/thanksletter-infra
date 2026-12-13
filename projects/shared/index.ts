import * as pulumi from "@pulumi/pulumi";
import { Certificate, LoadBalancer, Network, sharedName } from "@thanksletter/components";
import { loadSharedConfig } from "./config";

const config = loadSharedConfig();

const network = new Network(sharedName("network"), config.network);
const certificate = new Certificate(sharedName("certificate"), config.certificate);
const loadBalancer = new LoadBalancer(sharedName("lb"), {
  ...config.loadBalancer,
  vpcId: network.vpcId,
  vpcCidr: config.network.vpcCidr,
  subnetIds: Object.values(network.subnetIds[config.loadBalancer.subnetGroup]),
  certificateArn: certificate.certificateArn,
});

export const vpcId = network.vpcId;
export const subnetIds = network.subnetIds;
export const natGatewayIds = network.natGatewayIds;
export const certificateArn = pulumi.secret(certificate.certificateArn);
export const loadBalancerDnsName = loadBalancer.dnsName;
export const loadBalancerZoneId = loadBalancer.zoneId;
export const loadBalancerSecurityGroupId = loadBalancer.securityGroupId;
export const httpsListenerArn = pulumi.secret(loadBalancer.httpsListenerArn);

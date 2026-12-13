import * as pulumi from "@pulumi/pulumi";
import { Certificate, LoadBalancer, Network, sharedName } from "@thanksletter/components";
import { loadSharedConfig } from "./config";

const config = loadSharedConfig();

const network = new Network(sharedName("network"), config.network);
const certificate = new Certificate(sharedName("certificate"), config.certificate);
const loadBalancerEntries = Object.entries(config.loadBalancers).map(
  ([key, spec]) =>
    [
      key,
      new LoadBalancer(sharedName(`alb-${key}`), {
        ...spec,
        vpcId: network.vpcId,
        vpcCidr: config.network.vpcCidr,
        subnetIds: Object.values(network.subnetIds[spec.subnetGroup]),
        certificateArn: certificate.certificateArn,
      }),
    ] as const,
);

export const vpcId = network.vpcId;
export const subnetIds = network.subnetIds;
export const natGatewayIds = network.natGatewayIds;
export const certificateArn = pulumi.secret(certificate.certificateArn);
export const loadBalancers = Object.fromEntries(
  loadBalancerEntries.map(([key, loadBalancer]) => [
    key,
    {
      dnsName: loadBalancer.dnsName,
      zoneId: loadBalancer.zoneId,
      securityGroupId: loadBalancer.securityGroupId,
      httpsListenerArn: pulumi.secret(loadBalancer.httpsListenerArn),
    },
  ]),
);

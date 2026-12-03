import * as pulumi from "@pulumi/pulumi";
import {
  type Env,
  ENVS,
  isEnv,
  isNatGatewayMode,
  NAT_GATEWAY_MODES,
  type NatGatewayMode,
  type SubnetGroupSpec,
} from "@thanksletter/components";

export interface NetworkConfig {
  vpcCidr: string;
  natGateways: NatGatewayMode;
  natGatewayAz?: string;
  subnetGroups: SubnetGroupSpec[];
  protect?: boolean;
}

export interface AppConfig {
  env: Env;
  sharedStack: string;
  network: NetworkConfig;
}

export function loadAppConfig(): AppConfig {
  const stack = pulumi.getStack();
  if (!isEnv(stack)) {
    throw new Error(`stack must be one of ${ENVS.join(", ")}: ${stack}`);
  }
  const config = new pulumi.Config();
  return {
    env: stack,
    sharedStack: config.require("sharedStack"),
    network: loadNetworkConfig(config),
  };
}

function loadNetworkConfig(config: pulumi.Config): NetworkConfig {
  const network = config.requireObject<NetworkConfig>("network");

  if (!isNatGatewayMode(network.natGateways)) {
    throw new Error(
      `network.natGateways must be one of ${NAT_GATEWAY_MODES.join(", ")}: ${network.natGateways}`,
    );
  }
  if (network.natGatewayAz !== undefined && typeof network.natGatewayAz !== "string") {
    throw new Error("network.natGatewayAz must be an AZ name (e.g. ap-northeast-2a)");
  }
  if (network.protect !== undefined && typeof network.protect !== "boolean") {
    throw new Error("network.protect must be true/false");
  }
  if (!network.vpcCidr) {
    throw new Error("network.vpcCidr is required");
  }
  if (!Array.isArray(network.subnetGroups) || network.subnetGroups.length === 0) {
    throw new Error("network.subnetGroups must have at least one group");
  }
  for (const group of network.subnetGroups) {
    if (!group.name || typeof group.public !== "boolean" || !group.subnets?.length) {
      throw new Error(
        `network.subnetGroups entry needs name, public(true/false), subnets: ${JSON.stringify(group)}`,
      );
    }
    if (group.mapPublicIpOnLaunch !== undefined && typeof group.mapPublicIpOnLaunch !== "boolean") {
      throw new Error(
        `network.subnetGroups.${group.name}.mapPublicIpOnLaunch must be true/false`,
      );
    }
  }
  return network;
}

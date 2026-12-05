import { envName, Network } from "@thanksletter/components";
import { loadAppConfig } from "./config";

const config = loadAppConfig();
const naming = (name: string) => envName(config.env, name);

const network = new Network(naming("network"), {
  naming,
  ...config.network,
});

export const env = config.env;
export const namePrefix = envName(config.env, "");
export const sharedStack = config.sharedStack;

export const vpcId = network.vpcId;
export const subnetIds = network.subnetIds;
export const natGatewayIds = network.natGatewayIds;

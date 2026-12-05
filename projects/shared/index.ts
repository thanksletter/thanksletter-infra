import { Network, sharedName } from "@thanksletter/components";
import { loadSharedConfig } from "./config";

const config = loadSharedConfig();

const network = new Network(sharedName("network"), config.network);

export const vpcId = network.vpcId;
export const subnetIds = network.subnetIds;
export const natGatewayIds = network.natGatewayIds;

import * as pulumi from "@pulumi/pulumi";
import { Certificate, Network, sharedName } from "@thanksletter/components";
import { loadSharedConfig } from "./config";

const config = loadSharedConfig();

const network = new Network(sharedName("network"), config.network);
const certificate = new Certificate(sharedName("certificate"), config.certificate);

export const vpcId = network.vpcId;
export const subnetIds = network.subnetIds;
export const natGatewayIds = network.natGatewayIds;
export const certificateArn = pulumi.secret(certificate.certificateArn);

import * as pulumi from "@pulumi/pulumi";
import { AliasRecords, envName } from "@thanksletter/components";
import { loadAppConfig } from "./config";

const config = loadAppConfig();
const shared = new pulumi.StackReference(config.sharedStack);

const records = config.dns
  ? new AliasRecords(envName(config.env, "dns"), {
      ...config.dns,
      target: {
        dnsName: shared.requireOutput("loadBalancerDnsName") as pulumi.Output<string>,
        zoneId: shared.requireOutput("loadBalancerZoneId") as pulumi.Output<string>,
      },
    })
  : undefined;

export const env = config.env;
export const domains = records?.fqdns ?? [];

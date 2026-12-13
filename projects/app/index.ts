import * as pulumi from "@pulumi/pulumi";
import { AliasRecords, envName, requireStringOutput } from "@thanksletter/components";
import { loadAppConfig } from "./config";

const config = loadAppConfig();
const shared = new pulumi.StackReference(config.sharedStack);

const records =
  config.dns === null
    ? null
    : new AliasRecords(envName(config.env, "dns"), {
        ...config.dns,
        target: {
          dnsName: requireStringOutput(shared, "loadBalancerDnsName"),
          zoneId: requireStringOutput(shared, "loadBalancerZoneId"),
        },
      });

export const env = config.env;
export const domains = records === null ? [] : records.fqdns;

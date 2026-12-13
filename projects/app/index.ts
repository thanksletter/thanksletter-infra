import * as pulumi from "@pulumi/pulumi";
import { AliasRecords, envName, requireStringOutput } from "@thanksletter/components";
import { loadAppConfig } from "./config";

const LOAD_BALANCERS_OUTPUT = "loadBalancers";

const config = loadAppConfig();
const shared = new pulumi.StackReference(config.sharedStack);

const records =
  config.dns === null
    ? null
    : new AliasRecords(envName(config.env, "dns"), {
        zoneName: config.dns.zoneName,
        records: config.dns.records,
        target: {
          dnsName: requireStringOutput(shared, LOAD_BALANCERS_OUTPUT, [config.dns.loadBalancer, "dnsName"]),
          zoneId: requireStringOutput(shared, LOAD_BALANCERS_OUTPUT, [config.dns.loadBalancer, "zoneId"]),
        },
      });

export const env = config.env;
export const domains = records === null ? [] : records.fqdns;

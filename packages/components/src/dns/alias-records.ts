import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { DnsSpec } from "./spec";

const IPV4_RECORD_TYPE = "A";
const IPV6_RECORD_TYPE = "AAAA";

export interface AliasTarget {
  dnsName: pulumi.Input<string>;
  zoneId: pulumi.Input<string>;
}

export interface AliasRecordsArgs extends Omit<DnsSpec, "loadBalancer" | "distribution" | "redirects"> {
  target: AliasTarget;
  ipv6: boolean;
}

export class AliasRecords extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:dns:AliasRecords";

  readonly fqdns: pulumi.Output<string>[];

  constructor(name: string, args: AliasRecordsArgs, opts?: pulumi.ComponentResourceOptions) {
    super(AliasRecords.TYPE, name, {}, opts);
    const child = { parent: this };

    const zone = aws.route53.getZoneOutput({ name: args.zoneName, privateZone: false }, child);

    const createRecord = (record: string, type: string): aws.route53.Record =>
      new aws.route53.Record(
        `${name}-${record}-${type.toLowerCase()}`,
        {
          zoneId: zone.zoneId,
          name: record,
          type,
          aliases: [
            {
              name: args.target.dnsName,
              zoneId: args.target.zoneId,
              evaluateTargetHealth: true,
            },
          ],
        },
        child,
      );

    this.fqdns = args.records.map((record) => createRecord(record, IPV4_RECORD_TYPE).fqdn);
    if (args.ipv6) {
      args.records.forEach((record) => createRecord(record, IPV6_RECORD_TYPE));
    }
    this.registerOutputs({ fqdns: this.fqdns });
  }
}

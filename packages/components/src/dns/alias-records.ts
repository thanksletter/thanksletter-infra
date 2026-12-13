import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { DnsSpec } from "./spec";

const ALIAS_RECORD_TYPE = "A";

export interface AliasTarget {
  dnsName: pulumi.Input<string>;
  zoneId: pulumi.Input<string>;
}

export interface AliasRecordsArgs extends Omit<DnsSpec, "loadBalancer" | "distribution" | "redirects"> {
  target: AliasTarget;
}

export class AliasRecords extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:dns:AliasRecords";

  readonly fqdns: pulumi.Output<string>[];

  constructor(name: string, args: AliasRecordsArgs, opts?: pulumi.ComponentResourceOptions) {
    super(AliasRecords.TYPE, name, {}, opts);
    const child = { parent: this };

    const zone = aws.route53.getZoneOutput({ name: args.zoneName, privateZone: false }, child);

    this.fqdns = args.records.map(
      (record) =>
        new aws.route53.Record(
          `${name}-${record}-${ALIAS_RECORD_TYPE.toLowerCase()}`,
          {
            zoneId: zone.zoneId,
            name: record,
            type: ALIAS_RECORD_TYPE,
            aliases: [
              {
                name: args.target.dnsName,
                zoneId: args.target.zoneId,
                evaluateTargetHealth: true,
              },
            ],
          },
          child,
        ).fqdn,
    );
    this.registerOutputs({ fqdns: this.fqdns });
  }
}

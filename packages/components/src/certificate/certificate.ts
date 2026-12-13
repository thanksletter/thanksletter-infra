import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { CertificateSpec } from "./spec";
import { validationDomain } from "./validate";

const VALIDATION_METHOD = "DNS";
const VALIDATION_RECORD_TTL = 300;

export type CertificateArgs = CertificateSpec;

export class Certificate extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:certificate:Certificate";

  readonly certificateArn: pulumi.Output<string>;

  constructor(name: string, args: CertificateArgs, opts?: pulumi.ComponentResourceOptions) {
    super(Certificate.TYPE, name, {}, opts);
    const child = { parent: this };
    const protectedChild = { parent: this, protect: args.protect ?? false };

    const zone = aws.route53.getZoneOutput({ name: args.zoneName, privateZone: false }, child);

    const certificate = new aws.acm.Certificate(
      `${name}-cert`,
      {
        domainName: args.domainName,
        subjectAlternativeNames: args.subjectAlternativeNames,
        validationMethod: VALIDATION_METHOD,
        tags: { Name: `${name}-cert` },
      },
      protectedChild,
    );

    const domains = [args.domainName, ...args.subjectAlternativeNames];
    const records = [...new Set(domains.map(validationDomain))].map((domain) => {
      const option = certificate.domainValidationOptions.apply((options) => {
        const found = options.find((o) => validationDomain(o.domainName) === domain);
        if (!found) {
          throw new Error(`${domain} 의 인증서 검증 정보를 찾지 못했습니다.`);
        }
        return found;
      });
      return new aws.route53.Record(
        `${name}-validation-${domain}`,
        {
          zoneId: zone.zoneId,
          name: option.resourceRecordName,
          type: option.resourceRecordType,
          records: [option.resourceRecordValue],
          ttl: VALIDATION_RECORD_TTL,
        },
        protectedChild,
      );
    });

    const validation = new aws.acm.CertificateValidation(
      `${name}-validation`,
      {
        certificateArn: certificate.arn,
        validationRecordFqdns: records.map((record) => record.fqdn),
      },
      child,
    );

    this.certificateArn = validation.certificateArn;
    this.registerOutputs({ certificateArn: this.certificateArn });
  }
}

import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { DistributionSpec } from "./spec";

const ORIGIN_ID = "load-balancer";
const ALIAS_RECORD_TYPE = "A";
const HTTP_PORT = 80;
const HTTPS_PORT = 443;
const HTTPS_ONLY = "https-only";
const ORIGIN_SSL_PROTOCOLS = ["TLSv1.2"];
const REDIRECT_TO_HTTPS = "redirect-to-https";
const ALL_METHODS = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"];
const READ_METHODS = ["GET", "HEAD"];
const SNI_ONLY = "sni-only";
const MINIMUM_PROTOCOL_VERSION = "TLSv1.2_2021";
const HTTP_VERSION = "http2and3";
const NO_GEO_RESTRICTION = "none";
const CACHING_OPTIMIZED_POLICY_ID = "658327ea-f89d-4fab-a63d-7e88639e58f6";
const CACHING_DISABLED_POLICY_ID = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad";
const ALL_VIEWER_ORIGIN_REQUEST_POLICY_ID = "216adef6-5c7f-47e4-b989-5492eafa07d3";
const SECURITY_HEADERS_POLICY_ID = "67f7725c-6f97-4210-82d7-5512b31e9d03";
export const ORIGIN_VERIFY_HEADER = "X-Origin-Verify";

export interface DistributionArgs extends Omit<DistributionSpec, "loadBalancer"> {
  zoneName: string;
  aliases: string[];
  certificateArn: pulumi.Input<string>;
  loadBalancerDnsName: pulumi.Input<string>;
  loadBalancerZoneId: pulumi.Input<string>;
  originVerifyToken: pulumi.Input<string>;
}

export class Distribution extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:distribution:Distribution";

  readonly domainName: pulumi.Output<string>;
  readonly hostedZoneId: pulumi.Output<string>;

  constructor(name: string, args: DistributionArgs, opts?: pulumi.ComponentResourceOptions) {
    super(Distribution.TYPE, name, {}, opts);
    const child = { parent: this };

    const zone = aws.route53.getZoneOutput({ name: args.zoneName, privateZone: false }, child);

    const originRecord = new aws.route53.Record(
      `${name}-origin`,
      {
        zoneId: zone.zoneId,
        name: args.originDomain,
        type: ALIAS_RECORD_TYPE,
        aliases: [{ name: args.loadBalancerDnsName, zoneId: args.loadBalancerZoneId, evaluateTargetHealth: true }],
      },
      child,
    );

    const distribution = new aws.cloudfront.Distribution(
      name,
      {
        enabled: true,
        isIpv6Enabled: true,
        httpVersion: HTTP_VERSION,
        priceClass: args.priceClass,
        aliases: args.aliases,
        origins: [
          {
            originId: ORIGIN_ID,
            domainName: originRecord.fqdn,
            customOriginConfig: {
              httpPort: HTTP_PORT,
              httpsPort: HTTPS_PORT,
              originProtocolPolicy: HTTPS_ONLY,
              originSslProtocols: ORIGIN_SSL_PROTOCOLS,
            },
            customHeaders: [{ name: ORIGIN_VERIFY_HEADER, value: args.originVerifyToken }],
          },
        ],
        defaultCacheBehavior: {
          targetOriginId: ORIGIN_ID,
          viewerProtocolPolicy: REDIRECT_TO_HTTPS,
          allowedMethods: ALL_METHODS,
          cachedMethods: READ_METHODS,
          cachePolicyId: CACHING_DISABLED_POLICY_ID,
          originRequestPolicyId: ALL_VIEWER_ORIGIN_REQUEST_POLICY_ID,
          responseHeadersPolicyId: SECURITY_HEADERS_POLICY_ID,
          compress: true,
        },
        orderedCacheBehaviors: args.cachedPaths.map((pathPattern) => ({
          pathPattern,
          targetOriginId: ORIGIN_ID,
          viewerProtocolPolicy: REDIRECT_TO_HTTPS,
          allowedMethods: READ_METHODS,
          cachedMethods: READ_METHODS,
          cachePolicyId: CACHING_OPTIMIZED_POLICY_ID,
          originRequestPolicyId: ALL_VIEWER_ORIGIN_REQUEST_POLICY_ID,
          responseHeadersPolicyId: SECURITY_HEADERS_POLICY_ID,
          compress: true,
        })),
        viewerCertificate: {
          acmCertificateArn: args.certificateArn,
          sslSupportMethod: SNI_ONLY,
          minimumProtocolVersion: MINIMUM_PROTOCOL_VERSION,
        },
        restrictions: { geoRestriction: { restrictionType: NO_GEO_RESTRICTION } },
        tags: { Name: name },
      },
      { parent: this, protect: args.protect },
    );

    this.domainName = distribution.domainName;
    this.hostedZoneId = distribution.hostedZoneId;
    this.registerOutputs({ domainName: this.domainName, hostedZoneId: this.hostedZoneId });
  }
}

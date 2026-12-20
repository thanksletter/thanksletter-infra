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
const ALL_VIEWER_EXCEPT_HOST_ORIGIN_REQUEST_POLICY_ID = "b689b0a8-53d0-40ab-baf2-68738e2966ac";
const FUNCTION_RUNTIME = "cloudfront-js-2.0";
const VIEWER_REQUEST_EVENT = "viewer-request";
const BASIC_AUTH_REALM = "thanksletter";
export const ORIGIN_VERIFY_HEADER = "X-Origin-Verify";

export interface BasicAuthCredentials {
  username: string;
  password: string;
}

export function basicAuthorization(credentials: BasicAuthCredentials): string {
  return `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString("base64")}`;
}

function basicAuthCode(authorization: string | null): { declaration: string; check: string } {
  if (authorization === null) {
    return { declaration: "", check: "" };
  }
  return {
    declaration: `var AUTHORIZATION = ${JSON.stringify(authorization)};
`,
    check: `  var authorization = request.headers.authorization ? request.headers.authorization.value : "";
  if (authorization !== AUTHORIZATION) {
    return {
      statusCode: 401,
      statusDescription: "Unauthorized",
      headers: { "www-authenticate": { value: ${JSON.stringify(`Basic realm="${BASIC_AUTH_REALM}", charset="UTF-8"`)} } },
    };
  }
`,
  };
}

export function viewerRequestFunctionCode(redirects: Record<string, string>, authorization: string | null): string {
  const basicAuth = basicAuthCode(authorization);
  return `var REDIRECTS = ${JSON.stringify(redirects)};
${basicAuth.declaration}
function queryString(querystring) {
  var parts = [];
  for (var key in querystring) {
    var entry = querystring[key];
    var values = entry.multiValue ? entry.multiValue : [entry];
    for (var index = 0; index < values.length; index++) {
      parts.push(key + "=" + values[index].value);
    }
  }
  return parts.length > 0 ? "?" + parts.join("&") : "";
}

function handler(event) {
  var request = event.request;
  var host = request.headers.host ? request.headers.host.value.toLowerCase() : "";
  var target = REDIRECTS[host];
  if (target) {
    return {
      statusCode: 301,
      statusDescription: "Moved Permanently",
      headers: { location: { value: "https://" + target + request.uri + queryString(request.querystring) } },
    };
  }
${basicAuth.check}  return request;
}
`;
}

export interface PathOrigin {
  path: string;
  domain: string;
}

export function pathOriginId(domain: string): string {
  return `path-origin-${domain}`;
}

export interface DistributionArgs extends Omit<DistributionSpec, "loadBalancer" | "pathOrigins"> {
  pathOrigins: PathOrigin[];
  zoneName: string;
  aliases: string[];
  redirects: Record<string, string>;
  basicAuthCredentials: pulumi.Input<BasicAuthCredentials> | null;
  certificateArn: pulumi.Input<string>;
  loadBalancerDnsName: pulumi.Input<string>;
  loadBalancerZoneId: pulumi.Input<string>;
  originVerifyToken: pulumi.Input<string>;
  webAclArn: pulumi.Input<string> | null;
}

export class Distribution extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:distribution:Distribution";

  readonly domainName: pulumi.Output<string>;
  readonly hostedZoneId: pulumi.Output<string>;

  constructor(name: string, args: DistributionArgs, opts?: pulumi.ComponentResourceOptions) {
    super(Distribution.TYPE, name, {}, opts);
    if (args.basicAuth && args.basicAuthCredentials === null) {
      throw new Error(`${name} 배포의 Basic 인증 아이디와 비밀번호가 없습니다.`);
    }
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

    const credentials = args.basicAuth ? args.basicAuthCredentials : null;
    const viewerRequestFunction =
      Object.keys(args.redirects).length === 0 && credentials === null
        ? null
        : new aws.cloudfront.Function(
            `${name}-viewer-request`,
            {
              runtime: FUNCTION_RUNTIME,
              code:
                credentials === null
                  ? viewerRequestFunctionCode(args.redirects, null)
                  : pulumi
                      .secret(credentials)
                      .apply((value) => viewerRequestFunctionCode(args.redirects, basicAuthorization(value))),
              publish: true,
            },
            { ...child, aliases: [{ name: `${name}-redirect` }] },
          );
    const functionAssociations =
      viewerRequestFunction === null
        ? []
        : [{ eventType: VIEWER_REQUEST_EVENT, functionArn: viewerRequestFunction.arn }];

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
          ...[...new Set(args.pathOrigins.map((pathOrigin) => pathOrigin.domain))].map((domain) => ({
            originId: pathOriginId(domain),
            domainName: domain,
            customOriginConfig: {
              httpPort: HTTP_PORT,
              httpsPort: HTTPS_PORT,
              originProtocolPolicy: HTTPS_ONLY,
              originSslProtocols: ORIGIN_SSL_PROTOCOLS,
            },
          })),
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
          functionAssociations,
        },
        orderedCacheBehaviors: [
          ...args.pathOrigins.map((pathOrigin) => ({
            pathPattern: pathOrigin.path,
            targetOriginId: pathOriginId(pathOrigin.domain),
            viewerProtocolPolicy: REDIRECT_TO_HTTPS,
            allowedMethods: ALL_METHODS,
            cachedMethods: READ_METHODS,
            cachePolicyId: CACHING_DISABLED_POLICY_ID,
            originRequestPolicyId: ALL_VIEWER_EXCEPT_HOST_ORIGIN_REQUEST_POLICY_ID,
            compress: false,
          })),
          ...args.cachedPaths.map((pathPattern) => ({
          pathPattern,
          targetOriginId: ORIGIN_ID,
          viewerProtocolPolicy: REDIRECT_TO_HTTPS,
          allowedMethods: READ_METHODS,
          cachedMethods: READ_METHODS,
          cachePolicyId: CACHING_OPTIMIZED_POLICY_ID,
          originRequestPolicyId: ALL_VIEWER_ORIGIN_REQUEST_POLICY_ID,
          responseHeadersPolicyId: SECURITY_HEADERS_POLICY_ID,
          compress: true,
          functionAssociations,
          })),
        ],
        viewerCertificate: {
          acmCertificateArn: args.certificateArn,
          sslSupportMethod: SNI_ONLY,
          minimumProtocolVersion: MINIMUM_PROTOCOL_VERSION,
        },
        restrictions: { geoRestriction: { restrictionType: NO_GEO_RESTRICTION } },
        webAclId: args.webAclArn ?? undefined,
        tags: { Name: name },
      },
      { parent: this, protect: args.protect },
    );

    this.domainName = distribution.domainName;
    this.hostedZoneId = distribution.hostedZoneId;
    this.registerOutputs({ domainName: this.domainName, hostedZoneId: this.hostedZoneId });
  }
}

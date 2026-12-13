import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { LoadBalancerSpec } from "./spec";

const HTTP_PORT = 80;
const HTTPS_PORT = 443;
const HTTP_PROTOCOL = "HTTP";
const HTTPS_PROTOCOL = "HTTPS";
const TCP_PROTOCOL = "tcp";
const ALL_PROTOCOLS = "-1";
const ANY_IPV4 = "0.0.0.0/0";
const LOAD_BALANCER_TYPE = "application";
const INTERNAL_SCHEME = "internal";
const SSL_POLICY = "ELBSecurityPolicy-TLS13-1-2-2021-06";
const REDIRECT_STATUS = "HTTP_301";
const NOT_FOUND_STATUS = "404";
const NOT_FOUND_BODY = "Not Found";
const TEXT_CONTENT_TYPE = "text/plain";
const REDIRECT_ACTION = "redirect";
const FIXED_RESPONSE_ACTION = "fixed-response";
const CLOUDFRONT_INGRESS = "cloudfront";
const CLOUDFRONT_PREFIX_LIST = "com.amazonaws.global.cloudfront.origin-facing";

export interface LoadBalancerArgs extends LoadBalancerSpec {
  vpcId: pulumi.Input<string>;
  vpcCidr: string;
  subnetIds: pulumi.Input<string>[];
  certificateArn: pulumi.Input<string>;
}

export class LoadBalancer extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:loadBalancer:LoadBalancer";

  readonly arn: pulumi.Output<string>;
  readonly dnsName: pulumi.Output<string>;
  readonly zoneId: pulumi.Output<string>;
  readonly securityGroupId: pulumi.Output<string>;
  readonly httpsListenerArn: pulumi.Output<string>;

  constructor(name: string, args: LoadBalancerArgs, opts?: pulumi.ComponentResourceOptions) {
    super(LoadBalancer.TYPE, name, {}, opts);
    const child = { parent: this };
    const protectedChild = { parent: this, protect: args.protect };
    const internal = args.scheme === INTERNAL_SCHEME;
    const ingressCidr = internal ? args.vpcCidr : ANY_IPV4;

    const securityGroup = new aws.ec2.SecurityGroup(
      `${name}-sg`,
      {
        vpcId: args.vpcId,
        description: `${name} load balancer`,
        tags: { Name: `${name}-sg` },
      },
      protectedChild,
    );
    if (args.ingress === CLOUDFRONT_INGRESS) {
      const prefixList = aws.ec2.getManagedPrefixListOutput({ name: CLOUDFRONT_PREFIX_LIST }, child);
      new aws.vpc.SecurityGroupIngressRule(
        `${name}-sg-in-${HTTPS_PORT}-cloudfront`,
        {
          securityGroupId: securityGroup.id,
          ipProtocol: TCP_PROTOCOL,
          fromPort: HTTPS_PORT,
          toPort: HTTPS_PORT,
          prefixListId: prefixList.id,
        },
        child,
      );
    } else {
      for (const port of [HTTP_PORT, HTTPS_PORT]) {
        new aws.vpc.SecurityGroupIngressRule(
          `${name}-sg-in-${port}-ipv4`,
          {
            securityGroupId: securityGroup.id,
            ipProtocol: TCP_PROTOCOL,
            fromPort: port,
            toPort: port,
            cidrIpv4: ingressCidr,
          },
          child,
        );
      }
    }
    new aws.vpc.SecurityGroupEgressRule(
      `${name}-sg-out-vpc`,
      {
        securityGroupId: securityGroup.id,
        ipProtocol: ALL_PROTOCOLS,
        cidrIpv4: args.vpcCidr,
      },
      child,
    );

    const loadBalancer = new aws.lb.LoadBalancer(
      name,
      {
        internal,
        loadBalancerType: LOAD_BALANCER_TYPE,
        securityGroups: [securityGroup.id],
        subnets: args.subnetIds,
        idleTimeout: args.idleTimeout,
        dropInvalidHeaderFields: true,
        enableDeletionProtection: args.protect,
        tags: { Name: name },
      },
      protectedChild,
    );

    new aws.lb.Listener(
      `${name}-http`,
      {
        loadBalancerArn: loadBalancer.arn,
        port: HTTP_PORT,
        protocol: HTTP_PROTOCOL,
        defaultActions: [
          {
            type: REDIRECT_ACTION,
            redirect: {
              port: String(HTTPS_PORT),
              protocol: HTTPS_PROTOCOL,
              statusCode: REDIRECT_STATUS,
            },
          },
        ],
      },
      child,
    );

    const httpsListener = new aws.lb.Listener(
      `${name}-https`,
      {
        loadBalancerArn: loadBalancer.arn,
        port: HTTPS_PORT,
        protocol: HTTPS_PROTOCOL,
        sslPolicy: SSL_POLICY,
        certificateArn: args.certificateArn,
        defaultActions: [
          {
            type: FIXED_RESPONSE_ACTION,
            fixedResponse: {
              statusCode: NOT_FOUND_STATUS,
              contentType: TEXT_CONTENT_TYPE,
              messageBody: NOT_FOUND_BODY,
            },
          },
        ],
      },
      child,
    );

    this.arn = loadBalancer.arn;
    this.dnsName = loadBalancer.dnsName;
    this.zoneId = loadBalancer.zoneId;
    this.securityGroupId = securityGroup.id;
    this.httpsListenerArn = httpsListener.arn;
    this.registerOutputs({
      arn: this.arn,
      dnsName: this.dnsName,
      zoneId: this.zoneId,
      securityGroupId: this.securityGroupId,
      httpsListenerArn: this.httpsListenerArn,
    });
  }
}

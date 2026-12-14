import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { ManagedRuleSpec, RateLimitSpec, RuleAction, WebAclSpec } from "./spec";

const CLOUDFRONT_SCOPE = "CLOUDFRONT";
const AWS_VENDOR = "AWS";
const IP_AGGREGATE_KEY = "IP";
const RATE_LIMIT_RULE_NAME = "rate-limit";
const LOG_GROUP_PREFIX = "aws-waf-logs-";
const KEEP_BEHAVIOR = "KEEP";
const DROP_BEHAVIOR = "DROP";
const MEETS_ANY = "MEETS_ANY";
const LOGGED_ACTIONS = ["BLOCK", "COUNT"];
const REDACTED_HEADERS = ["authorization", "cookie"];

export interface VisibilityConfig {
  cloudwatchMetricsEnabled: true;
  metricName: string;
  sampledRequestsEnabled: true;
}

export interface WebAclRule {
  name: string;
  priority: number;
  overrideAction?: { count: object } | { none: object };
  action?: { count: object } | { block: object };
  statement: object;
  visibilityConfig: VisibilityConfig;
}

export function wafLogGroupName(webAclName: string): string {
  return `${LOG_GROUP_PREFIX}${webAclName}`;
}

function visibility(metricName: string): VisibilityConfig {
  return { cloudwatchMetricsEnabled: true, metricName, sampledRequestsEnabled: true };
}

function managedRule(rule: ManagedRuleSpec, priority: number): WebAclRule {
  return {
    name: rule.name,
    priority,
    overrideAction: rule.action === "count" ? { count: {} } : { none: {} },
    statement: { managedRuleGroupStatement: { name: rule.name, vendorName: AWS_VENDOR } },
    visibilityConfig: visibility(rule.name),
  };
}

function ruleAction(action: RuleAction): { count: object } | { block: object } {
  return action === "count" ? { count: {} } : { block: {} };
}

function rateLimitRule(rateLimit: RateLimitSpec, priority: number): WebAclRule {
  return {
    name: RATE_LIMIT_RULE_NAME,
    priority,
    action: ruleAction(rateLimit.action),
    statement: {
      rateBasedStatement: {
        limit: rateLimit.limit,
        evaluationWindowSec: rateLimit.windowSeconds,
        aggregateKeyType: IP_AGGREGATE_KEY,
      },
    },
    visibilityConfig: visibility(RATE_LIMIT_RULE_NAME),
  };
}

export function webAclRules(spec: Pick<WebAclSpec, "managedRules" | "rateLimit">): WebAclRule[] {
  const managed = spec.managedRules.map((rule, index) => managedRule(rule, index));
  return [...managed, rateLimitRule(spec.rateLimit, managed.length)];
}

export interface WebAclArgs extends Omit<WebAclSpec, "distributions"> {
  webAclName: string;
}

export class WebAcl extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:waf:WebAcl";

  readonly arn: pulumi.Output<string>;
  readonly logGroupName: pulumi.Output<string>;

  constructor(name: string, args: WebAclArgs, opts?: pulumi.ComponentResourceOptions) {
    super(WebAcl.TYPE, name, {}, opts);
    const child = { parent: this };
    const protectedChild = { parent: this, protect: args.protect };

    const webAcl = new aws.wafv2.WebAcl(
      name,
      {
        name: args.webAclName,
        scope: CLOUDFRONT_SCOPE,
        defaultAction: { allow: {} },
        rules: webAclRules(args),
        visibilityConfig: visibility(args.webAclName),
        tags: { Name: args.webAclName },
      },
      protectedChild,
    );

    const logGroup = new aws.cloudwatch.LogGroup(
      `${name}-logs`,
      {
        name: wafLogGroupName(args.webAclName),
        retentionInDays: args.logRetentionDays,
        tags: { Name: wafLogGroupName(args.webAclName) },
      },
      child,
    );

    new aws.wafv2.WebAclLoggingConfiguration(
      `${name}-logging`,
      {
        resourceArn: webAcl.arn,
        logDestinationConfigs: [logGroup.arn],
        loggingFilter: {
          defaultBehavior: DROP_BEHAVIOR,
          filters: [
            {
              behavior: KEEP_BEHAVIOR,
              requirement: MEETS_ANY,
              conditions: LOGGED_ACTIONS.map((action) => ({ actionCondition: { action } })),
            },
          ],
        },
        redactedFields: REDACTED_HEADERS.map((header) => ({ singleHeader: { name: header } })),
      },
      child,
    );

    this.arn = webAcl.arn;
    this.logGroupName = logGroup.name;
    this.registerOutputs({ arn: this.arn, logGroupName: this.logGroupName });
  }
}

export const MANAGED_RULE_GROUPS = [
  "AWSManagedRulesAmazonIpReputationList",
  "AWSManagedRulesCommonRuleSet",
  "AWSManagedRulesKnownBadInputsRuleSet",
  "AWSManagedRulesSQLiRuleSet",
] as const;
export type ManagedRuleGroup = (typeof MANAGED_RULE_GROUPS)[number];

export const RULE_ACTIONS = ["count", "block"] as const;
export type RuleAction = (typeof RULE_ACTIONS)[number];

export const RATE_LIMIT_WINDOWS = [60, 120, 300, 600] as const;
export type RateLimitWindow = (typeof RATE_LIMIT_WINDOWS)[number];

export interface ManagedRuleSpec {
  name: ManagedRuleGroup;
  action: RuleAction;
}

export interface RateLimitSpec {
  limit: number;
  windowSeconds: RateLimitWindow;
  action: RuleAction;
}

export interface WebAclSpec {
  distributions: string[];
  managedRules: ManagedRuleSpec[];
  rateLimit: RateLimitSpec;
  logRetentionDays: number;
  protect: boolean;
}

export type WebAclsSpec = Record<string, WebAclSpec>;

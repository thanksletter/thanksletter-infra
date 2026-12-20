import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type MockInputs, mockArn, recordPulumiMocks } from "../pulumi-mocks";
import { WebAcl, type WebAclArgs, type WebAclRule } from "./web-acl";

const WEB_ACL_TYPE = "aws:wafv2/webAcl:WebAcl";
const LOG_GROUP_TYPE = "aws:cloudwatch/logGroup:LogGroup";
const LOGGING_TYPE = "aws:wafv2/webAclLoggingConfiguration:WebAclLoggingConfiguration";

const ARGS: WebAclArgs = {
  webAclName: "thanksletter-waf-web",
  managedRules: [
    { name: "AWSManagedRulesAmazonIpReputationList", action: "count" },
    { name: "AWSManagedRulesCommonRuleSet", action: "block" },
  ],
  rateLimit: { limit: 1000, windowSeconds: 300, action: "count" },
  logRetentionDays: 7,
  protect: false,
};

interface Created {
  webAcl: MockInputs;
  logGroup: MockInputs;
  logging: MockInputs;
}

async function createWebAcl(name: string, args: WebAclArgs = ARGS): Promise<Created> {
  const recorder = await recordPulumiMocks();
  new WebAcl(name, args);
  await recorder.settle();
  return {
    webAcl: recorder.inputsOf(WEB_ACL_TYPE)[0],
    logGroup: recorder.inputsOf(LOG_GROUP_TYPE)[0],
    logging: recorder.inputsOf(LOGGING_TYPE)[0],
  };
}

function rulesOf(created: Created): WebAclRule[] {
  return created.webAcl.rules as WebAclRule[];
}

function ruleNamed(created: Created, name: string): WebAclRule {
  const found = rulesOf(created).find((rule) => rule.name === name);
  assert.ok(found, `${name} 규칙이 있어야 합니다.`);
  return found;
}

describe("WAF Web ACL", () => {
  describe("Web ACL", () => {
    it("CloudFront용 Web ACL을 지정한 이름으로 생성한다.", async () => {
      const created = await createWebAcl("scope");

      assert.equal(created.webAcl.name, ARGS.webAclName);
      assert.equal(created.webAcl.scope, "CLOUDFRONT");
    });

    it("규칙에 걸리지 않은 요청은 허용한다.", async () => {
      const created = await createWebAcl("default-action");

      assert.deepEqual(created.webAcl.defaultAction, { allow: {} });
    });

    it("Web ACL 지표와 샘플 요청을 수집한다.", async () => {
      const created = await createWebAcl("visibility");

      assert.deepEqual(created.webAcl.visibilityConfig, {
        cloudwatchMetricsEnabled: true,
        metricName: ARGS.webAclName,
        sampledRequestsEnabled: true,
      });
    });
  });

  describe("관리형 규칙", () => {
    it("지정한 순서대로 우선순위를 매기고, 요청 제한 규칙을 마지막에 둔다.", async () => {
      const created = await createWebAcl("priority");

      assert.deepEqual(
        rulesOf(created).map((rule) => [rule.name, rule.priority]),
        [
          ["AWSManagedRulesAmazonIpReputationList", 0],
          ["AWSManagedRulesCommonRuleSet", 1],
          ["rate-limit", 2],
        ],
      );
    });

    it("AWS가 제공하는 관리형 규칙 그룹을 사용한다.", async () => {
      const created = await createWebAcl("managed-statement");

      assert.deepEqual(ruleNamed(created, "AWSManagedRulesCommonRuleSet").statement, {
        managedRuleGroupStatement: { name: "AWSManagedRulesCommonRuleSet", vendorName: "AWS" },
      });
    });

    it("count로 지정하면 차단하지 않고 기록만 한다.", async () => {
      const created = await createWebAcl("managed-count");

      assert.deepEqual(ruleNamed(created, "AWSManagedRulesAmazonIpReputationList").overrideAction, { count: {} });
    });

    it("block으로 지정하면 규칙 그룹의 원래 동작대로 차단한다.", async () => {
      const created = await createWebAcl("managed-block");

      assert.deepEqual(ruleNamed(created, "AWSManagedRulesCommonRuleSet").overrideAction, { none: {} });
    });

    it("규칙마다 지표와 샘플 요청을 수집한다.", async () => {
      const created = await createWebAcl("rule-visibility");

      for (const rule of rulesOf(created)) {
        assert.deepEqual(
          rule.visibilityConfig,
          { cloudwatchMetricsEnabled: true, metricName: rule.name, sampledRequestsEnabled: true },
          rule.name,
        );
      }
    });
  });

  describe("요청 제한", () => {
    it("같은 IP의 요청 수를 지정한 시간 동안 센다.", async () => {
      const created = await createWebAcl("rate-statement");

      assert.deepEqual(ruleNamed(created, "rate-limit").statement, {
        rateBasedStatement: { limit: 1000, evaluationWindowSec: 300, aggregateKeyType: "IP" },
      });
    });

    it("count로 지정하면 기록만 하고, block으로 지정하면 차단한다.", async () => {
      const counted = await createWebAcl("rate-count");
      const blocked = await createWebAcl("rate-block", {
        ...ARGS,
        rateLimit: { ...ARGS.rateLimit, action: "block" },
      });

      assert.deepEqual(ruleNamed(counted, "rate-limit").action, { count: {} });
      assert.deepEqual(ruleNamed(blocked, "rate-limit").action, { block: {} });
    });
  });

  describe("로그", () => {
    it("aws-waf-logs- 로 시작하는 로그 그룹을 지정한 기간 동안 보관한다.", async () => {
      const created = await createWebAcl("log-group");

      assert.equal(created.logGroup.name, "aws-waf-logs-thanksletter-waf-web");
      assert.equal(created.logGroup.retentionInDays, 7);
    });

    it("Web ACL 로그를 로그 그룹으로 보낸다.", async () => {
      const created = await createWebAcl("log-destination");

      assert.equal(created.logging.resourceArn, mockArn("log-destination"));
      assert.deepEqual(created.logging.logDestinationConfigs, [mockArn("log-destination-logs")]);
    });

    it("차단하거나 기록한 요청만 남기고 나머지는 버린다.", async () => {
      const created = await createWebAcl("log-filter");

      assert.deepEqual(created.logging.loggingFilter, {
        defaultBehavior: "DROP",
        filters: [
          {
            behavior: "KEEP",
            requirement: "MEETS_ANY",
            conditions: [{ actionCondition: { action: "BLOCK" } }, { actionCondition: { action: "COUNT" } }],
          },
        ],
      });
    });

    it("인증 정보가 담긴 헤더는 로그에서 가린다.", async () => {
      const created = await createWebAcl("log-redaction");

      assert.deepEqual(created.logging.redactedFields, [
        { singleHeader: { name: "authorization" } },
        { singleHeader: { name: "cookie" } },
      ]);
    });
  });
});

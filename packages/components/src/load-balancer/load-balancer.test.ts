import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as pulumi from "@pulumi/pulumi";
import { recordPulumiMocks } from "../pulumi-mocks";
import { LoadBalancer, type LoadBalancerArgs } from "./load-balancer";

const SECURITY_GROUP_TYPE = "aws:ec2/securityGroup:SecurityGroup";
const INGRESS_RULE_TYPE = "aws:vpc/securityGroupIngressRule:SecurityGroupIngressRule";
const EGRESS_RULE_TYPE = "aws:vpc/securityGroupEgressRule:SecurityGroupEgressRule";
const LOAD_BALANCER_TYPE = "aws:lb/loadBalancer:LoadBalancer";
const LISTENER_TYPE = "aws:lb/listener:Listener";
const SECURITY_GROUP_ID = "sg-123";
const LOAD_BALANCER_ARN =
  "arn:aws:elasticloadbalancing:ap-northeast-2:000000000000:loadbalancer/app/lb/0";
const CERTIFICATE_ARN =
  "arn:aws:acm:ap-northeast-2:000000000000:certificate/00000000-0000-0000-0000-000000000000";

type Inputs = Record<string, unknown>;

interface Created {
  securityGroups: Inputs[];
  ingressRules: Inputs[];
  egressRules: Inputs[];
  loadBalancers: Inputs[];
  listeners: Inputs[];
}

const GET_PREFIX_LIST_TOKEN = "aws:ec2/getManagedPrefixList:getManagedPrefixList";
const CLOUDFRONT_PREFIX_LIST_ID = "pl-cloudfront";

const ARGS: LoadBalancerArgs = {
  scheme: "internet-facing",
  ingress: "internet",
  subnetGroup: "public",
  idleTimeout: 60,
  protect: false,
  vpcId: "vpc-123",
  vpcCidr: "10.0.0.0/16",
  subnetIds: ["subnet-a", "subnet-c"],
  certificateArn: CERTIFICATE_ARN,
};

async function createLoadBalancer(
  name: string,
  args: LoadBalancerArgs,
): Promise<{ outputs: Record<string, string>; created: Created }> {
  const recorder = await recordPulumiMocks({
    types: [SECURITY_GROUP_TYPE, INGRESS_RULE_TYPE, EGRESS_RULE_TYPE, LOAD_BALANCER_TYPE, LISTENER_TYPE],
    id: (type) => (type === SECURITY_GROUP_TYPE ? SECURITY_GROUP_ID : undefined),
    state: (type, _name, inputs) => {
      if (type === LOAD_BALANCER_TYPE) {
        return { arn: LOAD_BALANCER_ARN, dnsName: "lb.ap-northeast-2.elb.amazonaws.com", zoneId: "ZWKZPGTI48KDX" };
      }
      return type === LISTENER_TYPE ? { arn: `${LOAD_BALANCER_ARN}/listener-${String(inputs.port)}` } : {};
    },
    calls: {
      [GET_PREFIX_LIST_TOKEN]: (inputs) => ({ id: CLOUDFRONT_PREFIX_LIST_ID, name: inputs.name }),
    },
  });

  const loadBalancer = new LoadBalancer(name, args);
  const outputs = await pulumi.runtime.serializeProperties(name, {
    dnsName: loadBalancer.dnsName,
    zoneId: loadBalancer.zoneId,
    securityGroupId: loadBalancer.securityGroupId,
    httpsListenerArn: loadBalancer.httpsListenerArn,
  });
  const loadBalancerNames = recorder.namesOf(LOAD_BALANCER_TYPE);
  const created: Created = {
    securityGroups: recorder.inputsOf(SECURITY_GROUP_TYPE),
    ingressRules: recorder.inputsOf(INGRESS_RULE_TYPE),
    egressRules: recorder.inputsOf(EGRESS_RULE_TYPE),
    loadBalancers: recorder
      .inputsOf(LOAD_BALANCER_TYPE)
      .map((inputs, index) => ({ ...inputs, resourceName: loadBalancerNames[index] })),
    listeners: recorder.inputsOf(LISTENER_TYPE),
  };
  return { outputs, created };
}

describe("로드 밸런서 컴포넌트", () => {
  it("외부 수신은 80, 443 포트만 허용하고 송신은 VPC 내부로 제한한다.", async () => {
    const { created } = await createLoadBalancer("sg", ARGS);

    assert.equal(created.securityGroups.length, 1);
    assert.deepEqual(
      created.ingressRules.map((rule) => [rule.ipProtocol, rule.fromPort, rule.toPort, rule.cidrIpv4]),
      [
        ["tcp", 80, 80, "0.0.0.0/0"],
        ["tcp", 443, 443, "0.0.0.0/0"],
      ],
    );
    assert.deepEqual(
      created.egressRules.map((rule) => [rule.ipProtocol, rule.cidrIpv4]),
      [["-1", "10.0.0.0/16"]],
    );
  });

  it("내부용이면 VPC 내부의 요청만 허용하는 내부 ALB를 생성한다.", async () => {
    const { created } = await createLoadBalancer("internal", { ...ARGS, scheme: "internal" });

    assert.equal(created.loadBalancers[0].internal, true);
    assert.deepEqual(
      created.ingressRules.map((rule) => rule.cidrIpv4),
      ["10.0.0.0/16", "10.0.0.0/16"],
    );
  });

  it("지정한 서브넷에 외부용 ALB를 생성한다.", async () => {
    const { created } = await createLoadBalancer("alb", { ...ARGS, idleTimeout: 120 });

    assert.equal(created.loadBalancers.length, 1);
    const [alb] = created.loadBalancers;
    assert.equal(alb.resourceName, "alb");
    assert.equal(alb.internal, false);
    assert.equal(alb.loadBalancerType, "application");
    assert.deepEqual(alb.subnets, ["subnet-a", "subnet-c"]);
    assert.deepEqual(alb.securityGroups, [SECURITY_GROUP_ID]);
    assert.equal(alb.idleTimeout, 120);
    assert.equal(alb.dropInvalidHeaderFields, true);
  });


  it("삭제 보호를 활성화하면 ALB 삭제 보호도 활성화한다.", async () => {
    const { created } = await createLoadBalancer("protect-on", { ...ARGS, protect: true });

    assert.equal(created.loadBalancers[0].enableDeletionProtection, true);
  });

  it("삭제 보호를 비활성화하면 ALB 삭제 보호도 비활성화한다.", async () => {
    const { created } = await createLoadBalancer("protect-off", ARGS);

    assert.equal(created.loadBalancers[0].enableDeletionProtection, false);
  });

  it("HTTP 요청을 HTTPS로 리디렉션한다.", async () => {
    const { created } = await createLoadBalancer("http", ARGS);
    const http = created.listeners.find((listener) => listener.port === 80);

    assert.deepEqual(http, {
      loadBalancerArn: LOAD_BALANCER_ARN,
      port: 80,
      protocol: "HTTP",
      defaultActions: [
        { type: "redirect", redirect: { port: "443", protocol: "HTTPS", statusCode: "HTTP_301" } },
      ],
    });
  });

  it("HTTPS 리스너에 인증서를 연결하고, 일치하는 규칙이 없으면 404로 응답한다.", async () => {
    const { created, outputs } = await createLoadBalancer("https", ARGS);
    const https = created.listeners.find((listener) => listener.port === 443);

    assert.deepEqual(https, {
      loadBalancerArn: LOAD_BALANCER_ARN,
      port: 443,
      protocol: "HTTPS",
      sslPolicy: "ELBSecurityPolicy-TLS13-1-2-2021-06",
      certificateArn: CERTIFICATE_ARN,
      defaultActions: [
        {
          type: "fixed-response",
          fixedResponse: { statusCode: "404", contentType: "text/plain", messageBody: "Not Found" },
        },
      ],
    });
    assert.equal(outputs.httpsListenerArn, `${LOAD_BALANCER_ARN}/listener-443`);
  });

  it("레코드 연결에 필요한 값을 출력한다.", async () => {
    const { outputs } = await createLoadBalancer("outputs", ARGS);

    assert.equal(outputs.dnsName, "lb.ap-northeast-2.elb.amazonaws.com");
    assert.equal(outputs.zoneId, "ZWKZPGTI48KDX");
    assert.equal(outputs.securityGroupId, SECURITY_GROUP_ID);
  });

  describe("CloudFront만 접속하도록 지정하면", () => {
    it("443 포트 수신 규칙 하나만 생성한다.", async () => {
      const { created } = await createLoadBalancer("cloudfront-rules", { ...ARGS, ingress: "cloudfront" });

      assert.equal(created.ingressRules.length, 1);
    });

    it("CloudFront 원본용 IP 목록에서 오는 요청만 허용한다.", async () => {
      const { created } = await createLoadBalancer("cloudfront-source", { ...ARGS, ingress: "cloudfront" });

      assert.deepEqual(created.ingressRules[0], {
        securityGroupId: SECURITY_GROUP_ID,
        ipProtocol: "tcp",
        fromPort: 443,
        toPort: 443,
        prefixListId: CLOUDFRONT_PREFIX_LIST_ID,
      });
    });
  });
});

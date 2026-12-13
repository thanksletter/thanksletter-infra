import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as pulumi from "@pulumi/pulumi";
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

const ARGS: LoadBalancerArgs = {
  scheme: "internet-facing",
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
  const created: Created = {
    securityGroups: [],
    ingressRules: [],
    egressRules: [],
    loadBalancers: [],
    listeners: [],
  };

  await pulumi.runtime.setMocks(
    {
      newResource(resource) {
        const inputs: Inputs = resource.inputs;
        const id = `${resource.name}-id`;
        switch (resource.type) {
          case LoadBalancer.TYPE:
            return { id: undefined, state: inputs };
          case SECURITY_GROUP_TYPE:
            created.securityGroups.push(inputs);
            return { id: SECURITY_GROUP_ID, state: inputs };
          case INGRESS_RULE_TYPE:
            created.ingressRules.push(inputs);
            return { id, state: inputs };
          case EGRESS_RULE_TYPE:
            created.egressRules.push(inputs);
            return { id, state: inputs };
          case LOAD_BALANCER_TYPE:
            created.loadBalancers.push({ ...inputs, resourceName: resource.name });
            return {
              id,
              state: {
                ...inputs,
                arn: LOAD_BALANCER_ARN,
                dnsName: "lb.ap-northeast-2.elb.amazonaws.com",
                zoneId: "ZWKZPGTI48KDX",
              },
            };
          case LISTENER_TYPE:
            created.listeners.push(inputs);
            return { id, state: { ...inputs, arn: `${LOAD_BALANCER_ARN}/listener-${inputs.port}` } };
          default:
            throw new Error(`예상하지 않은 리소스가 생성되었습니다: ${resource.type}`);
        }
      },
      call(call) {
        throw new Error(`예상하지 않은 조회가 실행되었습니다: ${call.token}`);
      },
    },
    "thanksletter-shared",
    "main",
    false,
  );

  const loadBalancer = new LoadBalancer(name, args);
  const outputs = await pulumi.runtime.serializeProperties(name, {
    dnsName: loadBalancer.dnsName,
    zoneId: loadBalancer.zoneId,
    securityGroupId: loadBalancer.securityGroupId,
    httpsListenerArn: loadBalancer.httpsListenerArn,
  });
  return { outputs, created };
}

describe("로드 밸런서 컴포넌트", () => {
  it("80, 443 포트만 외부에서 받고 VPC 안으로만 내보낸다.", async () => {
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

  it("내부용이면 VPC 안에서 오는 요청만 받는 내부 ALB 를 만든다.", async () => {
    const { created } = await createLoadBalancer("internal", { ...ARGS, scheme: "internal" });

    assert.equal(created.loadBalancers[0].internal, true);
    assert.deepEqual(
      created.ingressRules.map((rule) => rule.cidrIpv4),
      ["10.0.0.0/16", "10.0.0.0/16"],
    );
  });

  it("지정한 서브넷에 외부용 ALB 를 만든다.", async () => {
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


  it("삭제 보호를 켜면 ALB 삭제 방지도 켠다.", async () => {
    const { created } = await createLoadBalancer("protect-on", { ...ARGS, protect: true });

    assert.equal(created.loadBalancers[0].enableDeletionProtection, true);
  });

  it("삭제 보호를 끄면 ALB 삭제 방지도 끈다.", async () => {
    const { created } = await createLoadBalancer("protect-off", ARGS);

    assert.equal(created.loadBalancers[0].enableDeletionProtection, false);
  });

  it("HTTP 요청은 HTTPS 로 넘긴다.", async () => {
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

  it("HTTPS 리스너에 인증서를 붙이고 연결 규칙이 없으면 404 로 응답한다.", async () => {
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
});

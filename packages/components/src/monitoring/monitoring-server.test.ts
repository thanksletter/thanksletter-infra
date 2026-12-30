import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { gunzipSync } from "node:zlib";
import * as pulumi from "@pulumi/pulumi";
import { type ResourceRecorder, recordPulumiMocks, valueOf } from "../pulumi-mocks";
import type { StoredSecret } from "../server";
import { MonitoringServer, type MonitoringServerArgs } from "./monitoring-server";

const INGRESS_RULE_TYPE = "aws:vpc/securityGroupIngressRule:SecurityGroupIngressRule";

function argsOf(clients: string[]): MonitoringServerArgs {
  return {
    name: "thanksletter-monitoring-main",
    region: "ap-northeast-2",
    amiId: "ami-123",
    vpcId: "vpc-123",
    subnetId: "subnet-api-a",
    clusterArn: "arn:cluster",
    services: [{ name: "thanksletter-prod-api", environment: "prod" }],
    logging: {
      allowKafkaClient: (client) => clients.push(client),
      bootstrapServers: pulumi.output("kafka:9094"),
      consumerSecret: { arn: pulumi.output("arn:consumer"), version: undefined as unknown as StoredSecret["version"] },
    },
    instanceType: "t4g.small",
    volumeSize: 20,
    retentionDays: 15,
    retentionSizeGb: 10,
    prometheusMemoryMb: 768,
    grafanaMemoryMb: 512,
    protect: false,
  };
}

let recorder: ResourceRecorder;

async function bootScriptOf(server: MonitoringServer): Promise<string> {
  const userData = await valueOf(server.instance.userDataBase64);
  return gunzipSync(Buffer.from(userData, "base64")).toString("utf8");
}

describe("모니터링 서버", () => {
  before(async () => {
    recorder = await recordPulumiMocks();
  });

  it("공인 IP를 부여하지 않는다.", async () => {
    const server = new MonitoringServer("monitoring-public-ip", argsOf([]));

    assert.equal(await valueOf(server.instance.associatePublicIpAddress), false);
  });

  it("지정한 서비스의 컨테이너만 지표 수집 대상으로 설정한다.", async () => {
    const script = await bootScriptOf(new MonitoringServer("monitoring-target", argsOf([])));

    assert.match(script, /regex: \(thanksletter-prod-api\);RUNNING/);
    assert.match(script, /clusters: \["arn:cluster"\]/);
    assert.match(script, /replacement: prod/);
  });

  it("시작 스크립트에 비밀번호 대신 저장 위치만 전달한다.", async () => {
    const script = await bootScriptOf(new MonitoringServer("monitoring-secret", argsOf([])));

    assert.match(script, /^CONSUMER_SECRET_ARN='arn:consumer'$/m);
    assert.doesNotMatch(script, /^[A-Z_]*PASSWORD='/m);
  });

  it("AWS 권한이 필요한 프로메테우스만 서버의 네트워크를 공유한다.", async () => {
    const script = await bootScriptOf(new MonitoringServer("monitoring-network", argsOf([])));

    assert.equal(script.match(/network_mode: host/g)?.length, 1);
    assert.match(script, /image: \$\{PROMETHEUS_IMAGE\}\n    network_mode: host/);
  });

  it("카프카와 지정한 서비스의 지표 포트에만 연결한다.", async () => {
    const clients: string[] = [];
    const server = new MonitoringServer("monitoring-rule", argsOf(clients));
    server.allowMetrics("api-prod", "sg-api-prod");
    await valueOf(server.instance.id);

    const names = recorder.namesOf(INGRESS_RULE_TYPE);
    const rules = recorder.inputsOf(INGRESS_RULE_TYPE).filter((_, index) => names[index].startsWith("monitoring-rule-"));

    assert.deepEqual(clients, ["thanksletter-monitoring-main"]);
    assert.deepEqual(
      rules.map(({ securityGroupId, fromPort, toPort }) => [securityGroupId, fromPort, toPort]),
      [["sg-api-prod", 9404, 9404]],
    );
  });
});

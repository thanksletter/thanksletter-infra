import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { gunzipSync } from "node:zlib";
import { type ResourceRecorder, recordPulumiMocks, valueOf } from "../pulumi-mocks";
import { LoggingServer, type LoggingServerArgs } from "./logging-server";

const INGRESS_RULE_TYPE = "aws:vpc/securityGroupIngressRule:SecurityGroupIngressRule";
const SECRET_TYPE = "aws:secretsmanager/secret:Secret";

const ARGS: LoggingServerArgs = {
  name: "thanksletter-log-main",
  region: "ap-northeast-2",
  amiId: "ami-123",
  vpcId: "vpc-123",
  subnetId: "subnet-api-a",
  environments: ["dev", "prod"],
  kafka: {
    instanceType: "t4g.medium",
    volumeSize: 20,
    heapMb: 1024,
    containerMemoryMb: 2560,
    partitions: 3,
    retentionHours: 72,
    retentionMbPerPartition: 512,
  },
  elk: {
    instanceType: "t4g.large",
    volumeSize: 50,
    elasticsearchHeapMb: 2048,
    elasticsearchMemoryMb: 3584,
    logstashHeapMb: 768,
    logstashMemoryMb: 1408,
    kibanaHeapMb: 1024,
    kibanaMemoryMb: 1536,
  },
  protect: false,
};

let recorder: ResourceRecorder;

async function bootScriptOf(server: LoggingServer, role: "kafka" | "elk"): Promise<string> {
  const userData = await valueOf(server[role].userDataBase64);
  return gunzipSync(Buffer.from(userData, "base64")).toString("utf8");
}

function settingsOf(script: string): string {
  const encoded = /echo '([^']+)' \| base64 -d > "[^"]+settings\.env"/.exec(script)?.[1] ?? "";
  return Buffer.from(encoded, "base64").toString("utf8");
}

describe("로그 수집 서버", () => {
  before(async () => {
    recorder = await recordPulumiMocks();
  });

  for (const role of ["kafka", "elk"] as const) {
    describe(`${role} 인스턴스`, () => {
      it("공인 IP를 부여하지 않는다.", async () => {
        const server = new LoggingServer(`${role}-public-ip`, ARGS);

        assert.equal(await valueOf(server[role].associatePublicIpAddress), false);
      });

      it("메타데이터는 토큰을 사용한 요청만 허용한다.", async () => {
        const server = new LoggingServer(`${role}-imds`, ARGS);

        assert.equal((await valueOf(server[role].metadataOptions)).httpTokens, "required");
      });

      it("디스크를 암호화하고 인스턴스를 삭제하면 함께 삭제한다.", async () => {
        const server = new LoggingServer(`${role}-volume`, ARGS);

        const volume = await valueOf(server[role].rootBlockDevice);

        assert.deepEqual([volume.encrypted, volume.deleteOnTermination], [true, true]);
      });

      it("CPU 크레딧을 초과해 추가 요금이 발생하지 않도록 standard 모드를 사용한다.", async () => {
        const server = new LoggingServer(`${role}-credit`, ARGS);

        assert.equal((await valueOf(server[role].creditSpecification))?.cpuCredits, "standard");
      });
    });
  }

  describe("카프카 설정", () => {
    it("환경마다 토픽을 지정하고 보관 기간과 용량을 밀리초와 바이트로 전달한다.", async () => {
      const server = new LoggingServer("kafka-topic", ARGS);

      const settings = settingsOf(await bootScriptOf(server, "kafka"));

      assert.match(settings, /^LOG_ENVIRONMENTS='dev prod'$/m);
      assert.match(settings, /^TOPIC_RETENTION_MS='259200000'$/m);
      assert.match(settings, /^TOPIC_RETENTION_BYTES='536870912'$/m);
    });

    it("지정한 클라이언트와 ELK 서버의 9094 포트 연결만 허용한다.", async () => {
      const server = new LoggingServer("kafka-ingress", ARGS);
      server.allowKafkaClient("api-prod", "sg-api-prod");
      await valueOf(server.elk.id);

      const names = recorder.namesOf(INGRESS_RULE_TYPE);
      const rules = recorder.inputsOf(INGRESS_RULE_TYPE).filter((_, index) => names[index].startsWith("kafka-ingress-"));

      assert.equal(rules.length, 2);
      assert.ok(rules.every(({ fromPort, toPort, cidrIpv4 }) => fromPort === 9094 && toPort === 9094 && cidrIpv4 === undefined));
      assert.ok(rules.some(({ referencedSecurityGroupId }) => referencedSecurityGroupId === "sg-api-prod"));
    });
  });

  describe("비밀번호", () => {
    it("전송 계정의 비밀번호를 환경마다 별도로 저장한다.", async () => {
      const server = new LoggingServer("producer-secret", ARGS);
      await valueOf(server.elk.id);

      const names = recorder.namesOf(SECRET_TYPE);

      assert.deepEqual([...server.producerSecrets.keys()], ["dev", "prod"]);
      assert.ok(names.includes("producer-secret-producer-dev"));
      assert.ok(names.includes("producer-secret-producer-prod"));
    });

    it("시작 스크립트에 비밀번호 대신 저장 위치만 전달한다.", async () => {
      const server = new LoggingServer("secret-script", ARGS);

      const settings = settingsOf(await bootScriptOf(server, "elk"));

      assert.match(settings, /^ELK_SECRET_ARN=/m);
      assert.doesNotMatch(settings, /PASSWORD/);
    });

    it("삭제하면 유예 기간 없이 제거한다.", async () => {
      const server = new LoggingServer("secret-recovery", ARGS);
      await valueOf(server.elk.id);

      const names = recorder.namesOf(SECRET_TYPE);
      const secrets = recorder.inputsOf(SECRET_TYPE).filter((_, index) => names[index].startsWith("secret-recovery-"));

      assert.deepEqual(secrets.map(({ recoveryWindowInDays }) => recoveryWindowInDays), [0, 0, 0, 0]);
    });
  });
});

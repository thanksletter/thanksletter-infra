import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import * as pulumi from "@pulumi/pulumi";
import { mockArn, usePulumiMocks, valueOf } from "../pulumi-mocks";
import {
  type InstanceRoleTrustPolicyDocument,
  type MemoryPolicyDocument,
  MemoryServer,
  type MemoryServerArgs,
} from "./memory-server";

const ARGS: MemoryServerArgs = {
  name: "thanksletter-redis-main",
  region: "ap-northeast-2",
  amiId: "ami-123",
  vpcId: "vpc-123",
  subnetId: "subnet-api-a",
  settings: {
    swapMb: 1024,
    environments: {
      dev: { port: 16379, containerMemoryMb: 288, redisConfig: { maxmemory: "128mb" } },
      prod: { port: 16380, containerMemoryMb: 288, redisConfig: { maxmemory: "128mb" } },
    },
  },
  instanceType: "t4g.micro",
  volumeSize: 8,
  logRetentionDays: 7,
  environments: ["dev", "prod"],
  protect: false,
};

describe("메모리 저장소 서버", () => {
  before(usePulumiMocks);

  describe("EC2 인스턴스", () => {
    it("지정한 인스턴스 유형을 사용한다.", async () => {
      const server = new MemoryServer("memory-type", ARGS);

      const instanceType = await valueOf(server.instance.instanceType);

      assert.equal(instanceType, "t4g.micro");
    });

    it("지정한 서브넷에 배치한다.", async () => {
      const server = new MemoryServer("memory-subnet", ARGS);

      const subnetId = await valueOf(server.instance.subnetId);

      assert.equal(subnetId, "subnet-api-a");
    });

    it("공인 IP를 부여하지 않는다.", async () => {
      const server = new MemoryServer("memory-public-ip", ARGS);

      const associated = await valueOf(server.instance.associatePublicIpAddress);

      assert.equal(associated, false);
    });

    it("메타데이터는 토큰을 사용한 요청만 허용한다.", async () => {
      const server = new MemoryServer("memory-imds", ARGS);

      const options = await valueOf(server.instance.metadataOptions);

      assert.equal(options.httpTokens, "required");
    });

    it("컨테이너에서는 메타데이터에 접근할 수 없도록 홉 수를 1로 제한한다.", async () => {
      const server = new MemoryServer("memory-imds-hop", ARGS);

      const options = await valueOf(server.instance.metadataOptions);

      assert.equal(options.httpPutResponseHopLimit, 1);
    });

    it("디스크를 암호화한다.", async () => {
      const server = new MemoryServer("memory-volume", ARGS);

      const volume = await valueOf(server.instance.rootBlockDevice);

      assert.equal(volume.encrypted, true);
    });

    it("CPU 크레딧을 초과해 추가 요금이 발생하지 않도록 standard 모드를 사용한다.", async () => {
      const server = new MemoryServer("memory-credit", ARGS);

      const credit = await valueOf(server.instance.creditSpecification);

      assert.equal(credit?.cpuCredits, "standard");
    });

    it("사용자 데이터는 암호화 값으로 다룬다.", async () => {
      const server = new MemoryServer("memory-user-data-secret", ARGS);

      const isSecret = await pulumi.isSecret(server.instance.userData);

      assert.equal(isSecret, true);
    });

    it("사용자 데이터를 변경해도 인스턴스를 교체하지 않는다.", async () => {
      const server = new MemoryServer("memory-user-data", ARGS);

      const replace = await valueOf(server.instance.userDataReplaceOnChange);

      assert.equal(replace, false);
    });

    describe("삭제 보호를 켜면", () => {
      it("API로 인스턴스를 종료할 수 없다.", async () => {
        const server = new MemoryServer("memory-protect", { ...ARGS, protect: true });

        const disabled = await valueOf(server.instance.disableApiTermination);

        assert.equal(disabled, true);
      });

      it("인스턴스가 종료돼도 디스크를 남긴다.", async () => {
        const server = new MemoryServer("memory-protect-volume", { ...ARGS, protect: true });

        const volume = await valueOf(server.instance.rootBlockDevice);

        assert.equal(volume.deleteOnTermination, false);
      });
    });
  });

  describe("비밀번호", () => {
    it("환경마다 따로 보관한다.", async () => {
      const server = new MemoryServer("memory-secret", ARGS);
      const { dev, prod } = server.secrets;
      assert.ok(dev && prod);

      const names = await Promise.all([valueOf(dev.name), valueOf(prod.name)]);

      assert.deepEqual(names, ["thanksletter-redis-main-dev-password", "thanksletter-redis-main-prod-password"]);
    });

    it("환경별 비밀번호 ARN을 반환한다.", async () => {
      const server = new MemoryServer("memory-secret-arn", ARGS);
      const prod = server.secretArns.prod;
      assert.ok(prod);

      const secretArn = await valueOf(prod);

      assert.equal(secretArn, mockArn("memory-secret-arn-prod-password"));
    });
  });

  describe("인스턴스 역할", () => {
    it("EC2만 역할을 맡을 수 있다.", async () => {
      const server = new MemoryServer("memory-trust", ARGS);

      const policy: InstanceRoleTrustPolicyDocument = JSON.parse(await valueOf(server.role.assumeRolePolicy));

      assert.deepEqual(policy.Statement[0].Principal, { Service: "ec2.amazonaws.com" });
    });

    it("비밀번호 조회와 저장은 이 서버의 비밀번호에만 허용한다.", async () => {
      const server = new MemoryServer("memory-policy-secret", ARGS);

      const policy: MemoryPolicyDocument = JSON.parse(await valueOf(server.policy.policy));

      assert.deepEqual(policy.Statement[0].Resource, [
        mockArn("memory-policy-secret-dev-password"),
        mockArn("memory-policy-secret-prod-password"),
      ]);
    });

    it("비밀번호 삭제 권한은 부여하지 않는다.", async () => {
      const server = new MemoryServer("memory-policy-delete", ARGS);

      const policy: MemoryPolicyDocument = JSON.parse(await valueOf(server.policy.policy));

      assert.ok(policy.Statement.every((statement) => !statement.Action.includes("secretsmanager:DeleteSecret")));
    });
  });

  describe("접속 허용", () => {
    it("지정한 환경의 Redis 포트로만 클라이언트 요청을 허용한다.", async () => {
      const server = new MemoryServer("memory-allow", ARGS);
      const { ingress } = server.allowClient("prod", "api", "sg-api-prod");

      const rule = await Promise.all([
        valueOf(ingress.referencedSecurityGroupId),
        valueOf(ingress.fromPort),
        valueOf(ingress.toPort),
      ]);

      assert.deepEqual(rule, ["sg-api-prod", 16380, 16380]);
    });

    it("클라이언트에서 Redis로 나가는 요청을 허용한다.", async () => {
      const server = new MemoryServer("memory-allow-egress", ARGS);
      const { egress } = server.allowClient("dev", "api", "sg-api-dev");

      const rule = await Promise.all([valueOf(egress.securityGroupId), valueOf(egress.fromPort), valueOf(egress.toPort)]);

      assert.deepEqual(rule, ["sg-api-dev", 16379, 16379]);
    });
  });
});

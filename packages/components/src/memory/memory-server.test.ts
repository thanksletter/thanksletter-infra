import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import * as pulumi from "@pulumi/pulumi";
import { type MockInputs, mockArn, type ResourceRecorder, recordPulumiMocks, valueOf } from "../pulumi-mocks";
import {
  type InstanceRoleTrustPolicyDocument,
  type MemoryPolicyDocument,
  MemoryServer,
  type MemoryServerArgs,
  type S3EndpointPolicyDocument,
} from "./memory-server";

const VPC_ENDPOINT_TYPE = "aws:ec2/vpcEndpoint:VpcEndpoint";
const RANDOM_PASSWORD_TYPE = "random:index/randomPassword:RandomPassword";
const SECRET_VERSION_TYPE = "aws:secretsmanager/secretVersion:SecretVersion";
const ARTIFACT_BUCKET_ARN = "arn:aws:s3:::thanksletter-artifacts";
const INSTANCE_TYPE = "aws:ec2/instance:Instance";
const PRIVATE_IP = "10.0.41.10";

function useMemoryMocks(): Promise<ResourceRecorder> {
  return recordPulumiMocks({
    state: (type, name) => {
      if (type === VPC_ENDPOINT_TYPE) {
        return { dnsEntries: [{ dnsName: `${name}.secretsmanager.ap-northeast-2.vpce.amazonaws.com` }], prefixListId: "pl-s3" };
      }
      if (type === INSTANCE_TYPE) {
        return { privateIp: PRIVATE_IP };
      }
      return type === SECRET_VERSION_TYPE ? { versionId: `${name}-version` } : {};
    },
  });
}

const ARGS: MemoryServerArgs = {
  name: "thanksletter-redis-main",
  region: "ap-northeast-2",
  amiId: "ami-123",
  vpcId: "vpc-123",
  subnetId: "subnet-cache-a",
  routeTableIds: ["rtb-cache-a", "rtb-cache-c"],
  artifactBucketName: "thanksletter-artifacts",
  artifactBucketArn: ARTIFACT_BUCKET_ARN,
  settings: {
    swapMb: 1024,
    environments: {
      dev: { port: 16379, containerMemoryMb: 288, redisConfig: { maxmemory: "128mb" } },
      prod: { port: 16380, containerMemoryMb: 288, redisConfig: { maxmemory: "128mb" } },
    },
  },
  instanceType: "t4g.micro",
  volumeSize: 8,
  environments: ["dev", "prod"],
  passwordVersions: { dev: 1, prod: 2 },
  protect: false,
};

let recorder: ResourceRecorder;

async function createdInputs(server: MemoryServer, type: string, prefix: string): Promise<MockInputs[]> {
  await valueOf(server.instance.userData);
  const names = recorder.namesOf(type);
  return recorder.inputsOf(type).filter((_, index) => names[index].startsWith(prefix));
}

describe("메모리 저장소 서버", () => {
  before(async () => {
    recorder = await useMemoryMocks();
  });

  describe("EC2 인스턴스", () => {
    it("지정한 인스턴스 유형을 사용한다.", async () => {
      const server = new MemoryServer("memory-type", ARGS);

      const instanceType = await valueOf(server.instance.instanceType);

      assert.equal(instanceType, "t4g.micro");
    });

    it("지정한 서브넷에 배치한다.", async () => {
      const server = new MemoryServer("memory-subnet", ARGS);

      const subnetId = await valueOf(server.instance.subnetId);

      assert.equal(subnetId, "subnet-cache-a");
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

  describe("접속 주소", () => {
    it("환경마다 암호화 파라미터로 보관한다.", async () => {
      const server = new MemoryServer("memory-connection", ARGS);
      const { dev, prod } = server.connectionParameters;
      assert.ok(dev && prod);

      const parameters = await Promise.all(
        [dev, prod].map(async (parameter) => ({ name: await valueOf(parameter.name), type: await valueOf(parameter.type) })),
      );

      assert.deepEqual(parameters, [
        { name: "/thanksletter-redis-main/dev/connection", type: "SecureString" },
        { name: "/thanksletter-redis-main/prod/connection", type: "SecureString" },
      ]);
    });

    it("인스턴스 사설 IP와 환경별 포트를 기록한다.", async () => {
      const server = new MemoryServer("memory-connection-value", ARGS);
      const prod = server.connectionParameters.prod;
      assert.ok(prod);

      const value = await valueOf(prod.value);

      assert.deepEqual(JSON.parse(value), { host: PRIVATE_IP, port: 16380 });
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

    it("비밀번호 값은 Pulumi가 환경마다 한 번 생성해 보관한다.", async () => {
      const server = new MemoryServer("memory-secret-version", ARGS);

      const passwords = await createdInputs(server, RANDOM_PASSWORD_TYPE, "memory-secret-version-");
      const versions = recorder.namesOf(SECRET_VERSION_TYPE).filter((name) => name.startsWith("memory-secret-version-"));

      assert.deepEqual(
        passwords.map(({ length, special }) => ({ length, special })),
        [
          { length: 40, special: false },
          { length: 40, special: false },
        ],
      );
      assert.deepEqual(versions, ["memory-secret-version-dev-password", "memory-secret-version-prod-password"]);
    });

    it("비밀번호 버전을 올리면 해당 환경의 비밀번호만 새로 생성한다.", async () => {
      const server = new MemoryServer("memory-secret-rotation", ARGS);

      const passwords = await createdInputs(server, RANDOM_PASSWORD_TYPE, "memory-secret-rotation-");
      const keepers = passwords.map(({ keepers }) => keepers);

      assert.deepEqual(keepers, [{ version: "1" }, { version: "2" }]);
    });

    it("환경별 비밀번호 버전 ID를 반환한다.", async () => {
      const server = new MemoryServer("memory-secret-version-id", ARGS);
      const dev = server.secretVersionIds.dev;
      assert.ok(dev);

      const versionId = await valueOf(dev);

      assert.equal(versionId, "memory-secret-version-id-dev-password-version");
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

    it("비밀번호는 조회만 허용한다.", async () => {
      const server = new MemoryServer("memory-policy-read", ARGS);

      const policy: MemoryPolicyDocument = JSON.parse(await valueOf(server.policy.policy));
      const actions = policy.Statement.flatMap((statement) => statement.Action);

      assert.deepEqual(
        actions.filter((action) => action.startsWith("secretsmanager:")),
        ["secretsmanager:GetSecretValue"],
      );
    });

    it("비밀번호 삭제 권한은 부여하지 않는다.", async () => {
      const server = new MemoryServer("memory-policy-delete", ARGS);

      const policy: MemoryPolicyDocument = JSON.parse(await valueOf(server.policy.policy));

      assert.ok(policy.Statement.every((statement) => !statement.Action.includes("secretsmanager:DeleteSecret")));
    });
  });

  describe("외부 통신 차단", () => {
    it("S3는 지정한 서브넷의 라우팅 테이블에 게이트웨이 엔드포인트로 연결한다.", async () => {
      const server = new MemoryServer("memory-s3-endpoint", ARGS);

      const endpoint = await Promise.all([
        valueOf(server.s3Endpoint.vpcEndpointType),
        valueOf(server.s3Endpoint.routeTableIds),
      ]);

      assert.deepEqual(endpoint, ["Gateway", ["rtb-cache-a", "rtb-cache-c"]]);
    });

    it("S3 엔드포인트로는 Amazon Linux 저장소와 배포 파일 버킷의 redis 폴더만 읽을 수 있다.", async () => {
      const server = new MemoryServer("memory-s3-policy", ARGS);

      const policy: S3EndpointPolicyDocument = JSON.parse(await valueOf(server.s3Endpoint.policy));

      assert.deepEqual(policy.Statement[0].Resource, [
        "arn:aws:s3:::al2023-repos-ap-northeast-2-de612dc2/*",
        `${ARTIFACT_BUCKET_ARN}/redis/*`,
      ]);
    });

    it("Secrets Manager 엔드포인트는 VPC 전체 DNS를 변경하지 않는다.", async () => {
      const server = new MemoryServer("memory-secrets-endpoint", ARGS);

      const privateDns = await valueOf(server.secretsEndpoint.privateDnsEnabled);

      assert.equal(privateDns, false);
    });

    it("배포 파일 버킷은 redis 폴더 읽기만 허용한다.", async () => {
      const server = new MemoryServer("memory-policy-artifacts", ARGS);

      const policy: MemoryPolicyDocument = JSON.parse(await valueOf(server.policy.policy));

      assert.deepEqual(
        policy.Statement.filter((statement) => statement.Action.some((action) => action.startsWith("s3:"))),
        [{ Effect: "Allow", Action: ["s3:GetObject"], Resource: [`${ARTIFACT_BUCKET_ARN}/redis/*`] }],
      );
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

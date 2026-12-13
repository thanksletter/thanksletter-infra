import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import type * as pulumi from "@pulumi/pulumi";
import { mockArn, usePulumiMocks, valueOf } from "../pulumi-mocks";
import {
  type ContainerDefinition,
  FargateService,
  type FargateServiceArgs,
  type ExecutionRoleTrustPolicyDocument,
} from "./service";

const LOAD_BALANCER_SECURITY_GROUP_ID = "sg-alb";
const LISTENER_ARN = "arn:aws:elasticloadbalancing:ap-northeast-2:000000000000:listener/app/lb/0/0";
const REPOSITORY_URL = "000000000000.dkr.ecr.ap-northeast-2.amazonaws.com/thanksletter-web";

const ARGS: FargateServiceArgs = {
  serviceName: "thanksletter-dev-web",
  containerName: "web",
  region: "ap-northeast-2",
  clusterArn: "arn:aws:ecs:ap-northeast-2:000000000000:cluster/thanksletter-cluster",
  vpcId: "vpc-123",
  subnetIds: ["subnet-a", "subnet-c"],
  loadBalancerSecurityGroupId: LOAD_BALANCER_SECURITY_GROUP_ID,
  listenerArn: LISTENER_ARN,
  repositoryUrl: REPOSITORY_URL,
  initialImageTag: "dev-initial",
  containerPort: 8080,
  healthCheckPath: "/healthz",
  cpu: 256,
  memory: 512,
  logRetentionDays: 7,
  desiredCount: 1,
  hosts: ["dev.thanksletter.com"],
  listenerPriority: 100,
  protect: false,
  originVerify: null,
};

describe("Fargate 서비스", () => {
  before(usePulumiMocks);

  describe("ECS 서비스", () => {
    it("지정한 이름으로 서비스를 생성한다.", async () => {
      const web = new FargateService("service-name", ARGS);

      const name = await valueOf(web.serviceName);

      assert.equal(name, "thanksletter-dev-web");
    });

    it("서비스 ARN을 반환한다.", async () => {
      const web = new FargateService("service-arn", ARGS);

      const arn = await valueOf(web.serviceArn);

      assert.equal(arn, mockArn("service-arn"));
    });

    it("지정한 클러스터에 배치한다.", async () => {
      const web = new FargateService("service-cluster", ARGS);

      const cluster = await valueOf(web.service.cluster);

      assert.equal(cluster, ARGS.clusterArn);
    });

    it("Fargate로 실행한다.", async () => {
      const web = new FargateService("service-launch", ARGS);

      const launchType = await valueOf(web.service.launchType);

      assert.equal(launchType, "FARGATE");
    });

    it("지정한 개수만큼 작업을 실행한다.", async () => {
      const web = new FargateService("service-count", { ...ARGS, desiredCount: 2 });

      const count = await valueOf(web.service.desiredCount);

      assert.equal(count, 2);
    });

    it("지정한 서브넷에 배치한다.", async () => {
      const web = new FargateService("service-subnets", ARGS);

      const network = await valueOf(web.service.networkConfiguration);

      assert.deepEqual(network?.subnets, ["subnet-a", "subnet-c"]);
    });

    it("작업에 공인 IP를 부여하지 않는다.", async () => {
      const web = new FargateService("service-public-ip", ARGS);

      const network = await valueOf(web.service.networkConfiguration);

      assert.equal(network?.assignPublicIp, false);
    });

    it("작업 보안 그룹을 적용한다.", async () => {
      const web = new FargateService("service-sg", ARGS);

      const network = await valueOf(web.service.networkConfiguration);

      assert.deepEqual(network?.securityGroups, ["service-sg-sg-id"]);
    });

    it("대상 그룹에 컨테이너 포트를 연결한다.", async () => {
      const web = new FargateService("service-target", ARGS);

      const loadBalancers = await valueOf(web.service.loadBalancers);

      assert.deepEqual(loadBalancers, [
        { targetGroupArn: mockArn("service-target-tg"), containerName: "web", containerPort: 8080 },
      ]);
    });

    it("배포가 실패하면 이전 버전으로 되돌린다.", async () => {
      const web = new FargateService("service-rollback", ARGS);

      const circuitBreaker = await valueOf(web.service.deploymentCircuitBreaker);

      assert.deepEqual(circuitBreaker, { enable: true, rollback: true });
    });

    it("배포 중에도 기존 작업 수를 유지한다.", async () => {
      const web = new FargateService("service-minimum", ARGS);

      const minimum = await valueOf(web.service.deploymentMinimumHealthyPercent);

      assert.equal(minimum, 100);
    });

    it("실행 역할에 정책이 연결된 뒤 생성한다.", async () => {
      let dependsOn: pulumi.CustomResourceOptions["dependsOn"];

      const web = new FargateService("service-depends", ARGS, {
        transformations: [
          (resource) => {
            if (resource.type === "aws:ecs/service:Service") {
              dependsOn = resource.opts.dependsOn;
            }
            return undefined;
          },
        ],
      });
      await valueOf(web.serviceName);

      assert.ok(Array.isArray(dependsOn) && dependsOn.includes(web.executionPolicyAttachment));
    });

    it("작업 정의 변경은 무시하고 CI가 배포한 버전을 유지한다.", async () => {
      const options = new Map<string, pulumi.CustomResourceOptions>();

      const web = new FargateService("service-ignore", ARGS, {
        transformations: [
          (resource) => {
            if (resource.type.startsWith("aws:")) {
              options.set(resource.type, resource.opts);
            }
            return undefined;
          },
        ],
      });
      await valueOf(web.serviceName);

      assert.deepEqual(options.get("aws:ecs/service:Service")?.ignoreChanges, ["taskDefinition"]);
    });
  });

  describe("작업 정의", () => {
    it("서비스 이름을 작업 정의 이름으로 사용한다.", async () => {
      const web = new FargateService("task-family", ARGS);

      const family = await valueOf(web.taskDefinitionFamily);

      assert.equal(family, "thanksletter-dev-web");
    });

    it("지정한 CPU를 할당한다.", async () => {
      const web = new FargateService("task-cpu", { ...ARGS, cpu: 512, memory: 1024 });

      const cpu = await valueOf(web.taskDefinition.cpu);

      assert.equal(cpu, "512");
    });

    it("지정한 메모리를 할당한다.", async () => {
      const web = new FargateService("task-memory", { ...ARGS, cpu: 512, memory: 1024 });

      const memory = await valueOf(web.taskDefinition.memory);

      assert.equal(memory, "1024");
    });

    it("실행 역할을 연결한다.", async () => {
      const web = new FargateService("task-execution", ARGS);

      const roleArn = await valueOf(web.taskDefinition.executionRoleArn);

      assert.equal(roleArn, mockArn("task-execution-execution"));
    });

    it("저장소의 초기 이미지 태그를 사용한다.", async () => {
      const web = new FargateService("task-image", ARGS);

      const [container]: ContainerDefinition[] = JSON.parse(await valueOf(web.taskDefinition.containerDefinitions));

      assert.equal(container.image, `${REPOSITORY_URL}:dev-initial`);
    });

    it("컨테이너 이름을 지정한다.", async () => {
      const web = new FargateService("task-container", ARGS);

      const [container]: ContainerDefinition[] = JSON.parse(await valueOf(web.taskDefinition.containerDefinitions));

      assert.equal(container.name, "web");
    });

    it("컨테이너 포트를 연다.", async () => {
      const web = new FargateService("task-port", ARGS);

      const [container]: ContainerDefinition[] = JSON.parse(await valueOf(web.taskDefinition.containerDefinitions));

      assert.deepEqual(container.portMappings, [{ containerPort: 8080, protocol: "tcp" }]);
    });

    it("컨테이너가 지정한 포트로 실행되도록 PORT 환경 변수를 지정한다.", async () => {
      const web = new FargateService("task-port-variable", { ...ARGS, containerPort: 8081 });

      const [container]: ContainerDefinition[] = JSON.parse(await valueOf(web.taskDefinition.containerDefinitions));

      assert.deepEqual(container.environment, [{ name: "PORT", value: "8081" }]);
    });

    it("서비스 로그 그룹으로 로그를 전송한다.", async () => {
      const web = new FargateService("task-logs", ARGS);

      const [container]: ContainerDefinition[] = JSON.parse(await valueOf(web.taskDefinition.containerDefinitions));

      assert.deepEqual(container.logConfiguration.options, {
        "awslogs-group": "/ecs/thanksletter-dev-web",
        "awslogs-region": "ap-northeast-2",
        "awslogs-stream-prefix": "web",
      });
    });
  });

  describe("실행 역할", () => {
    it("ECS 작업만 역할을 맡을 수 있다.", async () => {
      const web = new FargateService("execution-trust", ARGS);

      const policy: ExecutionRoleTrustPolicyDocument = JSON.parse(await valueOf(web.executionRole.assumeRolePolicy));

      assert.deepEqual(policy.Statement[0].Principal, { Service: "ecs-tasks.amazonaws.com" });
    });
  });

  describe("로그 그룹", () => {
    it("서비스 이름으로 로그 그룹을 생성한다.", async () => {
      const web = new FargateService("logs-name", ARGS);

      const name = await valueOf(web.logGroup.name);

      assert.equal(name, "/ecs/thanksletter-dev-web");
    });

    it("지정한 기간만 로그를 보관한다.", async () => {
      const web = new FargateService("logs-retention", { ...ARGS, logRetentionDays: 14 });

      const days = await valueOf(web.logGroup.retentionInDays);

      assert.equal(days, 14);
    });
  });

  describe("보안 그룹", () => {
    it("로드 밸런서에서 오는 요청만 허용한다.", async () => {
      const web = new FargateService("sg-source", ARGS);

      const source = await valueOf(web.ingressRule.referencedSecurityGroupId);

      assert.equal(source, LOAD_BALANCER_SECURITY_GROUP_ID);
    });

    it("컨테이너 포트로 들어오는 요청만 허용한다.", async () => {
      const web = new FargateService("sg-port", ARGS);

      const ports = [await valueOf(web.ingressRule.fromPort), await valueOf(web.ingressRule.toPort)];

      assert.deepEqual(ports, [8080, 8080]);
    });

    it("외부로 나가는 요청은 HTTPS만 허용한다.", async () => {
      const web = new FargateService("sg-egress", ARGS);

      const ports = [await valueOf(web.egressRule.fromPort), await valueOf(web.egressRule.toPort)];

      assert.deepEqual(ports, [443, 443]);
    });
  });

  describe("대상 그룹", () => {
    it("작업 IP를 대상으로 등록한다.", async () => {
      const web = new FargateService("tg-type", ARGS);

      const targetType = await valueOf(web.targetGroup.targetType);

      assert.equal(targetType, "ip");
    });

    it("지정한 경로로 상태를 확인한다.", async () => {
      const web = new FargateService("tg-health", ARGS);

      const healthCheck = await valueOf(web.targetGroup.healthCheck);

      assert.equal(healthCheck?.path, "/healthz");
    });

    it("200 응답만 정상으로 판단한다.", async () => {
      const web = new FargateService("tg-matcher", ARGS);

      const healthCheck = await valueOf(web.targetGroup.healthCheck);

      assert.equal(healthCheck?.matcher, "200");
    });
  });

  describe("리스너 규칙", () => {
    it("지정한 호스트로 들어온 요청만 전달한다.", async () => {
      const web = new FargateService("rule-host", ARGS);

      const conditions = await valueOf(web.listenerRule.conditions);

      assert.deepEqual(conditions, [{ hostHeader: { values: ["dev.thanksletter.com"] } }]);
    });

    it("CloudFront 확인 헤더가 있으면 헤더 값이 맞는 요청만 전달한다.", async () => {
      const web = new FargateService("rule-origin-verify", {
        ...ARGS,
        originVerify: { header: "X-Origin-Verify", token: "token-1234" },
      });

      const conditions = await valueOf(web.listenerRule.conditions);

      assert.deepEqual(conditions, [
        { hostHeader: { values: ["dev.thanksletter.com"] } },
        { httpHeader: { httpHeaderName: "X-Origin-Verify", values: ["token-1234"] } },
      ]);
    });

    it("서비스 대상 그룹으로 전달한다.", async () => {
      const web = new FargateService("rule-forward", ARGS);

      const actions = await valueOf(web.listenerRule.actions);

      assert.deepEqual(actions, [{ type: "forward", targetGroupArn: mockArn("rule-forward-tg") }]);
    });

    it("지정한 우선순위를 사용한다.", async () => {
      const web = new FargateService("rule-priority", ARGS);

      const priority = await valueOf(web.listenerRule.priority);

      assert.equal(priority, 100);
    });

    it("지정한 리스너에 추가한다.", async () => {
      const web = new FargateService("rule-listener", ARGS);

      const listenerArn = await valueOf(web.listenerRule.listenerArn);

      assert.equal(listenerArn, LISTENER_ARN);
    });
  });

  describe("삭제 보호를 활성화하면", () => {
    it("서비스에 삭제 보호를 적용한다.", async () => {
      const options = new Map<string, pulumi.CustomResourceOptions>();

      const web = new FargateService("protect-on-service", { ...ARGS, protect: true }, {
        transformations: [
          (resource) => {
            if (resource.type.startsWith("aws:")) {
              options.set(resource.type, resource.opts);
            }
            return undefined;
          },
        ],
      });
      await valueOf(web.serviceName);

      assert.equal(options.get("aws:ecs/service:Service")?.protect, true);
    });

    it("로그 그룹에 삭제 보호를 적용한다.", async () => {
      const options = new Map<string, pulumi.CustomResourceOptions>();

      const web = new FargateService("protect-on-logs", { ...ARGS, protect: true }, {
        transformations: [
          (resource) => {
            if (resource.type.startsWith("aws:")) {
              options.set(resource.type, resource.opts);
            }
            return undefined;
          },
        ],
      });
      await valueOf(web.serviceName);

      assert.equal(options.get("aws:cloudwatch/logGroup:LogGroup")?.protect, true);
    });
  });

  describe("삭제 보호를 비활성화하면", () => {
    it("서비스에 삭제 보호를 적용하지 않는다.", async () => {
      const options = new Map<string, pulumi.CustomResourceOptions>();

      const web = new FargateService("protect-off-service", ARGS, {
        transformations: [
          (resource) => {
            if (resource.type.startsWith("aws:")) {
              options.set(resource.type, resource.opts);
            }
            return undefined;
          },
        ],
      });
      await valueOf(web.serviceName);

      assert.equal(options.get("aws:ecs/service:Service")?.protect, false);
    });

    it("로그 그룹에 삭제 보호를 적용하지 않는다.", async () => {
      const options = new Map<string, pulumi.CustomResourceOptions>();

      const web = new FargateService("protect-off-logs", ARGS, {
        transformations: [
          (resource) => {
            if (resource.type.startsWith("aws:")) {
              options.set(resource.type, resource.opts);
            }
            return undefined;
          },
        ],
      });
      await valueOf(web.serviceName);

      assert.equal(options.get("aws:cloudwatch/logGroup:LogGroup")?.protect, false);
    });
  });
});

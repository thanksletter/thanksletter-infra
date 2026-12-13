import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type * as pulumi from "@pulumi/pulumi";
import { type MockInputs, mockArn, recordPulumiMocks, valueOf } from "../pulumi-mocks";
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

const RESOURCE_TYPE = {
  service: "aws:ecs/service:Service",
  taskDefinition: "aws:ecs/taskDefinition:TaskDefinition",
  executionRole: "aws:iam/role:Role",
  logGroup: "aws:cloudwatch/logGroup:LogGroup",
  ingressRule: "aws:vpc/securityGroupIngressRule:SecurityGroupIngressRule",
  egressRule: "aws:vpc/securityGroupEgressRule:SecurityGroupEgressRule",
  targetGroup: "aws:lb/targetGroup:TargetGroup",
  listenerRule: "aws:lb/listenerRule:ListenerRule",
} as const;

interface NetworkConfiguration {
  subnets: string[];
  assignPublicIp: boolean;
  securityGroups: string[];
}

interface HealthCheck {
  path: string;
  matcher: string;
}

type Created = { web: FargateService } & { [K in keyof typeof RESOURCE_TYPE]: MockInputs };

async function createService(
  name: string,
  args: FargateServiceArgs,
  opts?: pulumi.ComponentResourceOptions,
): Promise<Created> {
  const recorder = await recordPulumiMocks();
  const web = new FargateService(name, args, opts);
  await recorder.settle();
  const inputsOf = (type: string): MockInputs => recorder.inputsOf(type)[0];
  return {
    web,
    service: inputsOf(RESOURCE_TYPE.service),
    taskDefinition: inputsOf(RESOURCE_TYPE.taskDefinition),
    executionRole: inputsOf(RESOURCE_TYPE.executionRole),
    logGroup: inputsOf(RESOURCE_TYPE.logGroup),
    ingressRule: inputsOf(RESOURCE_TYPE.ingressRule),
    egressRule: inputsOf(RESOURCE_TYPE.egressRule),
    targetGroup: inputsOf(RESOURCE_TYPE.targetGroup),
    listenerRule: inputsOf(RESOURCE_TYPE.listenerRule),
  };
}

describe("Fargate 서비스", () => {
  describe("ECS 서비스", () => {
    it("지정한 이름으로 서비스를 생성한다.", async () => {
      const created = await createService("service-name", ARGS);

      const name = await valueOf(created.web.serviceName);

      assert.equal(name, "thanksletter-dev-web");
    });

    it("서비스 ARN을 반환한다.", async () => {
      const created = await createService("service-arn", ARGS);

      const arn = await valueOf(created.web.serviceArn);

      assert.equal(arn, mockArn("service-arn"));
    });

    it("지정한 클러스터에 배치한다.", async () => {
      const created = await createService("service-cluster", ARGS);

      const cluster = created.service.cluster;

      assert.equal(cluster, ARGS.clusterArn);
    });

    it("Fargate로 실행한다.", async () => {
      const created = await createService("service-launch", ARGS);

      const launchType = created.service.launchType;

      assert.equal(launchType, "FARGATE");
    });

    it("지정한 개수만큼 작업을 실행한다.", async () => {
      const created = await createService("service-count", { ...ARGS, desiredCount: 2 });

      const count = created.service.desiredCount;

      assert.equal(count, 2);
    });

    it("지정한 서브넷에 배치한다.", async () => {
      const created = await createService("service-subnets", ARGS);

      const network = created.service.networkConfiguration as NetworkConfiguration;

      assert.deepEqual(network.subnets, ["subnet-a", "subnet-c"]);
    });

    it("작업에 공인 IP를 부여하지 않는다.", async () => {
      const created = await createService("service-public-ip", ARGS);

      const network = created.service.networkConfiguration as NetworkConfiguration;

      assert.equal(network.assignPublicIp, false);
    });

    it("작업 보안 그룹을 적용한다.", async () => {
      const created = await createService("service-sg", ARGS);

      const network = created.service.networkConfiguration as NetworkConfiguration;

      assert.deepEqual(network.securityGroups, ["service-sg-sg-id"]);
    });

    it("대상 그룹에 컨테이너 포트를 연결한다.", async () => {
      const created = await createService("service-target", ARGS);

      const loadBalancers = created.service.loadBalancers;

      assert.deepEqual(loadBalancers, [
        { targetGroupArn: mockArn("service-target-tg"), containerName: "web", containerPort: 8080 },
      ]);
    });

    it("배포가 실패하면 이전 버전으로 되돌린다.", async () => {
      const created = await createService("service-rollback", ARGS);

      const circuitBreaker = created.service.deploymentCircuitBreaker;

      assert.deepEqual(circuitBreaker, { enable: true, rollback: true });
    });

    it("배포 중에도 기존 작업 수를 유지한다.", async () => {
      const created = await createService("service-minimum", ARGS);

      const minimum = created.service.deploymentMinimumHealthyPercent;

      assert.equal(minimum, 100);
    });

    it("실행 역할에 정책이 연결된 뒤 생성한다.", async () => {
      let dependsOn: pulumi.CustomResourceOptions["dependsOn"];
      let attachment: pulumi.Resource | undefined;

      await createService("service-depends", ARGS, {
        transformations: [
          (resource) => {
            if (resource.type === "aws:ecs/service:Service") {
              dependsOn = resource.opts.dependsOn;
            }
            if (resource.type === "aws:iam/rolePolicyAttachment:RolePolicyAttachment") {
              attachment = resource.resource;
            }
            return undefined;
          },
        ],
      });

      assert.ok(Array.isArray(dependsOn) && attachment !== undefined && dependsOn.includes(attachment));
    });

    it("작업 정의 변경은 무시하고 CI가 배포한 버전을 유지한다.", async () => {
      const options = new Map<string, pulumi.CustomResourceOptions>();

      const created = await createService("service-ignore", ARGS, {
        transformations: [
          (resource) => {
            if (resource.type.startsWith("aws:")) {
              options.set(resource.type, resource.opts);
            }
            return undefined;
          },
        ],
      });

      assert.deepEqual(options.get("aws:ecs/service:Service")?.ignoreChanges, ["taskDefinition"]);
    });
  });

  describe("작업 정의", () => {
    it("서비스 이름을 작업 정의 이름으로 사용한다.", async () => {
      const created = await createService("task-family", ARGS);

      const family = await valueOf(created.web.taskDefinitionFamily);

      assert.equal(family, "thanksletter-dev-web");
    });

    it("지정한 CPU를 할당한다.", async () => {
      const created = await createService("task-cpu", { ...ARGS, cpu: 512, memory: 1024 });

      const cpu = created.taskDefinition.cpu;

      assert.equal(cpu, "512");
    });

    it("지정한 메모리를 할당한다.", async () => {
      const created = await createService("task-memory", { ...ARGS, cpu: 512, memory: 1024 });

      const memory = created.taskDefinition.memory;

      assert.equal(memory, "1024");
    });

    it("실행 역할을 연결한다.", async () => {
      const created = await createService("task-execution", ARGS);

      const roleArn = created.taskDefinition.executionRoleArn;

      assert.equal(roleArn, mockArn("task-execution-execution"));
    });

    it("저장소의 초기 이미지 태그를 사용한다.", async () => {
      const created = await createService("task-image", ARGS);

      const [container]: ContainerDefinition[] = JSON.parse(String(created.taskDefinition.containerDefinitions));

      assert.equal(container.image, `${REPOSITORY_URL}:dev-initial`);
    });

    it("컨테이너 이름을 지정한다.", async () => {
      const created = await createService("task-container", ARGS);

      const [container]: ContainerDefinition[] = JSON.parse(String(created.taskDefinition.containerDefinitions));

      assert.equal(container.name, "web");
    });

    it("컨테이너 포트를 연다.", async () => {
      const created = await createService("task-port", ARGS);

      const [container]: ContainerDefinition[] = JSON.parse(String(created.taskDefinition.containerDefinitions));

      assert.deepEqual(container.portMappings, [{ containerPort: 8080, protocol: "tcp" }]);
    });

    it("컨테이너가 지정한 포트로 실행되도록 PORT 환경 변수를 지정한다.", async () => {
      const created = await createService("task-port-variable", { ...ARGS, containerPort: 8081 });

      const [container]: ContainerDefinition[] = JSON.parse(String(created.taskDefinition.containerDefinitions));

      assert.deepEqual(container.environment, [{ name: "PORT", value: "8081" }]);
    });

    it("서비스 로그 그룹으로 로그를 전송한다.", async () => {
      const created = await createService("task-logs", ARGS);

      const [container]: ContainerDefinition[] = JSON.parse(String(created.taskDefinition.containerDefinitions));

      assert.deepEqual(container.logConfiguration.options, {
        "awslogs-group": "/ecs/thanksletter-dev-web",
        "awslogs-region": "ap-northeast-2",
        "awslogs-stream-prefix": "web",
      });
    });
  });

  describe("실행 역할", () => {
    it("ECS 작업만 역할을 맡을 수 있다.", async () => {
      const created = await createService("execution-trust", ARGS);

      const policy: ExecutionRoleTrustPolicyDocument = JSON.parse(String(created.executionRole.assumeRolePolicy));

      assert.deepEqual(policy.Statement[0].Principal, { Service: "ecs-tasks.amazonaws.com" });
    });
  });

  describe("로그 그룹", () => {
    it("서비스 이름으로 로그 그룹을 생성한다.", async () => {
      const created = await createService("logs-name", ARGS);

      const name = created.logGroup.name;

      assert.equal(name, "/ecs/thanksletter-dev-web");
    });

    it("지정한 기간만 로그를 보관한다.", async () => {
      const created = await createService("logs-retention", { ...ARGS, logRetentionDays: 14 });

      const days = created.logGroup.retentionInDays;

      assert.equal(days, 14);
    });
  });

  describe("보안 그룹", () => {
    it("로드 밸런서에서 오는 요청만 허용한다.", async () => {
      const created = await createService("sg-source", ARGS);

      const source = created.ingressRule.referencedSecurityGroupId;

      assert.equal(source, LOAD_BALANCER_SECURITY_GROUP_ID);
    });

    it("컨테이너 포트로 들어오는 요청만 허용한다.", async () => {
      const created = await createService("sg-port", ARGS);

      const ports = [created.ingressRule.fromPort, created.ingressRule.toPort];

      assert.deepEqual(ports, [8080, 8080]);
    });

    it("외부로 나가는 요청은 HTTPS만 허용한다.", async () => {
      const created = await createService("sg-egress", ARGS);

      const ports = [created.egressRule.fromPort, created.egressRule.toPort];

      assert.deepEqual(ports, [443, 443]);
    });
  });

  describe("대상 그룹", () => {
    it("작업 IP를 대상으로 등록한다.", async () => {
      const created = await createService("tg-type", ARGS);

      const targetType = created.targetGroup.targetType;

      assert.equal(targetType, "ip");
    });

    it("지정한 경로로 상태를 확인한다.", async () => {
      const created = await createService("tg-health", ARGS);

      const healthCheck = created.targetGroup.healthCheck as HealthCheck;

      assert.equal(healthCheck.path, "/healthz");
    });

    it("200 응답만 정상으로 판단한다.", async () => {
      const created = await createService("tg-matcher", ARGS);

      const healthCheck = created.targetGroup.healthCheck as HealthCheck;

      assert.equal(healthCheck.matcher, "200");
    });
  });

  describe("리스너 규칙", () => {
    it("지정한 호스트로 들어온 요청만 전달한다.", async () => {
      const created = await createService("rule-host", ARGS);

      const conditions = created.listenerRule.conditions;

      assert.deepEqual(conditions, [{ hostHeader: { values: ["dev.thanksletter.com"] } }]);
    });

    it("CloudFront 확인 헤더가 있으면 헤더 값이 맞는 요청만 전달한다.", async () => {
      const created = await createService("rule-origin-verify", {
        ...ARGS,
        originVerify: { header: "X-Origin-Verify", token: "token-1234" },
      });

      const conditions = created.listenerRule.conditions;

      assert.deepEqual(conditions, [
        { hostHeader: { values: ["dev.thanksletter.com"] } },
        { httpHeader: { httpHeaderName: "X-Origin-Verify", values: ["token-1234"] } },
      ]);
    });

    it("서비스 대상 그룹으로 전달한다.", async () => {
      const created = await createService("rule-forward", ARGS);

      const actions = created.listenerRule.actions;

      assert.deepEqual(actions, [{ type: "forward", targetGroupArn: mockArn("rule-forward-tg") }]);
    });

    it("지정한 우선순위를 사용한다.", async () => {
      const created = await createService("rule-priority", ARGS);

      const priority = created.listenerRule.priority;

      assert.equal(priority, 100);
    });

    it("지정한 리스너에 추가한다.", async () => {
      const created = await createService("rule-listener", ARGS);

      const listenerArn = created.listenerRule.listenerArn;

      assert.equal(listenerArn, LISTENER_ARN);
    });
  });

  describe("삭제 보호를 활성화하면", () => {
    it("서비스에 삭제 보호를 적용한다.", async () => {
      const options = new Map<string, pulumi.CustomResourceOptions>();

      const created = await createService("protect-on-service", { ...ARGS, protect: true }, {
        transformations: [
          (resource) => {
            if (resource.type.startsWith("aws:")) {
              options.set(resource.type, resource.opts);
            }
            return undefined;
          },
        ],
      });

      assert.equal(options.get("aws:ecs/service:Service")?.protect, true);
    });

    it("로그 그룹에 삭제 보호를 적용한다.", async () => {
      const options = new Map<string, pulumi.CustomResourceOptions>();

      const created = await createService("protect-on-logs", { ...ARGS, protect: true }, {
        transformations: [
          (resource) => {
            if (resource.type.startsWith("aws:")) {
              options.set(resource.type, resource.opts);
            }
            return undefined;
          },
        ],
      });

      assert.equal(options.get("aws:cloudwatch/logGroup:LogGroup")?.protect, true);
    });
  });

  describe("삭제 보호를 비활성화하면", () => {
    it("서비스에 삭제 보호를 적용하지 않는다.", async () => {
      const options = new Map<string, pulumi.CustomResourceOptions>();

      const created = await createService("protect-off-service", ARGS, {
        transformations: [
          (resource) => {
            if (resource.type.startsWith("aws:")) {
              options.set(resource.type, resource.opts);
            }
            return undefined;
          },
        ],
      });

      assert.equal(options.get("aws:ecs/service:Service")?.protect, false);
    });

    it("로그 그룹에 삭제 보호를 적용하지 않는다.", async () => {
      const options = new Map<string, pulumi.CustomResourceOptions>();

      const created = await createService("protect-off-logs", ARGS, {
        transformations: [
          (resource) => {
            if (resource.type.startsWith("aws:")) {
              options.set(resource.type, resource.opts);
            }
            return undefined;
          },
        ],
      });

      assert.equal(options.get("aws:cloudwatch/logGroup:LogGroup")?.protect, false);
    });
  });
});

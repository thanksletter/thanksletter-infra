import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { type ResourceRecorder, recordPulumiMocks, valueOf } from "../pulumi-mocks";
import {
  AccessAttributes,
  AccessGroup,
  type AccessGroupArgs,
  type BastionAccessPolicyDocument,
  bastionAccessPolicyDocument,
  databaseUserArn,
} from "./access-group";
import { AccessUser } from "./access-user";

const ASSIGNMENT_TYPE = "aws:ssoadmin/accountAssignment:AccountAssignment";
const MEMBERSHIP_TYPE = "aws:identitystore/groupMembership:GroupMembership";
const BASTION_ARN = "arn:aws:ec2:ap-northeast-2:111111111111:instance/i-bastion";
const SECRET_ARN = "arn:aws:secretsmanager:ap-northeast-2:111111111111:secret:redis-dev-password";
const PARAMETER_ARN = "arn:aws:ssm:ap-northeast-2:111111111111:parameter/redis/dev/connection";
const DATABASE_USER_ARN = "arn:aws:rds-db:ap-northeast-2:111111111111:dbuser:db-ABC/${aws:PrincipalTag/userName}";
const TARGETS = {
  instanceArns: [BASTION_ARN],
  secretArns: [SECRET_ARN],
  parameterArns: [PARAMETER_ARN],
  databaseUserArns: [DATABASE_USER_ARN],
};

const ARGS: AccessGroupArgs = {
  name: "thanksletter-db-access",
  region: "ap-northeast-2",
  instanceArn: "arn:aws:sso:::instance/ssoins-123",
  identityStoreId: "d-123",
  accountId: "111111111111",
  bastionInstanceArns: [BASTION_ARN],
  secretArns: [SECRET_ARN],
  parameterArns: [PARAMETER_ARN],
  databaseResourceIds: ["db-ABC"],
  sessionHours: 8,
};

const PROFILE = { email: "member@example.com" };

let recorder: ResourceRecorder;

function createdOf(type: string, prefix: string) {
  const names = recorder.namesOf(type);
  return recorder.inputsOf(type).filter((_, index) => names[index].startsWith(prefix));
}

function statementWith(document: BastionAccessPolicyDocument, action: string) {
  const statement = document.Statement.find((candidate) => candidate.Action.includes(action));
  assert.ok(statement);
  return statement;
}

describe("접근 그룹", () => {
  before(async () => {
    recorder = await recordPulumiMocks({
      state: (type, name) => {
        if (type === "aws:identitystore/group:Group") {
          return { groupId: `${name}-group-id` };
        }
        return type === "aws:identitystore/user:User" ? { userId: `${name}-user-id` } : {};
      },
    });
  });

  describe("권한 세트", () => {
    it("지정한 시간만큼 로그인 세션을 유지한다.", async () => {
      const group = new AccessGroup("access-session", ARGS);

      const duration = await valueOf(group.permissionSet.sessionDuration);

      assert.equal(duration, "PT8H");
    });

    it("설명은 Identity Center가 허용하는 ASCII 문자만 사용한다.", async () => {
      const group = new AccessGroup("access-description", ARGS);

      const description = await valueOf(group.permissionSet.description);

      assert.match(description ?? "", /^[\x20-\x7E]+$/);
    });

    it("그룹에 계정 접근 권한을 부여한다.", async () => {
      const group = new AccessGroup("access-assignment", ARGS);
      await valueOf(group.assignment.id);

      const assignments = createdOf(ASSIGNMENT_TYPE, "access-assignment-");

      assert.deepEqual(
        assignments.map(({ principalType, principalId, targetType, targetId }) => ({
          principalType,
          principalId,
          targetType,
          targetId,
        })),
        [
          {
            principalType: "GROUP",
            principalId: "access-assignment-group-group-id",
            targetType: "AWS_ACCOUNT",
            targetId: "111111111111",
          },
        ],
      );
    });

    it("bastion 접속 정책을 연결한다.", async () => {
      const group = new AccessGroup("access-policy", ARGS);

      const policy = JSON.parse(await valueOf(group.policy.inlinePolicy)) as BastionAccessPolicyDocument;

      assert.deepEqual(policy, bastionAccessPolicyDocument("ap-northeast-2", TARGETS));
    });
  });

  describe("bastion 접속 정책", () => {
    const document = bastionAccessPolicyDocument("ap-northeast-2", TARGETS);

    it("SSH 세션 문서로 지정한 bastion에만 세션을 연다.", () => {
      const statement = statementWith(document, "ssm:StartSession");

      assert.deepEqual(statement.Resource, [
        BASTION_ARN,
        "arn:aws:ssm:ap-northeast-2::document/AWS-StartSSHSession",
      ]);
    });

    it("본인이 연 세션만 종료하거나 다시 연결한다.", () => {
      const statement = statementWith(document, "ssm:TerminateSession");

      assert.deepEqual(statement.Condition, {
        StringLike: { "ssm:resourceTag/aws:ssmmessages:session-id": ["${aws:userid}"] },
      });
    });

    it("임시 SSH 키는 ec2-user 사용자로만 등록한다.", () => {
      const statement = statementWith(document, "ec2-instance-connect:SendSSHPublicKey");

      assert.deepEqual(
        { resource: statement.Resource, condition: statement.Condition },
        { resource: [BASTION_ARN], condition: { StringEquals: { "ec2:osuser": "ec2-user" } } },
      );
    });

    it("Redis 비밀번호는 지정한 비밀만 읽는다.", () => {
      const statement = statementWith(document, "secretsmanager:GetSecretValue");

      assert.deepEqual(statement.Resource, [SECRET_ARN]);
    });

    it("Redis 접속 주소는 지정한 파라미터만 읽는다.", () => {
      const statement = statementWith(document, "ssm:GetParameter");

      assert.deepEqual(statement.Resource, [PARAMETER_ARN]);
    });

    it("Redis 대상이 없으면 비밀과 파라미터 읽기 권한을 두지 않는다.", () => {
      const actions = bastionAccessPolicyDocument("ap-northeast-2", {
        instanceArns: [BASTION_ARN],
        secretArns: [],
        parameterArns: [],
        databaseUserArns: [],
      }).Statement.flatMap((statement) => statement.Action);

      assert.ok(!actions.includes("secretsmanager:GetSecretValue") && !actions.includes("ssm:GetParameter"));
    });

    it("MySQL에는 로그인한 사용자 이름과 같은 계정으로만 접속한다.", () => {
      const statement = statementWith(document, "rds-db:connect");

      assert.deepEqual(statement.Resource, [DATABASE_USER_ARN]);
    });

    it("그 밖에는 인스턴스와 데이터베이스 조회만 허용한다.", () => {
      const statement = statementWith(document, "ec2:DescribeInstances");

      assert.deepEqual(statement.Action, ["ec2:DescribeInstances", "rds:DescribeDBInstances"]);
    });
  });
});

describe("접근 사용자", () => {
  it("이메일은 암호화 설정 값을 사용한다.", async () => {
    const user = new AccessUser("user-secret", {
      userName: "member",
      identityStoreId: "d-123",
      groupIds: ["group-1"],
      profile: PROFILE,
    });

    const email = await valueOf(user.user.emails.apply((emails) => emails?.value ?? ""));

    assert.equal(email, "member@example.com");
  });

  it("지정한 그룹마다 사용자를 추가한다.", async () => {
    const user = new AccessUser("user-groups", {
      userName: "member",
      identityStoreId: "d-123",
      groupIds: ["group-1", "group-2"],
      profile: PROFILE,
    });
    await Promise.all(user.memberships.map((membership) => valueOf(membership.id)));

    const memberships = createdOf(MEMBERSHIP_TYPE, "user-groups-");

    assert.deepEqual(
      memberships.map(({ groupId, memberId }) => ({ groupId, memberId })),
      [
        { groupId: "group-1", memberId: "user-groups-user-id" },
        { groupId: "group-2", memberId: "user-groups-user-id" },
      ],
    );
  });
});

describe("접근 속성", () => {
  it("Identity Center 사용자 이름을 userName 세션 태그로 전달한다.", async () => {
    const attributes = new AccessAttributes("attributes", { instanceArn: "arn:aws:sso:::instance/ssoins-123" });

    const values = await valueOf(attributes.attributes.attributes);

    assert.deepEqual(
      values.map(({ key, values: sources }) => ({ key, sources: sources.flatMap((value) => value.sources) })),
      [{ key: "userName", sources: ["${path:userName}"] }],
    );
  });
});

describe("MySQL 사용자 ARN", () => {
  it("세션 태그의 사용자 이름을 MySQL 계정 이름으로 사용한다.", () => {
    assert.equal(
      databaseUserArn("ap-northeast-2", "111111111111", "db-ABC"),
      DATABASE_USER_ARN,
    );
  });
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  bootScript,
  COMPOSE_FILE_PATH,
  memoryUserData,
  type MemoryUserDataArgs,
  redisConfig,
  redisEnv,
  type RedisInstanceArgs,
  SETUP_SCRIPT_PATH,
  settingsEnv,
} from "./user-data";

const SECRET_ARN = "arn:aws:secretsmanager:ap-northeast-2:000000000000:secret:thanksletter-redis-main-dev-password";
const USER_DATA_LIMIT_BYTES = 16384;

const DEV: RedisInstanceArgs = {
  env: "dev",
  secretArn: SECRET_ARN,
  port: 16379,
  containerMemoryMb: 288,
  redisConfig: { maxmemory: "128mb", "maxmemory-policy": "noeviction", save: '""' },
};

const PROD: RedisInstanceArgs = { ...DEV, env: "prod", port: 16380 };

const ARGS: MemoryUserDataArgs = {
  region: "ap-northeast-2",
  logGroupName: "/ec2/thanksletter-redis-main",
  swapMb: 1024,
  instances: [DEV, PROD],
};

function decodedFiles(script: string): string[] {
  return [...script.matchAll(/^echo '([A-Za-z0-9+/=]+)' \| base64 -d/gm)].map((match) =>
    Buffer.from(match[1], "base64").toString("utf8"),
  );
}

describe("Redis 설정 파일", () => {
  it("지정한 포트로 실행한다.", () => {
    const config = redisConfig(DEV);

    assert.match(config, /^port 16379$/m);
  });

  it("ACL 파일로 비밀번호를 확인한다.", () => {
    const config = redisConfig(DEV);

    assert.match(config, /^aclfile \/usr\/local\/etc\/redis\/users\.acl$/m);
  });

  it("암호화 설정의 항목을 이름 값 형태로 한 줄씩 기록한다.", () => {
    const config = redisConfig(DEV);

    assert.match(config, /^maxmemory 128mb\nmaxmemory-policy noeviction\nsave ""$/m);
  });
});

describe("공통 설정 값 파일", () => {
  it("스왑 크기를 전달한다.", () => {
    const env = settingsEnv(ARGS);

    assert.match(env, /^SWAP_MB=1024$/m);
  });

  it("로그 그룹을 전달한다.", () => {
    const env = settingsEnv(ARGS);

    assert.match(env, /^LOG_GROUP_NAME=\/ec2\/thanksletter-redis-main$/m);
  });
});

describe("환경별 설정 값 파일", () => {
  it("환경 이름을 전달한다.", () => {
    const env = redisEnv(PROD);

    assert.match(env, /^REDIS_ENV=prod$/m);
  });

  it("Redis 포트를 전달한다.", () => {
    const env = redisEnv(DEV);

    assert.match(env, /^REDIS_PORT=16379$/m);
  });

  it("컨테이너 메모리 제한을 전달한다.", () => {
    const env = redisEnv(DEV);

    assert.match(env, /^CONTAINER_MEMORY_MB=288$/m);
  });

  it("컨테이너 스왑 포함 한도는 메모리 제한의 2배로 전달한다.", () => {
    const env = redisEnv(DEV);

    assert.match(env, /^CONTAINER_MEMSWAP_MB=576$/m);
  });

  it("비밀번호 대신 비밀번호를 보관한 위치만 전달한다.", () => {
    const env = redisEnv(DEV);

    assert.match(env, /^SECRET_ARN=arn:aws:secretsmanager:/m);
  });
});

describe("Docker Compose 파일", () => {
  it("포트와 메모리 값을 파일에 적지 않고 변수로 받는다.", () => {
    const compose = readFileSync(COMPOSE_FILE_PATH, "utf8");

    assert.ok(
      ["${REDIS_PORT}", "${CONTAINER_MEMORY_MB}", "${CONTAINER_MEMSWAP_MB}"].every((name) => compose.includes(name)),
    );
  });

  it("환경마다 프로젝트 이름과 데이터 폴더를 나눈다.", () => {
    const compose = readFileSync(COMPOSE_FILE_PATH, "utf8");

    assert.ok(
      ["name: thanksletter-redis-${REDIS_ENV}", "/var/lib/thanksletter-redis/${REDIS_ENV}:/data"].every((text) =>
        compose.includes(text),
      ),
    );
  });

  it("다이제스트로 고정한 Redis 이미지를 사용한다.", () => {
    const compose = readFileSync(COMPOSE_FILE_PATH, "utf8");

    assert.match(compose, /image: public\.ecr\.aws\/docker\/library\/redis:[0-9.]+-alpine@sha256:[0-9a-f]{64}/);
  });

  it("로그를 CloudWatch로 전송한다.", () => {
    const compose = readFileSync(COMPOSE_FILE_PATH, "utf8");

    assert.match(compose, /driver: awslogs/);
  });
});

describe("설정 스크립트", () => {
  it("bash 문법 오류가 없다.", () => {
    const result = spawnSync("bash", ["-n", SETUP_SCRIPT_PATH]);

    assert.equal(result.status, 0, result.stderr.toString());
  });

  it("명령이 실패하면 즉시 중단한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /^set -euo pipefail$/m);
  });

  it("Docker Compose 바이너리의 체크섬을 확인한 뒤 설치한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /echo "\$COMPOSE_SHA256 {2}\$download" \| sha256sum -c --status\n {2}install /);
  });

  it("환경마다 설정 값을 따로 읽어 실행한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /for env_dir in "\$ENVS_DIR"\/\*\/; do\n {2}start_environment/);
  });

  it("설정에서 빠진 환경의 Redis는 중지한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /docker compose -p "\$project" down/);
  });

  it("비밀번호가 없을 때만 새로 생성한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /if \[\[ "\$versions" != "0" \]\]; then\n {4}return/);
  });

  it("디스크에는 비밀번호 대신 해시만 저장한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /printf 'user default on #%s ~\* &\* \+@all\\n' "\$password_hash"/);
  });

  it("실행 명령을 화면에 출력하지 않는다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.doesNotMatch(script, /set -x/);
  });

  it("커널을 Redis 권장값으로 설정한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /^vm\.overcommit_memory = 1$/m);
  });

  it("투명 대용량 페이지를 비활성화한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /echo never >\/sys\/kernel\/mm\/transparent_hugepage\/enabled/);
  });
});

describe("부팅 스크립트", () => {
  it("bash 문법 오류가 없다.", () => {
    const result = spawnSync("bash", ["-n"], { input: bootScript(ARGS) });

    assert.equal(result.status, 0, result.stderr.toString());
  });

  it("공통 파일과 환경별 설정 값, Redis 설정을 순서대로 기록한다.", () => {
    const files = decodedFiles(bootScript(ARGS));

    assert.deepEqual(files, [
      settingsEnv(ARGS),
      readFileSync(COMPOSE_FILE_PATH, "utf8"),
      readFileSync(SETUP_SCRIPT_PATH, "utf8"),
      redisEnv(DEV),
      redisConfig(DEV),
      redisEnv(PROD),
      redisConfig(PROD),
    ]);
  });

  it("이전 환경 설정을 지우고 새로 기록한다.", () => {
    const script = bootScript(ARGS);

    assert.match(script, /^rm -rf "\/opt\/thanksletter-redis\/envs"$/m);
  });

  it("마지막에 설정 스크립트를 실행한다.", () => {
    const script = bootScript(ARGS);

    assert.match(script, /bash "\/opt\/thanksletter-redis\/setup\.sh"\n$/);
  });
});

describe("EC2 사용자 데이터", () => {
  it("부팅할 때마다 부팅 스크립트를 실행한다.", () => {
    const userData = memoryUserData(ARGS);

    assert.match(userData, /cloud_final_modules:\n {2}- \[scripts-user, always\]/);
  });

  it("EC2 사용자 데이터 크기 제한보다 작다.", () => {
    const userData = memoryUserData(ARGS);

    assert.ok(Buffer.byteLength(userData) < USER_DATA_LIMIT_BYTES);
  });
});

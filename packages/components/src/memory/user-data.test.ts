import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  ACL_SCRIPT_PATH,
  ACL_SYNC_SCRIPT_PATH,
  bootScript,
  ARTIFACTS_FILE_PATH,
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
  artifactBucket: "thanksletter-artifacts",
  secretsEndpointUrl: "https://vpce-123.secretsmanager.ap-northeast-2.vpce.amazonaws.com",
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

  it("배포 파일 버킷을 전달한다.", () => {
    const env = settingsEnv(ARGS);

    assert.match(env, /^ARTIFACT_BUCKET=thanksletter-artifacts$/m);
  });

  it("Secrets Manager 엔드포인트 주소를 전달한다.", () => {
    const env = settingsEnv(ARGS);

    assert.match(env, /^SECRETS_ENDPOINT_URL=https:\/\/vpce-123\.secretsmanager\./m);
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

  it("설정 파일은 개별 파일이 아닌 환경별 설정 폴더로 연결한다.", () => {
    const compose = readFileSync(COMPOSE_FILE_PATH, "utf8");

    assert.match(compose, /- \/opt\/thanksletter-redis\/envs\/\$\{REDIS_ENV\}\/config:\/usr\/local\/etc\/redis:ro/);
    assert.doesNotMatch(compose, /users\.acl:|redis\.conf:/);
  });

  it("미리 불러온 Redis 이미지만 사용하고 외부에서 받지 않는다.", () => {
    const compose = readFileSync(COMPOSE_FILE_PATH, "utf8");

    assert.match(compose, /image: \$\{REDIS_IMAGE\}\n {4}pull_policy: never/);
  });

  it("로그는 서버에 크기를 제한해 저장한다.", () => {
    const compose = readFileSync(COMPOSE_FILE_PATH, "utf8");

    assert.match(compose, /driver: json-file\n {6}options:\n {8}max-size: 10m/);
  });
});

describe("배포 파일 버전", () => {
  it("Redis 이미지를 다이제스트와 이미지 ID로 고정한다.", () => {
    const versions = readFileSync(ARTIFACTS_FILE_PATH, "utf8");

    assert.match(versions, /^REDIS_IMAGE_DIGEST=sha256:[0-9a-f]{64}$/m);
    assert.match(versions, /^REDIS_IMAGE_ID=sha256:[0-9a-f]{64}$/m);
  });

  it("Docker Compose 바이너리를 체크섬으로 고정한다.", () => {
    const versions = readFileSync(ARTIFACTS_FILE_PATH, "utf8");

    assert.match(versions, /^COMPOSE_SHA256=[0-9a-f]{64}$/m);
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

  it("배포 파일은 S3 버킷에서만 받는다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.doesNotMatch(script, /curl|https:\/\/github\.com|docker pull/);
  });

  it("불러온 Redis 이미지의 ID가 다르면 중단한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /\[\[ "\$\(docker image inspect --format '\{\{\.Id\}\}' "\$REDIS_IMAGE"\)" == "\$REDIS_IMAGE_ID" \]\]\n\}/);
  });

  it("Secrets Manager는 VPC 엔드포인트로만 호출한다.", () => {
    const scripts = [SETUP_SCRIPT_PATH, ACL_SCRIPT_PATH, ACL_SYNC_SCRIPT_PATH].map((path) => readFileSync(path, "utf8"));

    assert.ok(scripts.every((script) => !/aws secretsmanager (?!--endpoint-url)/.test(script)));
  });

  it("환경마다 설정 값을 따로 읽어 실행한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /for env_dir in "\$ENVS_DIR"\/\*\/; do\n {2}start_environment/);
  });

  it("설정에서 빠진 환경의 Redis는 중지한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /docker compose -p "\$project" down/);
  });

  it("비밀번호는 생성하지 않고 조회만 한다.", () => {
    const scripts = [SETUP_SCRIPT_PATH, ACL_SCRIPT_PATH, ACL_SYNC_SCRIPT_PATH].map((path) => readFileSync(path, "utf8"));

    assert.ok(scripts.every((script) => !/get-random-password|put-secret-value/.test(script)));
  });

  it("Redis를 재시작하지 않고 비밀번호 변경을 반영하도록 주기적으로 ACL을 동기화한다.", () => {
    const script = readFileSync(SETUP_SCRIPT_PATH, "utf8");

    assert.match(script, /^readonly ACL_SYNC_INTERVAL=30s$/m);
    assert.match(script, /ExecStart=\/bin\/bash \$APP_DIR\/sync-acl\.sh/);
    assert.match(script, /systemctl enable --now "\$ACL_SYNC_UNIT\.timer"/);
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
      readFileSync(ARTIFACTS_FILE_PATH, "utf8"),
      readFileSync(COMPOSE_FILE_PATH, "utf8"),
      readFileSync(ACL_SCRIPT_PATH, "utf8"),
      readFileSync(ACL_SYNC_SCRIPT_PATH, "utf8"),
      readFileSync(SETUP_SCRIPT_PATH, "utf8"),
      redisEnv(DEV),
      redisConfig(DEV),
      redisEnv(PROD),
      redisConfig(PROD),
    ]);
  });

  it("Redis 설정 파일은 환경별 설정 폴더에 기록한다.", () => {
    const script = bootScript(ARGS);

    assert.match(script, /install -d -m 0700 "\/opt\/thanksletter-redis\/envs\/dev\/config"/);
    assert.match(script, /base64 -d > "\/opt\/thanksletter-redis\/envs\/dev\/config\/redis\.conf"/);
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

const CURRENT_PASSWORD = "current-password";
const PREVIOUS_PASSWORD = "previous-password";

interface AclRun {
  status: number | null;
  stdout: string;
}

function runAcl(command: string, passwords: Record<string, string>, acceptedPassword = ""): AclRun {
  const stub = [
    `. "${ACL_SCRIPT_PATH}"`,
    "secret_value() {",
    '  case "$1" in',
    ...Object.entries(passwords).map(([stage, value]) => `    ${stage}) printf '%s' '${value}' ;;`),
    "    *) return 1 ;;",
    "  esac",
    "}",
    "docker() {",
    `  if [[ "$REDISCLI_AUTH" == '${acceptedPassword}' ]]; then echo OK; else echo 'WRONGPASS'; fi`,
    "}",
    "PROJECT_PREFIX=thanksletter-redis- REDIS_ENV=dev REDIS_PORT=16379",
    command,
  ].join("\n");
  const result = spawnSync("bash", ["-c", stub]);
  return { status: result.status, stdout: result.stdout.toString() };
}

function hashOf(password: string): string {
  return createHash("sha256").update(password).digest("hex");
}

describe("ACL 동기화", () => {
  it("bash 문법 오류가 없다.", () => {
    const results = [ACL_SCRIPT_PATH, ACL_SYNC_SCRIPT_PATH].map((path) => spawnSync("bash", ["-n", path]));

    assert.ok(results.every((result) => result.status === 0));
  });

  it("현재 비밀번호와 직전 비밀번호를 모두 허용한다.", () => {
    const result = runAcl("acl_content", { AWSCURRENT: CURRENT_PASSWORD, AWSPREVIOUS: PREVIOUS_PASSWORD });

    assert.equal(
      result.stdout,
      `user default on #${hashOf(CURRENT_PASSWORD)} #${hashOf(PREVIOUS_PASSWORD)} ~* &* +@all\n`,
    );
  });

  it("직전 비밀번호가 없으면 현재 비밀번호만 허용한다.", () => {
    const result = runAcl("acl_content", { AWSCURRENT: CURRENT_PASSWORD });

    assert.equal(result.stdout, `user default on #${hashOf(CURRENT_PASSWORD)} ~* &* +@all\n`);
  });

  it("현재 비밀번호를 조회하지 못하면 실패한다.", () => {
    const result = runAcl("acl_content", {});

    assert.notEqual(result.status, 0);
  });

  it("실행 중인 Redis가 허용하는 비밀번호로 ACL을 다시 불러온다.", () => {
    const result = runAcl(
      "reload_acl",
      { AWSCURRENT: CURRENT_PASSWORD, AWSPREVIOUS: PREVIOUS_PASSWORD },
      CURRENT_PASSWORD,
    );

    assert.equal(result.status, 0);
  });

  it("어느 비밀번호로도 접속하지 못하면 실패한다.", () => {
    const result = runAcl("reload_acl", { AWSCURRENT: CURRENT_PASSWORD, AWSPREVIOUS: PREVIOUS_PASSWORD }, "other");

    assert.notEqual(result.status, 0);
  });

  it("ACL을 다시 불러오지 못하면 이전 ACL 파일로 되돌린다.", () => {
    const script = readFileSync(ACL_SYNC_SCRIPT_PATH, "utf8");

    assert.match(script, /if ! reload_acl; then\n {6}printf '%s\\n' "\$previous" >"\$env_dir\/config\/users\.acl"/);
  });

  it("Redis를 재시작하지 않는다.", () => {
    const script = readFileSync(ACL_SYNC_SCRIPT_PATH, "utf8");

    assert.doesNotMatch(script, /docker compose|restart/);
  });
});

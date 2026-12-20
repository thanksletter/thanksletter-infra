#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

fail() {
  echo "오류: $1" >&2
  exit 1
}

checksum() {
  if command -v sha256sum >/dev/null; then
    sha256sum "$1" | cut -d ' ' -f 1
  else
    shasum -a 256 "$1" | cut -d ' ' -f 1
  fi
}

[[ $# -eq 1 ]] || fail "버킷 이름을 지정해 주세요. 사용법: bash scripts/redis-artifacts.sh <버킷 이름>"
readonly BUCKET="$1"
readonly WORK_DIR=.redis-artifacts

set -a
. packages/components/src/memory/files/artifact-versions.sh
set +a

readonly COMPOSE_FILE="$WORK_DIR/docker-compose-linux-aarch64"
readonly IMAGE_FILE="$WORK_DIR/${REDIS_IMAGE_ID#sha256:}.tar"
readonly SOURCE_IMAGE="${REDIS_IMAGE%:*}@$REDIS_IMAGE_DIGEST"

mkdir -p "$WORK_DIR"
curl -fsSL --proto '=https' --tlsv1.2 -o "$COMPOSE_FILE" \
  "https://github.com/docker/compose/releases/download/$COMPOSE_VERSION/docker-compose-linux-aarch64"
[[ "$(checksum "$COMPOSE_FILE")" == "$COMPOSE_SHA256" ]] || fail "docker compose 체크섬이 일치하지 않습니다."

docker pull --quiet --platform linux/arm64 "$SOURCE_IMAGE" >/dev/null
docker tag "$SOURCE_IMAGE" "$REDIS_IMAGE"
[[ "$(docker image inspect --format '{{.Id}}' "$REDIS_IMAGE")" == "$REDIS_IMAGE_ID" ]] || fail "Redis 이미지 ID가 일치하지 않습니다."
docker save --platform linux/arm64 -o "$IMAGE_FILE" "$REDIS_IMAGE"

docker compose run --rm -T infra bash -c "
  aws s3 cp --only-show-errors '$COMPOSE_FILE' 's3://$BUCKET/redis/compose/$COMPOSE_VERSION/docker-compose-linux-aarch64'
  aws s3 cp --only-show-errors '$IMAGE_FILE' 's3://$BUCKET/redis/images/${REDIS_IMAGE_ID#sha256:}.tar'
" </dev/null
rm -rf "$WORK_DIR"
echo "Redis 배포 파일을 업로드했습니다."

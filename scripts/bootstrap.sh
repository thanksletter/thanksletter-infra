#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/.env"

fail() {
  echo "오류: $*" >&2
  exit 1
}

[ -f "$ENV_FILE" ] || fail ".env가 없습니다. 루트에 .env를 만들고 AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY를 입력해 주세요."

set -a
. "$ENV_FILE"
set +a

[ -n "${AWS_ACCESS_KEY_ID:-}" ] || fail ".env에 AWS_ACCESS_KEY_ID를 입력해 주세요."
[ -n "${AWS_SECRET_ACCESS_KEY:-}" ] || fail ".env에 AWS_SECRET_ACCESS_KEY를 입력해 주세요."
export AWS_REGION="${AWS_REGION:-ap-northeast-2}"

command -v aws >/dev/null || fail "AWS CLI가 필요합니다. https://aws.amazon.com/cli/"
command -v pulumi >/dev/null || fail "Pulumi CLI가 필요합니다. curl -fsSL https://get.pulumi.com | sh"

echo "AWS 자격 증명 확인"
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)" ||
  fail "AWS 키가 올바르지 않습니다."

if [ -z "${PULUMI_CONFIG_PASSPHRASE:-}" ]; then
  PULUMI_CONFIG_PASSPHRASE="$(openssl rand -base64 32)"
  if grep -q '^PULUMI_CONFIG_PASSPHRASE=' "$ENV_FILE"; then
    tmp="$(mktemp)"
    grep -v '^PULUMI_CONFIG_PASSPHRASE=' "$ENV_FILE" >"$tmp"
    mv "$tmp" "$ENV_FILE"
  fi
  echo "PULUMI_CONFIG_PASSPHRASE=$PULUMI_CONFIG_PASSPHRASE" >>"$ENV_FILE"
  echo "PULUMI_CONFIG_PASSPHRASE를 만들어 .env에 저장했습니다. 따로 안전하게 보관해 주세요."
fi
export PULUMI_CONFIG_PASSPHRASE

if [ -z "${PULUMI_BACKEND_URL:-}" ]; then
  PULUMI_BACKEND_URL="s3://thanksletter-pulumi-state-$ACCOUNT_ID?region=$AWS_REGION"
fi
BUCKET="$(printf '%s' "$PULUMI_BACKEND_URL" | sed -nE 's#^s3://([^?/]+).*#\1#p')"
if [ -n "$BUCKET" ] && ! aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  fail "상태 저장 버킷 $BUCKET 이 없습니다. 버킷을 준비하거나 .env의 PULUMI_BACKEND_URL을 지정해 주세요."
fi
export PULUMI_BACKEND_URL

echo "Pulumi 로그인: $PULUMI_BACKEND_URL"
pulumi login "$PULUMI_BACKEND_URL" >/dev/null

init_stack() {
  local dir="$1" stack="$2"
  if pulumi -C "$ROOT/$dir" stack select "$stack" >/dev/null 2>&1; then
    echo "스택 있음: $dir/$stack"
  else
    pulumi -C "$ROOT/$dir" stack init "$stack" --secrets-provider passphrase >/dev/null
    echo "스택 생성: $dir/$stack"
  fi
}

init_stack projects/shared main
init_stack projects/app dev
init_stack projects/app prod

echo "준비 완료. npm run preview:shared 로 생성될 리소스를 확인할 수 있습니다."

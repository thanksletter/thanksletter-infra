#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/.env"

[ -f "$ENV_FILE" ] || { echo "오류: .env가 없습니다. 루트에 .env를 만들고 AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY를 입력해 주세요." >&2; exit 1; }

set -a
. "$ENV_FILE"
set +a
export AWS_REGION="${AWS_REGION:-ap-northeast-2}"

if [ -z "${PULUMI_BACKEND_URL:-}" ]; then
  ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
  export PULUMI_BACKEND_URL="s3://thanksletter-pulumi-state-$ACCOUNT_ID?region=$AWS_REGION"
fi

exec pulumi "$@"

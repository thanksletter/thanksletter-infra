#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/.env"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  . "$ENV_FILE"
  set +a
fi

[[ -n "${AWS_ACCESS_KEY_ID:-}" ]] || { echo "오류: AWS 자격 증명이 없습니다. 루트에 .env 파일을 생성하고 AWS_ACCESS_KEY_ID와 AWS_SECRET_ACCESS_KEY 값을 지정해 주세요." >&2; exit 1; }
export AWS_REGION="${AWS_REGION:-ap-northeast-2}"

export PULUMI_BACKEND_URL="${PULUMI_BACKEND_URL:-s3://thanksletter-pulumi-state?region=$AWS_REGION}"

exec pulumi "$@"

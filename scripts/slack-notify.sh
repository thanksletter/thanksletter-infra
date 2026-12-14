#!/usr/bin/env bash
set -euo pipefail

RESULT="${1:?결과를 지정해 주세요.}"
JOB="${2:?작업 이름을 지정해 주세요.}"

if [[ -z "${SLACK_WEBHOOK:-}" ]]; then
  echo "슬랙 웹훅 주소가 존재하지 않습니다."
  exit 0
fi

case "$RESULT" in
  success) STATUS="✅ [TL Infra] $JOB 완료" ;;
  failure) STATUS="❌ [TL Infra] $JOB 실패" ;;
  cancelled) STATUS="⚠️ [TL Infra] $JOB 취소" ;;
  *) STATUS="⚠️ [TL Infra] $JOB 확인 필요" ;;
esac

RUN_URL="${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}"
TITLE="${CHANGE_TITLE:-$GITHUB_SHA}"
TITLE="${TITLE%%$'\n'*}"
URL="${CHANGE_URL:-${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/commit/${GITHUB_SHA}}"

PAYLOAD="$(jq -n \
  --arg status "$STATUS" \
  --arg title "$TITLE" \
  --arg url "$URL" \
  --arg run "$RUN_URL" \
  '($title | gsub("&"; "&amp;") | gsub("<"; "&lt;") | gsub(">"; "&gt;")) as $safeTitle
  | {text: "*\($status)*\n<\($url)|\($safeTitle)>\n> <\($run)|로그 보기>"}')"

curl --fail --silent --show-error \
  --max-time 10 \
  --request POST \
  --header 'Content-Type: application/json' \
  --data "$PAYLOAD" \
  "$SLACK_WEBHOOK" >/dev/null
echo "슬랙 전송 완료: $STATUS"

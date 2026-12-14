#!/bin/bash
set -euo pipefail

readonly PROFILE="${THANKSLETTER_AWS_PROFILE:-thanksletter}"
readonly REGION=ap-northeast-2
readonly HOST_ALIAS=thanksletter-bastion
readonly BASTION_NAME=thanksletter-bastion-db
readonly DATABASE_ID=thanksletter-main
readonly OS_USER=ec2-user
readonly SSH_DIR="$HOME/.ssh"
readonly KEY_PATH="$SSH_DIR/$HOST_ALIAS"
readonly SSH_CONFIG="$SSH_DIR/config"
readonly BLOCK_START="# $HOST_ALIAS:start"
readonly BLOCK_END="# $HOST_ALIAS:end"
readonly DEFAULT_LOCAL_PORT=13306

fail() {
  echo "오류: $1" >&2
  exit 1
}

usage() {
  echo "사용법: bash scripts/db-access.sh [setup | tunnel [로컬 포트]]"
}

require_command() {
  command -v "$1" >/dev/null || fail "$1 명령이 없습니다. $2"
}

aws_cli() {
  aws --profile "$PROFILE" --region "$REGION" "$@"
}

ensure_profile() {
  if ! aws configure get sso_session --profile "$PROFILE" >/dev/null 2>&1 \
    && ! aws configure get sso_start_url --profile "$PROFILE" >/dev/null 2>&1; then
    echo "AWS SSO 프로필($PROFILE)을 설정합니다. 안내받은 시작 URL과 리전 $REGION 을 입력해 주세요."
    aws configure sso --profile "$PROFILE"
  fi
}

ensure_login() {
  if ! aws_cli sts get-caller-identity >/dev/null 2>&1; then
    aws sso login --profile "$PROFILE"
  fi
}

ensure_key() {
  install -d -m 0700 "$SSH_DIR"
  if [[ ! -f "$KEY_PATH" ]]; then
    ssh-keygen -q -t ed25519 -N "" -C "$HOST_ALIAS" -f "$KEY_PATH"
  fi
}

bastion_id() {
  local id
  id=$(aws_cli ec2 describe-instances \
    --filters "Name=tag:Name,Values=$BASTION_NAME" "Name=instance-state-name,Values=running" \
    --query "Reservations[0].Instances[0].InstanceId" --output text)
  [[ "$id" == i-* ]] || fail "실행 중인 $BASTION_NAME 인스턴스가 없습니다."
  echo "$id"
}

database_endpoint() {
  aws_cli rds describe-db-instances --db-instance-identifier "$DATABASE_ID" \
    --query "DBInstances[0].Endpoint.[Address,Port]" --output text
}

proxy_command() {
  local tool_path
  tool_path="$(dirname "$(command -v aws)"):$(dirname "$(command -v session-manager-plugin)"):/usr/bin:/bin"
  printf "sh -c 'PATH=%s; aws ec2-instance-connect send-ssh-public-key --profile %s --region %s --instance-id %%h --instance-os-user %%r --ssh-public-key file://%s.pub >/dev/null && exec aws ssm start-session --profile %s --region %s --target %%h --document-name AWS-StartSSHSession --parameters portNumber=%%p'" \
    "$tool_path" "$PROFILE" "$REGION" "$KEY_PATH" "$PROFILE" "$REGION"
}

write_ssh_config() {
  local instance_id="$1"
  local current=""
  touch "$SSH_CONFIG"
  chmod 0600 "$SSH_CONFIG"
  current=$(awk -v start="$BLOCK_START" -v end="$BLOCK_END" '
    $0 == start { skip = 1; next }
    $0 == end { skip = 0; next }
    !skip { print }
  ' "$SSH_CONFIG")
  {
    [[ -n "$current" ]] && printf '%s\n\n' "$current"
    echo "$BLOCK_START"
    echo "Host $HOST_ALIAS"
    echo "  HostName $instance_id"
    echo "  User $OS_USER"
    echo "  IdentityFile $KEY_PATH"
    echo "  IdentitiesOnly yes"
    echo "  ServerAliveInterval 30"
    echo "  ProxyCommand $(proxy_command)"
    echo "$BLOCK_END"
  } >"$SSH_CONFIG.tmp"
  mv "$SSH_CONFIG.tmp" "$SSH_CONFIG"
}

prepare() {
  require_command aws "AWS CLI v2를 설치해 주세요."
  require_command session-manager-plugin "AWS Session Manager 플러그인을 설치해 주세요."
  require_command ssh-keygen "OpenSSH를 설치해 주세요."
  ensure_profile
  ensure_login
  ensure_key
  write_ssh_config "$(bastion_id)"
}

setup() {
  prepare
  local address port
  read -r address port <<<"$(database_endpoint)"
  echo "SSH 설정을 $SSH_CONFIG 에 추가했습니다."
  echo
  echo "IntelliJ 데이터 소스 설정"
  echo "  General  Host: $address"
  echo "           Port: $port"
  echo "           User, Password: 개인 MySQL 계정"
  echo "  SSH/SSL  Use SSH tunnel 선택 후 SSH 설정을 OpenSSH config and authentication agent 로 지정하고 Host 에 $HOST_ALIAS 입력"
  echo
  echo "로그인이 만료되면 aws sso login --profile $PROFILE 을 실행해 주세요."
}

tunnel() {
  local local_port="${1:-$DEFAULT_LOCAL_PORT}"
  [[ "$local_port" =~ ^[0-9]+$ ]] || fail "로컬 포트는 숫자로 지정해 주세요."
  prepare
  local address port
  read -r address port <<<"$(database_endpoint)"
  echo "127.0.0.1:$local_port 로 접속할 수 있습니다. 종료하려면 Ctrl+C 를 누르세요."
  exec ssh -N -o ExitOnForwardFailure=yes -L "127.0.0.1:$local_port:$address:$port" "$HOST_ALIAS"
}

case "${1:-setup}" in
  setup) setup ;;
  tunnel) tunnel "${2:-}" ;;
  *) usage; exit 1 ;;
esac

#!/bin/bash
set -euo pipefail

readonly PROFILE="${THANKSLETTER_AWS_PROFILE:-thanksletter}"
readonly REGION=ap-northeast-2
readonly HOST_ALIAS=thanksletter-bastion
readonly BASTION_NAME=thanksletter-bastion-db
readonly DATABASE_ID=thanksletter-main
readonly MEMORY_NAME=thanksletter-redis-main
readonly MEMORY_ENVS=(dev prod)
readonly OS_USER=ec2-user
readonly SSH_DIR="$HOME/.ssh"
readonly KEY_PATH="$SSH_DIR/$HOST_ALIAS"
readonly SSH_CONFIG="$SSH_DIR/config"
readonly BLOCK_START="# $HOST_ALIAS:start"
readonly BLOCK_END="# $HOST_ALIAS:end"
readonly DEFAULT_LOCAL_PORT=13306
readonly DEFAULT_REDIS_LOCAL_PORT=16379

fail() {
  echo "오류: $1" >&2
  exit 1
}

usage() {
  echo "사용법: bash scripts/db-access.sh [setup | login | tunnel [로컬 포트] | db-token | redis-tunnel <dev|prod> [로컬 포트] | redis-password <dev|prod>]"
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

login() {
  require_command aws "AWS CLI v2를 설치해 주세요."
  ensure_profile
  echo "아래 링크를 브라우저에서 열고 코드를 확인해 승인해 주세요. 다른 기기의 브라우저에서 열어도 됩니다."
  aws sso login --profile "$PROFILE" --use-device-code --no-browser
  aws_cli sts get-caller-identity >/dev/null || fail "로그인을 확인하지 못했습니다."
  echo "다시 로그인했습니다. IntelliJ 접속과 터널을 그대로 사용할 수 있습니다."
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

require_memory_env() {
  local env="$1"
  [[ " ${MEMORY_ENVS[*]} " == *" $env "* ]] || fail "Redis 환경은 ${MEMORY_ENVS[*]} 중 하나여야 합니다."
}

memory_endpoint() {
  local value host port
  value=$(aws_cli ssm get-parameter --name "/$MEMORY_NAME/$1/connection" --with-decryption \
    --query Parameter.Value --output text)
  host=$(sed -E 's/.*"host":"([^"]+)".*/\1/' <<<"$value")
  port=$(sed -E 's/.*"port":([0-9]+).*/\1/' <<<"$value")
  echo "$host $port"
}

memory_password() {
  aws_cli secretsmanager get-secret-value --secret-id "$MEMORY_NAME-$1-password" \
    --query SecretString --output text
}

database_user() {
  aws_cli sts get-caller-identity --query Arn --output text | sed 's#.*/##'
}

database_token() {
  local address port
  read -r address port <<<"$(database_endpoint)"
  aws_cli rds generate-db-auth-token --hostname "$address" --port "$port" --username "$(database_user)"
}

proxy_command() {
  local tool_path
  tool_path="$(dirname "$(command -v aws)"):$(dirname "$(command -v session-manager-plugin)"):/usr/bin:/bin"
  printf "sh -c 'PATH=%s; aws sts get-caller-identity --profile %s >/dev/null 2>&1 || { echo AWS 로그인이 만료되었습니다. bash scripts/db-access.sh login 을 실행해 주세요. >&2; exit 1; }; id=\$(aws ec2 describe-instances --profile %s --region %s --filters Name=tag:Name,Values=%s Name=instance-state-name,Values=running --query Reservations[0].Instances[0].InstanceId --output text) && aws ec2-instance-connect send-ssh-public-key --profile %s --region %s --instance-id \$id --instance-os-user %%r --ssh-public-key file://%s.pub >/dev/null && exec aws ssm start-session --profile %s --region %s --target \$id --document-name AWS-StartSSHSession --parameters portNumber=%%p'" \
    "$tool_path" "$PROFILE" "$PROFILE" "$REGION" "$BASTION_NAME" "$PROFILE" "$REGION" "$KEY_PATH" "$PROFILE" "$REGION"
}

write_ssh_config() {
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
    echo "  HostName $BASTION_NAME"
    echo "  User $OS_USER"
    echo "  IdentityFile $KEY_PATH"
    echo "  IdentitiesOnly yes"
    echo "  StrictHostKeyChecking no"
    echo "  UserKnownHostsFile /dev/null"
    echo "  LogLevel ERROR"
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
  bastion_id >/dev/null
  write_ssh_config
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
  echo "           Authentication: AWS IAM, Profile: $PROFILE"
  echo "           User: $(database_user)"
  echo "  SSH/SSL  Use SSH tunnel 선택 후 SSH 설정을 OpenSSH config and authentication agent 로 지정하고 Host 에 $HOST_ALIAS 입력"
  echo
  local env
  for env in "${MEMORY_ENVS[@]}"; do
    read -r address port <<<"$(memory_endpoint "$env")"
    echo "IntelliJ Redis $env 데이터 소스 설정"
    echo "  General  Host: $address"
    echo "           Port: $port"
    echo "           Password: bash scripts/db-access.sh redis-password $env 실행 후 붙여넣기"
    echo "  SSH/SSL  MySQL 과 같은 SSH 터널 사용"
    echo
  done
  echo "로그인이 만료되면 bash scripts/db-access.sh login 을 실행해 주세요. 링크와 코드가 나오며 다른 기기의 브라우저에서도 승인할 수 있습니다."
}

open_tunnel() {
  local local_port="$1" address="$2" port="$3"
  echo "127.0.0.1:$local_port 로 접속할 수 있습니다. 종료하려면 Ctrl+C 를 누르세요."
  exec ssh -N -o ExitOnForwardFailure=yes -L "127.0.0.1:$local_port:$address:$port" "$HOST_ALIAS"
}

require_port() {
  [[ "$1" =~ ^[0-9]+$ ]] || fail "로컬 포트는 숫자로 지정해 주세요."
}

tunnel() {
  local local_port="${1:-$DEFAULT_LOCAL_PORT}"
  require_port "$local_port"
  prepare
  local address port
  read -r address port <<<"$(database_endpoint)"
  open_tunnel "$local_port" "$address" "$port"
}

redis_tunnel() {
  local env="$1" local_port="${2:-$DEFAULT_REDIS_LOCAL_PORT}"
  require_memory_env "$env"
  require_port "$local_port"
  prepare
  local address port
  read -r address port <<<"$(memory_endpoint "$env")"
  open_tunnel "$local_port" "$address" "$port"
}

db_token() {
  ensure_profile
  ensure_login
  if command -v pbcopy >/dev/null; then
    database_token | tr -d '\n' | pbcopy
    echo "MySQL 접속 토큰을 클립보드에 복사했습니다. 15분 동안 사용할 수 있습니다."
  else
    database_token
  fi
}

redis_password() {
  local env="$1"
  require_memory_env "$env"
  ensure_profile
  ensure_login
  if command -v pbcopy >/dev/null; then
    memory_password "$env" | tr -d '\n' | pbcopy
    echo "Redis $env 비밀번호를 클립보드에 복사했습니다."
  else
    memory_password "$env"
  fi
}

case "${1:-setup}" in
  setup) setup ;;
  login) login ;;
  tunnel) tunnel "${2:-}" ;;
  db-token) db_token ;;
  redis-tunnel) redis_tunnel "${2:-}" "${3:-}" ;;
  redis-password) redis_password "${2:-}" ;;
  *) usage; exit 1 ;;
esac

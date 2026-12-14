#!/bin/bash
set -euo pipefail
umask 077

readonly APP_DIR=/opt/thanksletter-redis
readonly ENVS_DIR="$APP_DIR/envs"
readonly PROJECT_PREFIX=thanksletter-redis-
readonly DATA_DIR=/var/lib/thanksletter-redis
readonly REDIS_UID=999
readonly PASSWORD_LENGTH=40
readonly COMPOSE_VERSION=v5.8.1
readonly COMPOSE_SHA256=e169103deb35aa6633a78eca0a2a0658275d573dd689a33c839c71badfa00cce
readonly COMPOSE_PATH=/usr/local/lib/docker/cli-plugins/docker-compose
readonly COMPOSE_URL="https://github.com/docker/compose/releases/download/$COMPOSE_VERSION/docker-compose-linux-aarch64"

set -a
. /opt/thanksletter-redis/settings.env
set +a

configure_swap() {
  local swap_bytes=$((SWAP_MB * 1024 * 1024))
  if [[ -f /swapfile && ( "$SWAP_MB" == "0" || "$(stat -c %s /swapfile)" != "$swap_bytes" ) ]]; then
    if grep -qx /swapfile < <(swapon --show=NAME --noheadings); then
      swapoff /swapfile
    fi
    rm -f /swapfile
  fi
  if [[ "$SWAP_MB" == "0" ]]; then
    return
  fi
  if [[ ! -f /swapfile ]]; then
    dd if=/dev/zero of=/swapfile bs=1M count="$SWAP_MB" status=none
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  if ! grep -qx /swapfile < <(swapon --show=NAME --noheadings); then
    swapon /swapfile
  fi
}

configure_kernel() {
  cat >/etc/sysctl.d/90-thanksletter-redis.conf <<'SYSCTL'
vm.overcommit_memory = 1
vm.swappiness = 1
net.core.somaxconn = 1024
SYSCTL
  sysctl --system >/dev/null
  echo never >/sys/kernel/mm/transparent_hugepage/enabled
  echo never >/sys/kernel/mm/transparent_hugepage/defrag
}

install_docker() {
  if ! command -v docker >/dev/null; then
    dnf install -y docker
  fi
  systemctl enable --now docker
  if [[ -x "$COMPOSE_PATH" ]] && echo "$COMPOSE_SHA256  $COMPOSE_PATH" | sha256sum -c --status; then
    return
  fi
  local download
  download=$(mktemp)
  curl -fsSL --proto '=https' --tlsv1.2 -o "$download" "$COMPOSE_URL"
  echo "$COMPOSE_SHA256  $download" | sha256sum -c --status
  install -D -m 0755 "$download" "$COMPOSE_PATH"
  rm -f "$download"
}

ensure_password() {
  local versions
  versions=$(aws secretsmanager list-secret-version-ids --secret-id "$SECRET_ARN" --query "length(Versions)" --output text)
  if [[ "$versions" != "0" ]]; then
    return
  fi
  local secret_file
  secret_file=$(mktemp -p /run)
  aws secretsmanager get-random-password --password-length "$PASSWORD_LENGTH" --exclude-punctuation \
    --require-each-included-type --query RandomPassword --output text | tr -d '\n' >"$secret_file"
  aws secretsmanager put-secret-value --secret-id "$SECRET_ARN" --secret-string "file://$secret_file" >/dev/null
  rm -f "$secret_file"
}

write_acl() {
  local env_dir="$1"
  local password_hash
  password_hash=$(aws secretsmanager get-secret-value --secret-id "$SECRET_ARN" --query SecretString --output text \
    | tr -d '\n' | sha256sum | cut -d ' ' -f 1)
  printf 'user default on #%s ~* &* +@all\n' "$password_hash" >"$env_dir/users.acl"
}

start_redis() {
  local env_dir="$1"
  install -d -m 0700 -o "$REDIS_UID" "$DATA_DIR/$REDIS_ENV"
  chown "$REDIS_UID" "$env_dir/users.acl" "$env_dir/redis.conf"
  chmod 0400 "$env_dir/users.acl" "$env_dir/redis.conf"
  docker compose --env-file "$env_dir/redis.env" -f "$APP_DIR/compose.yaml" up -d --force-recreate --remove-orphans
}

start_environment() {
  local env_dir="$1"
  (
    set -a
    . "$env_dir/redis.env"
    set +a
    ensure_password
    write_acl "$env_dir"
    start_redis "$env_dir"
  )
}

stop_removed_environments() {
  local project
  while read -r project; do
    if [[ ! -d "$ENVS_DIR/${project#"$PROJECT_PREFIX"}" ]]; then
      docker compose -p "$project" down
    fi
  done < <(docker ps -a --format '{{.Label "com.docker.compose.project"}}' | grep "^$PROJECT_PREFIX" | sort -u || true)
}

configure_swap
configure_kernel
install_docker
for env_dir in "$ENVS_DIR"/*/; do
  start_environment "${env_dir%/}"
done
stop_removed_environments

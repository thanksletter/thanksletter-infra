#!/bin/bash
set -euo pipefail
umask 077

readonly APP_DIR=/opt/thanksletter-redis
readonly ENVS_DIR="$APP_DIR/envs"
readonly PROJECT_PREFIX=thanksletter-redis-

set -a
. "$APP_DIR/settings.env"
set +a
. "$APP_DIR/acl.sh"

sync_environment() {
  local env_dir="$1"
  (
    set -a
    . "$env_dir/redis.env"
    set +a
    local previous content
    content=$(acl_content) || return 1
    previous=$(cat "$env_dir/config/users.acl") || return 1
    if [[ "$content" == "$previous" ]]; then
      return 0
    fi
    printf '%s\n' "$content" >"$env_dir/config/users.acl" || return 1
    if ! reload_acl; then
      printf '%s\n' "$previous" >"$env_dir/config/users.acl"
      return 1
    fi
  )
}

status=0
for env_dir in "$ENVS_DIR"/*/; do
  sync_environment "${env_dir%/}" || status=1
done
exit "$status"

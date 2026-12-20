readonly PASSWORD_STAGES=(AWSCURRENT AWSPREVIOUS)

secrets() {
  aws secretsmanager --endpoint-url "$SECRETS_ENDPOINT_URL" "$@"
}

secret_value() {
  secrets get-secret-value --secret-id "$SECRET_ARN" --version-stage "$1" --query SecretString --output text \
    2>/dev/null | tr -d '\n'
}

acl_content() {
  local current hashes stage value
  current=$(secret_value AWSCURRENT || true)
  if [[ -z "$current" ]]; then
    return 1
  fi
  hashes=""
  for stage in "${PASSWORD_STAGES[@]}"; do
    value=$(secret_value "$stage" || true)
    if [[ -n "$value" ]]; then
      hashes+=" #$(printf '%s' "$value" | sha256sum | cut -d ' ' -f 1)"
    fi
  done
  printf 'user default on%s ~* &* +@all\n' "$hashes"
}

write_acl() {
  local env_dir="$1"
  local content
  content=$(acl_content)
  printf '%s\n' "$content" >"$env_dir/config/users.acl"
}

reload_acl() {
  local stage password
  for stage in "${PASSWORD_STAGES[@]}"; do
    password=$(secret_value "$stage" || true)
    if [[ -n "$password" ]] && REDISCLI_AUTH="$password" docker exec -e REDISCLI_AUTH \
      "$PROJECT_PREFIX$REDIS_ENV-redis-1" redis-cli -p "$REDIS_PORT" --no-auth-warning ACL LOAD 2>/dev/null \
      | grep -qx OK; then
      return 0
    fi
  done
  return 1
}

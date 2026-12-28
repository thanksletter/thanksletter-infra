readonly COMPOSE_PATH=/usr/local/lib/docker/cli-plugins/docker-compose

install_docker() {
  if ! command -v docker >/dev/null || ! command -v jq >/dev/null; then
    dnf install -y docker jq
  fi
  systemctl enable --now docker
  if [[ -x "$COMPOSE_PATH" ]] && echo "$COMPOSE_SHA256  $COMPOSE_PATH" | sha256sum -c --status; then
    return
  fi
  local download
  download=$(mktemp)
  curl -fsSL --retry 5 --proto '=https' --tlsv1.2 -o "$download" \
    "https://github.com/docker/compose/releases/download/$COMPOSE_VERSION/docker-compose-linux-aarch64"
  echo "$COMPOSE_SHA256  $download" | sha256sum -c --status
  install -D -m 0755 "$download" "$COMPOSE_PATH"
  rm -f "$download"
}

secret_value() {
  aws secretsmanager get-secret-value --region "$AWS_REGION" --secret-id "$1" --query SecretString --output text
}

private_ip() {
  local token
  token=$(curl -fsS -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token)
  curl -fsS -H "X-aws-ec2-metadata-token: $token" http://169.254.169.254/latest/meta-data/local-ipv4
}

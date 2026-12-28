#!/bin/bash
set -euo pipefail
umask 077

export APP_DIR=/opt/thanksletter-logging
readonly DATA_DIR=/var/lib/thanksletter-kafka
readonly KAFKA_UID=1000

set -a
. "$APP_DIR/settings.env"
. "$APP_DIR/artifact-versions.sh"
set +a
. "$APP_DIR/common.sh"

cat >/etc/sysctl.d/90-thanksletter-kafka.conf <<'SYSCTL'
vm.swappiness = 1
vm.max_map_count = 262144
net.core.somaxconn = 1024
SYSCTL
sysctl --system >/dev/null

install_docker
install -d -m 0700 -o "$KAFKA_UID" "$DATA_DIR"

cat >"$APP_DIR/kafka.env" <<ENV
KAFKA_IMAGE=$KAFKA_IMAGE
KAFKA_PORT=$KAFKA_PORT
KAFKA_ADVERTISED_HOST=$(private_ip)
KAFKA_CLUSTER_ID=$KAFKA_CLUSTER_ID
KAFKA_HEAP_MB=$KAFKA_HEAP_MB
KAFKA_MEMORY_MB=$KAFKA_MEMORY_MB
ENV

docker compose --env-file "$APP_DIR/kafka.env" -f "$APP_DIR/compose.yaml" up -d --wait --wait-timeout 300

PRODUCER_PASSWORDS='{}'
while IFS='=' read -r environment secret_arn; do
  password=$(secret_value "$secret_arn")
  PRODUCER_PASSWORDS=$(PASSWORD="$password" jq -c --arg name "$environment" '.[$name] = env.PASSWORD' <<<"$PRODUCER_PASSWORDS")
done < <(tr ' ' '\n' <<<"$PRODUCER_SECRET_ARNS")
CONSUMER_PASSWORD=$(secret_value "$CONSUMER_SECRET_ARN")
export PRODUCER_PASSWORDS CONSUMER_PASSWORD
bash "$APP_DIR/configure-topics.sh"

#!/bin/bash
set -euo pipefail
umask 077

export APP_DIR=/opt/thanksletter-logging
readonly DATA_DIR=/var/lib/thanksletter-elk
readonly ELASTIC_UID=1000

set -a
. "$APP_DIR/settings.env"
. "$APP_DIR/artifact-versions.sh"
set +a
. "$APP_DIR/common.sh"

cat >/etc/sysctl.d/90-thanksletter-elk.conf <<'SYSCTL'
vm.swappiness = 1
vm.max_map_count = 1048576
SYSCTL
sysctl --system >/dev/null

install_docker
install -d -m 0750 -o "$ELASTIC_UID" -g 0 "$DATA_DIR/elasticsearch" "$DATA_DIR/logstash"
chmod 0755 "$APP_DIR/pipeline"
chmod 0644 "$APP_DIR/logstash.yml" "$APP_DIR"/pipeline/*.conf

passwords=$(secret_value "$ELK_SECRET_ARN")
password() {
  jq -er --arg name "$1" '.[$name]' <<<"$passwords"
}
ELASTIC_PASSWORD=$(password elastic)
KIBANA_SYSTEM_PASSWORD=$(password kibanaSystem)
LOGSTASH_WRITER_PASSWORD=$(password logstashWriter)
KIBANA_USER_PASSWORD=$(password kibanaUser)
KIBANA_ENCRYPTION_KEY=$(password kibanaEncryptionKey)
KAFKA_CONSUMER_PASSWORD=$(secret_value "$CONSUMER_SECRET_ARN")
export ELASTIC_PASSWORD KIBANA_SYSTEM_PASSWORD LOGSTASH_WRITER_PASSWORD KIBANA_USER_PASSWORD KIBANA_ENCRYPTION_KEY
export KAFKA_CONSUMER_PASSWORD

compose() {
  docker compose -f "$APP_DIR/compose.yaml" "$@"
}

compose up -d --wait --wait-timeout 300 elasticsearch
bash "$APP_DIR/configure-elasticsearch.sh"
compose up -d

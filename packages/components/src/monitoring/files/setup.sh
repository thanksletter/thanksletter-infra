#!/bin/bash
set -euo pipefail
umask 077

readonly APP_DIR=/opt/thanksletter-monitoring
readonly DATA_DIR=/var/lib/thanksletter-monitoring
readonly PROMETHEUS_UID=65534
readonly GRAFANA_UID=472

set -a
. "$APP_DIR/settings.env"
. "$APP_DIR/artifact-versions.sh"
set +a
. "$APP_DIR/common.sh"

install_docker
install -d -m 0755 "$DATA_DIR"
install -d -m 0750 -o "$PROMETHEUS_UID" -g "$PROMETHEUS_UID" "$DATA_DIR/prometheus"
install -d -m 0750 -o "$GRAFANA_UID" -g 0 "$DATA_DIR/grafana"

GRAFANA_PASSWORD=$(secret_value "$GRAFANA_SECRET_ARN")
KAFKA_CONSUMER_PASSWORD=$(secret_value "$CONSUMER_SECRET_ARN")
export GRAFANA_PASSWORD KAFKA_CONSUMER_PASSWORD

docker compose -f "$APP_DIR/compose.yaml" up -d --wait --wait-timeout 300

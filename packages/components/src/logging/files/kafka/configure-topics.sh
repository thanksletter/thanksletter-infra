#!/bin/bash
set -euo pipefail

readonly BIN=/opt/kafka/bin
readonly SERVER=127.0.0.1:29092

kafka_exec() {
  docker compose --env-file "$APP_DIR/kafka.env" -f "$APP_DIR/compose.yaml" exec -T kafka "$@"
}

create_user() {
  printf 'SCRAM-SHA-512=[iterations=8192,password=%s]\n' "$2" \
    | kafka_exec bash -c "read -r credential; $BIN/kafka-configs.sh --bootstrap-server $SERVER --alter --add-config \"\$credential\" --entity-type users --entity-name $1" \
    >/dev/null
}

allow() {
  kafka_exec "$BIN/kafka-acls.sh" --bootstrap-server "$SERVER" --add --allow-principal "User:$1" "${@:2}" >/dev/null
}

create_user consumer "$CONSUMER_PASSWORD"

for environment in $LOG_ENVIRONMENTS; do
  topic="$TOPIC_PREFIX$environment"
  producer="producer-$environment"
  password=$(jq -er --arg name "$environment" '.[$name]' <<<"$PRODUCER_PASSWORDS")
  create_user "$producer" "$password"
  kafka_exec "$BIN/kafka-topics.sh" --bootstrap-server "$SERVER" --create --if-not-exists \
    --topic "$topic" --partitions "$TOPIC_PARTITIONS" --replication-factor 1
  kafka_exec "$BIN/kafka-configs.sh" --bootstrap-server "$SERVER" --alter --entity-type topics --entity-name "$topic" \
    --add-config "cleanup.policy=delete,retention.ms=$TOPIC_RETENTION_MS,retention.bytes=$TOPIC_RETENTION_BYTES,segment.ms=3600000,segment.bytes=67108864,compression.type=producer,max.message.bytes=1048576,message.timestamp.type=CreateTime" \
    >/dev/null
  allow "$producer" --operation Write --operation Describe --topic "$topic"
  allow "$producer" --operation IdempotentWrite --cluster
  allow consumer --operation Read --operation Describe --topic "$topic"
done
allow consumer --operation Read --operation Describe --group "$CONSUMER_GROUP"

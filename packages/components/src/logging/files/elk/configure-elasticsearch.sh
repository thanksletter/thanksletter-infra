#!/bin/bash
set -euo pipefail

readonly URL=http://127.0.0.1:9200

request() {
  curl -fsS --retry 10 --retry-delay 3 --retry-all-errors -K <(printf 'user = "elastic:%s"\n' "$ELASTIC_PASSWORD") -H 'Content-Type: application/json' \
    -X "$1" "$URL$2" --data-binary @- >/dev/null
}

request POST /_security/user/kibana_system/_password <<<"{\"password\":\"$KIBANA_SYSTEM_PASSWORD\"}"
request PUT /_security/role/logstash_writer <<'JSON'
{"cluster":["monitor"],"indices":[{"names":["logs-thanksletter-*"],"privileges":["create_doc","auto_configure","view_index_metadata"]}]}
JSON
request PUT /_security/user/logstash_writer <<<"{\"password\":\"$LOGSTASH_WRITER_PASSWORD\",\"roles\":[\"logstash_writer\"]}"
request PUT /_security/role/log_viewer <<'JSON'
{"indices":[{"names":["logs-thanksletter-*"],"privileges":["read","view_index_metadata"]}],"applications":[{"application":"kibana-.kibana","privileges":["all"],"resources":["*"]}]}
JSON
request PUT /_security/user/thanksletter <<<"{\"password\":\"$KIBANA_USER_PASSWORD\",\"roles\":[\"log_viewer\"]}"
request PUT /_ilm/policy/thanksletter-logs <"$APP_DIR/index-lifecycle.json"
request PUT /_index_template/thanksletter-logs <"$APP_DIR/index-template.json"

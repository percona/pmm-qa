#!/usr/bin/env bash
# podman-stop-check.sh
#
# PMM-T2990: stops PMM Server through its systemd user unit while pmm-managed
# is frozen, and fails unless the stop was clean: Podman did not kill the
# container, supervisord stopped PostgreSQL, and neither PostgreSQL nor
# ClickHouse needed recovery on the next start.
#
# Usage:
#   podman-stop-check.sh [unit]        (default: pmm-server)
#
# Reads ADMIN_PASSWORD for the readyz check after the restart.
set -euo pipefail

unit=${1:-pmm-server}
max_stop=60

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

log_lines() {
  podman exec "$unit" sh -c "wc -l < /srv/logs/$1"
}

new_lines() {
  podman exec "$unit" tail -n "+$(($2 + 1))" "/srv/logs/$1"
}

supervisord_from=$(log_lines supervisord.log)
postgresql_from=$(log_lines postgresql.log)
clickhouse_from=$(log_lines clickhouse-server.log)

# Frozen, pmm-managed holds supervisord for its full stop wait, as a busy server does.
# shellcheck disable=SC2016
podman exec "$unit" sh -c 'kill -STOP "$(supervisorctl pid pmm-managed)"'

since=$(date '+%Y-%m-%d %H:%M:%S')
start=$(date +%s)
systemctl --user stop "$unit"
took=$(($(date +%s) - start))
echo "systemctl --user stop $unit took ${took}s"

killed=$(journalctl --user -u "$unit" --since "$since" --no-pager | grep -i 'resorting to SIGKILL' || true)

systemctl --user start "$unit"
timeout 300 bash -c 'until [[ "$(curl -s -o /dev/null -w "%{http_code}" --user "admin:${ADMIN_PASSWORD}" \
  http://127.0.0.1/v1/server/readyz)" == 200 ]]; do sleep 5; done' || fail "PMM Server not ready 300s after the restart"

supervisord=$(new_lines supervisord.log "$supervisord_from")
postgresql=$(new_lines postgresql.log "$postgresql_from")
clickhouse=$(new_lines clickhouse-server.log "$clickhouse_from")

echo "--- supervisord.log, stop ---"
grep -E "killing 'pmm-managed'|stopped: (postgresql|clickhouse)" <<<"$supervisord" || true
echo "--- postgresql.log, start ---"
grep -E 'database system was' <<<"$postgresql" || true

[[ -z $killed ]] || fail "Podman killed the container: $killed"
((took < max_stop)) || fail "the stop took ${took}s, the unit allows ${max_stop}s"
grep -q 'stopped: postgresql (exit status 0)' <<<"$supervisord" || fail "supervisord did not stop PostgreSQL cleanly"
! grep -q 'not properly shut down' <<<"$postgresql" || fail "PostgreSQL needed recovery on the next start"
grep -q 'database system was shut down' <<<"$postgresql" || fail "PostgreSQL did not report a clean shutdown"
! grep -q 'unclean restart' <<<"$clickhouse" || fail "ClickHouse reported an unclean restart"
echo "PASS: PMM Server stopped cleanly in ${took}s"

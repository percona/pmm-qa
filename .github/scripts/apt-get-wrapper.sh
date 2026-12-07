#!/usr/bin/env bash
# prepare-gh-runner.sh installs this as /usr/local/sbin/apt-get, which comes before /usr/bin both in
# PATH and in sudo's secure_path, so the `apt-get update` that percona-release and
# `playwright install-deps` run on their own goes through it too.
#
# apt's Timeout only fires on silence: a mirror that kept trickling data hung `apt-get update` until
# the job timeout on nights 125-126. An update gets a wall-clock limit here, and each retry moves the
# next fallback mirror (listed in /etc/apt/apt-mirrors.fallback) to the top of its mirror list.
set -uo pipefail

real=/usr/bin/apt-get
args=("$@")
cmd=
while [ $# -gt 0 ]; do
  case $1 in
    -o | -c | -t | -a) shift; [ $# -gt 0 ] && shift ;;
    -*) shift ;;
    *) cmd=$1; break ;;
  esac
done
[ "$cmd" = update ] && [ "$(id -u)" = 0 ] || exec "$real" "${args[@]}"

fallbacks=/etc/apt/apt-mirrors.fallback
attempts=3

promote() {
  local list=$1 uri=$2 tmp
  tmp=$(mktemp) || return
  awk -v top="$uri" 'BEGIN { FS = OFS = "\t" } { u[NR] = $1 }
    END {
      n = 1
      for (i = 1; i <= NR; i++) if (u[i] == top) print u[i], "priority:" n++
      for (i = 1; i <= NR; i++) if (u[i] != top) print u[i], "priority:" n++
    }' "$list" >"$tmp" && cat "$tmp" >"$list"
  rm -f "$tmp"
  echo "apt-get update: $uri is now first in $list"
}

for attempt in $(seq 1 "$attempts"); do
  if [ "$attempt" -gt 1 ] && [ -f "$fallbacks" ]; then
    while read -r list uri; do
      [ -f "$list" ] && promote "$list" "$uri"
    done < <(awk -v n=$((attempt - 1)) '++seen[$1] == n' "$fallbacks")
  fi
  timeout -k 10 "${APT_UPDATE_TIMEOUT:-180}" "$real" "${args[@]}"
  rc=$?
  [ "$rc" -eq 0 ] && exit 0
  [ "$rc" -eq 124 ] && what="stalled past ${APT_UPDATE_TIMEOUT:-180} s" || what="failed (exit $rc)"
  echo "::warning::apt-get update $what, attempt $attempt/$attempts."
  rm -rf /var/lib/apt/lists/partial/*
done
exit "$rc"

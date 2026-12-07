#!/usr/bin/env bash
# Guards a GitHub-hosted runner against two faults that fail nightly jobs
# before any test runs:
#
# - Since night 117 a few fresh runners a night come up with host port 443
#   already bound, so PMM Server's `-p 443:8443` fails with "address already
#   in use". The holder is printed (so the log finally says what it is) and
#   stopped.
# - A stalled Ubuntu mirror hung `apt-get update` until the job timeout
#   (nights 125-126). With a read timeout and retries apt fails over instead.
#
# Usage: prepare-gh-runner.sh [port ...]   (default: 80 443)
# Exits non-zero only when a port stays bound, as the server start would fail.
set -uo pipefail

[ $# -gt 0 ] || set -- 80 443

sudo tee /etc/apt/apt.conf.d/99-pmm-qa-ci >/dev/null <<'EOF'
Acquire::Retries "5";
Acquire::http::Timeout "30";
Acquire::https::Timeout "30";
EOF

listeners() { sudo ss -Hltnp "sport = :$1" 2>/dev/null; }
listener_pids() { listeners "$1" | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u; }

is_runner_process() {
  case "$(ps -o args= -p "$1" 2>/dev/null)" in
    *Runner.Listener* | *Runner.Worker* | *hosted-compute-agent* | *provjobd*) return 0 ;;
  esac
  return 1
}

stop_holder() {
  local port=$1 pid=$2 unit sock
  ps -o pid=,ppid=,user=,lstart=,args= -p "$pid"
  if [ "$pid" = 1 ]; then
    # systemd holds the socket for a socket-activated service.
    for sock in $(systemctl list-sockets --all --no-legend 2>/dev/null | awk -v p=":$port" '$1 ~ p"$" {print $2}'); do
      echo "socket unit: $sock"
      sudo systemctl stop "$sock" "${sock%.socket}.service" || true
    done
    return 0
  fi
  if is_runner_process "$pid"; then
    echo "::error::Port $port belongs to a runner process (pid $pid); leaving it alone."
    return 1
  fi
  unit=$(ps -o unit= -p "$pid" 2>/dev/null | tr -d ' ')
  echo "systemd unit: ${unit:-none}"
  case "$unit" in
    *.service) sudo systemctl stop "${unit%.service}.socket" "$unit" 2>/dev/null || true ;;
  esac
  sudo kill "$pid" 2>/dev/null || true
}

free_port() {
  local port=$1 pid i
  [ -n "$(listeners "$port")" ] || return 0

  echo "::warning::Host port $port is already bound on this runner; freeing it before PMM Server starts."
  listeners "$port"
  sudo docker ps -a --filter "publish=$port" 2>/dev/null
  sudo podman ps -a --filter "publish=$port" 2>/dev/null
  for pid in $(listener_pids "$port"); do
    stop_holder "$port" "$pid" || return 1
  done

  for i in $(seq 1 15); do
    [ -n "$(listeners "$port")" ] || { echo "Host port $port is free."; return 0; }
    if [ "$i" = 5 ]; then
      for pid in $(listener_pids "$port"); do
        [ "$pid" = 1 ] || is_runner_process "$pid" || sudo kill -9 "$pid" 2>/dev/null
      done
    fi
    sleep 2
  done
  echo "::error::Host port $port is still bound after 30 s:"
  listeners "$port"
  return 1
}

rc=0
for port in "$@"; do
  free_port "$port" || rc=1
done
exit "$rc"

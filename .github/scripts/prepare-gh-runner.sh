#!/usr/bin/env bash
# Guards a GitHub-hosted runner against two faults that fail nightly jobs
# before any test runs:
#
# - Since night 117 a few fresh runners a night come up with host port 443
#   already bound, so PMM Server's `-p 443:8443` fails with "address already
#   in use". The holder is printed (so the log finally says what it is) and
#   stopped.
# - A stalled Ubuntu mirror hung `apt-get update` until the job timeout
#   (nights 125-126). apt-get-wrapper.sh bounds every update and retries it on
#   independent mirrors added to the image's failover lists below.
#
# Usage: prepare-gh-runner.sh [--apt-only | port ...]   (default ports: 80 443)
# Exits non-zero only when a port stays bound, as the server start would fail.
set -uo pipefail

if [ "${1:-}" = --apt-only ]; then
  set --
elif [ $# -eq 0 ]; then
  set -- 80 443
fi

add_fallback_mirrors() {
  local list=$1 uri n
  shift
  [ -f "$list" ] || return 0
  n=$(awk -F'priority:' 'NF > 1 && $2 + 0 > max { max = $2 + 0 } END { print max + 0 }' "$list")
  for uri in "$@"; do
    grep -q "^$uri" "$list" && continue
    n=$((n + 1))
    printf '%s\tpriority:%s\n' "$uri" "$n" | sudo tee -a "$list" >/dev/null
    echo "$list $uri" | sudo tee -a /etc/apt/apt-mirrors.fallback >/dev/null
  done
}

setup_apt() {
  local ports_list=/etc/apt/apt-mirrors-ports.txt sources
  sudo install -m 0755 "$(dirname "$0")/apt-get-wrapper.sh" /usr/local/sbin/apt-get

  # arm64 images read ports.ubuntu.com directly, with no failover list to extend.
  sources=$(sudo grep -rlE 'https?://ports\.ubuntu\.com/ubuntu-ports' /etc/apt/sources.list /etc/apt/sources.list.d 2>/dev/null)
  if [ -n "$sources" ]; then
    printf 'http://ports.ubuntu.com/ubuntu-ports/\tpriority:1\n' | sudo tee "$ports_list" >/dev/null
    # shellcheck disable=SC2086 # one path per line, none with spaces
    sudo sed -i -E "s#https?://ports\.ubuntu\.com/ubuntu-ports/?([[:space:]]|\$)#mirror+file:$ports_list\1#" $sources
  fi

  # Kept in sync with the primary; mirrors.edge.kernel.org lagged two days when checked.
  add_fallback_mirrors /etc/apt/apt-mirrors.txt http://mirrors.mit.edu/ubuntu/ https://mirrors.ocf.berkeley.edu/ubuntu/
  add_fallback_mirrors "$ports_list" http://mirrors.mit.edu/ubuntu-ports/ https://mirrors.ocf.berkeley.edu/ubuntu-ports/

  echo "apt-get as root resolves to $(sudo sh -c 'command -v apt-get')"
  sudo cat /etc/apt/apt-mirrors.txt "$ports_list" 2>/dev/null
}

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

setup_apt

rc=0
for port in "$@"; do
  free_port "$port" || rc=1
done
exit "$rc"

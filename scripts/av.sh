#!/usr/bin/env bash
# Bring up the whole dev environment in tmux session `av`, one window, ten panes:
#
#   ┌──────────┬────────┬────────┬────────┐
#   │ backend  │ 3003   │ 3005   │ 3006   │
#   ├──────────┤ Claude │ Codex  │OpenCode│
#   │ vite     ├────────┼────────┼────────┤
#   ├──────────┤ 3007   │ 3008   │ 3009   │
#   │ kanban   │ agy    │ Teams  │Factory │
#   ├──────────┤        │        │        │
#   │ newio    │        │        │        │
#   └──────────┴────────┴────────┴────────┘
#
# If `av` already runs, it is stopped (Ctrl-C to every pane, then kill-session) and rebuilt.
#
# Usage:
#   scripts/av.sh [--no-attach]
#   scripts/av.sh wait [--port N]... [--proc REGEX]...   (used by the panes themselves)
set -euo pipefail

SESSION=av
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SELF="$ROOT/scripts/av.sh"
PORTS=(3003 3005 3006 3007 3008 3009 3010 5173)
WAIT_TIMEOUT=120

usage() {
  sed -n '2,18p' "$SELF" | sed 's/^# \{0,1\}//'
}

port_up() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
port_held() { [ -n "$(ss -Hltn "sport = :$1" 2>/dev/null)" ]; }

# `av.sh wait --port 3010 --proc REGEX`: block until every port answers and every process exists.
# The panes chain their pnpm starts through this: two pnpm runs at once race on pnpm's
# self-install (ENOENT renaming lock.yaml).
wait_for() {
  local ports=() procs=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --port) ports+=("$2"); shift 2 ;;
      --proc) procs+=("$2"); shift 2 ;;
      *) echo "av wait: unknown argument $1" >&2; return 2 ;;
    esac
  done
  local what=()
  for p in "${ports[@]}"; do what+=(":$p"); done
  for r in "${procs[@]}"; do what+=("process /$r/"); done
  echo "[av] waiting for ${what[*]}…"
  local deadline=$((SECONDS + WAIT_TIMEOUT))
  while :; do
    local ok=1
    for p in "${ports[@]}"; do port_up "$p" || { ok=0; break; }; done
    if [ $ok = 1 ]; then
      for r in "${procs[@]}"; do pgrep -f -- "$r" >/dev/null || { ok=0; break; }; done
    fi
    [ $ok = 1 ] && return 0
    if [ $SECONDS -ge $deadline ]; then
      echo "[av] gave up after ${WAIT_TIMEOUT}s waiting for ${what[*]}; start this pane's command by hand" >&2
      return 1
    fi
    sleep 1
  done
}

stop_session() {
  tmux has-session -t "=$SESSION" 2>/dev/null || return 0
  echo "[av] stopping the running '$SESSION' session…"
  local pane
  for pane in $(tmux list-panes -s -t "=$SESSION" -F '#{pane_id}'); do
    tmux send-keys -t "$pane" C-c
  done
  # Hubs give their agents 5 s between SIGTERM and SIGKILL (demo/hub/spawn.ts KILL_GRACE_MS)
  local deadline=$((SECONDS + 20)) busy
  while [ $SECONDS -lt $deadline ]; do
    busy=0
    for p in "${PORTS[@]}"; do port_held "$p" && { busy=1; break; }; done
    [ $busy = 0 ] && break
    sleep 1
  done
  tmux kill-session -t "=$SESSION"
}

check_ports_free() {
  local held=() deadline=$((SECONDS + 5))
  while :; do
    held=()
    for p in "${PORTS[@]}"; do port_held "$p" && held+=("$p"); done
    [ ${#held[@]} = 0 ] && return 0
    [ $SECONDS -ge $deadline ] && break
    sleep 1
  done
  echo "[av] these ports are still in use by something outside '$SESSION': ${held[*]}" >&2
  for p in "${held[@]}"; do ss -Hltnp "sport = :$p" >&2; done
  echo "[av] stop those processes and run scripts/av.sh again." >&2
  exit 1
}

# Send a command to a pane as literal text, then Enter
run_in() {
  tmux send-keys -t "$1" -l "$2"
  tmux send-keys -t "$1" Enter
}

split() { # split <target> <-h|-v> <size%> <title> → prints the new pane id
  local id
  id=$(tmux split-window -t "$1" "$2" -l "$3" -c "$ROOT" -P -F '#{pane_id}')
  tmux select-pane -t "$id" -T "$4"
  echo "$id"
}

build_session() {
  # The terminal's size, so the splits come out right before attaching. Without a terminal
  # tput answers 80×24, which would squeeze ten panes.
  local cols=240 lines=60
  if [ -t 1 ]; then
    cols=$(tput cols 2>/dev/null || echo 240)
    lines=$(tput lines 2>/dev/null || echo 60)
  fi

  local backend r1 r2 r3 b1 b2 b3 vite kanban newio
  backend=$(tmux new-session -d -s "$SESSION" -n main -c "$ROOT" -x "$cols" -y "$lines" -P -F '#{pane_id}')
  tmux select-pane -t "$backend" -T "3010 Backend"

  # Right 75%: the hub grid, 3 columns × 2 rows
  r1=$(split "$backend" -h 75% "3003 Claude Code")
  b1=$(split "$r1" -v 50% "3007 agy")
  r2=$(split "$r1" -h 67% "3005 Codex")
  r3=$(split "$r2" -h 50% "3006 OpenCode")
  b2=$(split "$b1" -h 67% "3008 Agents Teams")
  b3=$(split "$b2" -h 50% "3009 Software Factory")

  # Left 25%: four stacked service panes
  vite=$(split "$backend" -v 75% "5173 Vite")
  kanban=$(split "$vite" -v 67% "Kanban worker")
  newio=$(split "$kanban" -v 50% "Newio connector")

  local hub="node demo/hub/cli.ts"
  run_in "$r1" "$hub --port 3003 -- npx @agentclientprotocol/claude-agent-acp"
  run_in "$r2" "$hub --port 3005 -- npx @agentclientprotocol/codex-acp@1.13.0"
  run_in "$r3" "$hub --port 3006 -- opencode acp"
  run_in "$b1" "$hub --port 3007 -- node demo/agy-acp/index.ts --workspace $ROOT"
  run_in "$b2" "$hub --port 3008 --guard agents-teams -- node demo/teams-acp/index.ts --workspace $ROOT"
  # The design-system roster needs LAUNCHPAD_STRAPI_TOKEN (configs/sssf.design-system.config.yaml);
  # it lives in .env.local, which the hub doesn't read on its own. Variables already set win.
  run_in "$b3" "node --env-file-if-exists=.env.local demo/hub/cli.ts --port 3009 --guard software-factory -- node demo/software-factory-acp/index.ts --workspace $ROOT"

  # pnpm starts go one after the other (see wait_for)
  run_in "$backend" "pnpm backend:dev"
  run_in "$vite" "$SELF wait --port 3010 && pnpm dev"
  run_in "$kanban" "$SELF wait --port 3010 --port 5173 --port 3003 --port 3009 && pnpm kanban:worker"
  run_in "$newio" "$SELF wait --port 3010 --proc '^node .*demo/kanban-worker/cli' && sleep 3 && pnpm newio:connector"

  tmux select-pane -t "$backend"
}

main() {
  local attach=1
  case "${1:-}" in
    wait) shift; wait_for "$@"; return ;;
    -h|--help) usage; return ;;
    --no-attach) attach=0 ;;
    "") ;;
    *) echo "av: unknown argument $1" >&2; usage >&2; return 2 ;;
  esac

  if [ -n "${TMUX:-}" ] && [ "$(tmux display-message -p '#S')" = "$SESSION" ]; then
    echo "[av] run this from outside the '$SESSION' session: rebuilding it would kill this script." >&2
    return 1
  fi

  cd "$ROOT"
  echo "[av] Postgres (docker compose up -d --wait)…"
  docker compose up -d --wait

  stop_session
  check_ports_free
  build_session
  echo "[av] '$SESSION' is starting: hubs now, then backend → Vite → kanban worker → Newio connector."

  [ $attach = 1 ] || return 0
  if [ -n "${TMUX:-}" ]; then
    tmux switch-client -t "=$SESSION"
  else
    exec tmux attach -t "=$SESSION"
  fi
}

main "$@"

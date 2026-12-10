#!/usr/bin/env bash
# The production `av` session (the container's command, under tini): scripts/av.sh's layout for
# what production runs, one window, seven panes:
#
#   ┌───────────┬────────┬────────┐
#   │ backend   │ 3003   │ 3005   │
#   ├───────────┤ Claude │ Codex  │
#   │ kanban    ├────────┼────────┤
#   ├───────────┤ 3007   │ 3009   │
#   │ launchpad │ agy    │Factory │
#   └───────────┴────────┴────────┘
#
# Each pane runs deploy/run-loop.sh: its command comes back when it ends, and its output also goes
# to $AOS_LOG_DIR/<name>.log. The hubs listen on 0.0.0.0 (the gateway reaches them as app:<port>)
# and print every message, as they do locally.
#
#   enter:    ssh -t n8n-prod docker exec -it aos-app tmux attach -t av
#   leave:    Ctrl-b d (everything keeps running)
#   restart:  Ctrl-C in the pane; Ctrl-C twice in 3 s stops it and leaves a shell
#
# The container lives as long as the session: if the session ends, the container exits and
# Docker starts it again. On `docker stop` every pane gets Ctrl-C, so the hubs stop their agents.
set -uo pipefail

SESSION=av
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOOP="$ROOT/deploy/run-loop.sh"
WORKSPACES=${AOS_WORKSPACES:-/workspaces}
LAUNCHPAD=${AOS_LAUNCHPAD_DIR:-$WORKSPACES/launchpad}
export AOS_STOP_FLAG=${AOS_STOP_FLAG:-/tmp/aos-stopping}
export TERM=${TERM:-xterm-256color}
PORTS=(3003 3005 3007 3009 3010)

say() { echo "[av-prod] $*"; }

# A container restart keeps /tmp: a flag left by the last stop would stop every loop at once
rm -f "$AOS_STOP_FLAG"

first_run_setup() {
  # agy reaches Gemini with GEMINI_API_KEY only when settings.json names the provider. The file is
  # only written when missing: what /config or the panes change afterwards stays.
  local agy_settings="$HOME/.gemini/antigravity-cli/settings.json"
  if [ ! -e "$agy_settings" ]; then
    mkdir -p "$(dirname "$agy_settings")"
    sed "s#__WORKSPACES__#$WORKSPACES#g" "$ROOT/deploy/agy-settings.json" >"$agy_settings"
    say "wrote $agy_settings"
  fi
  # Who the factory commits as
  if [ -n "${GIT_USER_NAME:-}" ]; then git config --global user.name "$GIT_USER_NAME"; fi
  if [ -n "${GIT_USER_EMAIL:-}" ]; then git config --global user.email "$GIT_USER_EMAIL"; fi
  git config --global init.defaultBranch main
}

# Run a command in a pane, as literal text, then Enter: when the loop is stopped the pane keeps a
# shell, to run it by hand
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
  local backend r1 r2 b1 b2 kanban launchpad
  backend=$(tmux new-session -d -s "$SESSION" -n main -c "$ROOT" -x 240 -y 60 -P -F '#{pane_id}')
  tmux set-option -t "$SESSION" -g pane-border-status top
  tmux set-option -t "$SESSION" -g pane-border-format ' #{pane_title} '
  tmux set-option -t "$SESSION" -g history-limit 20000
  tmux set-option -t "$SESSION" -g mouse on
  tmux select-pane -t "$backend" -T "3010 Backend"

  # Right 70%: the hubs, 2 columns × 2 rows
  r1=$(split "$backend" -h 70% "3003 Claude Code")
  b1=$(split "$r1" -v 50% "3007 agy")
  r2=$(split "$r1" -h 50% "3005 Codex")
  b2=$(split "$b1" -h 50% "3009 Software Factory")

  # Left 30%: backend, kanban worker, launchpad
  kanban=$(split "$backend" -v 67% "Kanban worker")
  launchpad=$(split "$kanban" -v 50% "Launchpad (Next :3000, Strapi :1337)")

  local hub="node demo/hub/cli.ts --host 0.0.0.0"
  run_in "$r1" "$LOOP claude $hub --port 3003 -- claude-agent-acp"
  run_in "$r2" "$LOOP codex $hub --port 3005 -- codex-acp"
  run_in "$b1" "$LOOP agy $hub --port 3007 -- node demo/agy-acp/index.ts --workspace $WORKSPACES"
  run_in "$b2" "$LOOP factory $hub --port 3009 --guard software-factory -- node demo/software-factory-acp/index.ts --workspace $WORKSPACES"

  # 0.0.0.0: the gateway reaches the backend as app:3010 (its default port)
  run_in "$backend" "$LOOP backend env HOST=0.0.0.0 node backend/src/server.ts"
  # One card at a time: the box has 2 CPUs and 4 GB for everything
  run_in "$kanban" "$LOOP kanban scripts/av.sh wait --port 3010 --port 3003 --port 3009 '&&' node demo/kanban-worker/cli.ts --max 1 --id kanban-worker@aos"
  run_in "$launchpad" "$LOOP launchpad deploy/launchpad-dev.sh $LAUNCHPAD"

  tmux select-pane -t "$backend"
}

port_held() { [ -n "$(ss -Hltn "sport = :$1" 2>/dev/null)" ]; }

stop_session() {
  say "stopping: Ctrl-C to every pane"
  touch "$AOS_STOP_FLAG"
  local pane
  for pane in $(tmux list-panes -s -t "=$SESSION" -F '#{pane_id}' 2>/dev/null); do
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
  tmux kill-server 2>/dev/null
  say "stopped"
  exit 0
}

cd "$ROOT"
first_run_setup
tmux kill-server 2>/dev/null
build_session
say "'$SESSION' is up: tmux attach -t $SESSION"
trap stop_session TERM INT

# Alive while the session is; `wait` on a background sleep lets the trap run at once
while tmux has-session -t "=$SESSION" 2>/dev/null; do
  sleep 5 &
  wait $!
done
say "the '$SESSION' session ended; exiting so Docker starts the container again"
exit 1

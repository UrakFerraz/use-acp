#!/usr/bin/env bash
# run-loop.sh <name> <command>: what each pane of the production `av` session runs (av-prod.sh).
#
# Runs the command, and runs it again whenever it ends: it says, with the time, how it ended and
# when it comes back, then waits 2 s, doubling up to 30 s while it keeps failing fast (a run that
# lasted a minute starts the count over). Everything goes to the pane and to
# $AOS_LOG_DIR/<name>.log (deploy/tee-log.mjs rotates it).
#
#   Ctrl-C              restarts the command now
#   Ctrl-C twice (3 s)  stops the loop and leaves a shell in the pane, to start it by hand
#
# While the container stops (av-prod.sh writes $AOS_STOP_FLAG) nothing is restarted.
set -uo pipefail

name=$1
shift
command=$*
LOG_DIR=${AOS_LOG_DIR:-/var/log/aos}
STOP_FLAG=${AOS_STOP_FLAG:-/tmp/aos-stopping}
TEE="$(dirname "$0")/tee-log.mjs"
mkdir -p "$LOG_DIR"
log="$LOG_DIR/$name.log"

stamp() { date '+%Y-%m-%d %H:%M:%S'; }
say() { printf '\033[1;36m[%s] [%s]\033[0m %s\n' "$(stamp)" "$name" "$*" | node "$TEE" "$log"; }

interrupted=0
last_interrupt=-100
trap 'interrupted=1' INT

delay=2
while :; do
  [ -e "$STOP_FLAG" ] && exit 0
  say "starting: $command"
  started=$SECONDS
  interrupted=0
  # bash -c: a pane's command may chain with && or cd, as typed at a prompt
  bash -c "$command" 2>&1 | node "$TEE" "$log"
  status=${PIPESTATUS[0]}
  [ -e "$STOP_FLAG" ] && exit 0

  if [ "$interrupted" = 1 ]; then
    if [ $((SECONDS - last_interrupt)) -le 3 ]; then
      say "Ctrl-C twice: stopped. Start it again with: $0 $name '$command'"
      exit 0
    fi
    last_interrupt=$SECONDS
    say "Ctrl-C: restarting now (Ctrl-C again within 3 s stops it)"
    delay=2
    continue
  fi
  ran=$((SECONDS - started))
  [ "$ran" -ge 60 ] && delay=2
  say "ended with status $status after ${ran}s; restarting in ${delay}s"
  sleep "$delay"
  delay=$((delay * 2))
  [ "$delay" -gt 30 ] && delay=30
done

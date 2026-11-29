#!/usr/bin/env bash
# Usage: spike/run-spike.sh <image-tag>   (runs the spec 002 matrix, writes spike/logs/)
set -euo pipefail
IMAGE=${1:?usage: run-spike.sh <image-tag>}
RUN_LIMIT_S=${RUN_LIMIT_S:-2700}
cd "$(dirname "$0")"
rm -rf logs && mkdir logs
printf 'run\texit\twall_s\tload_s\tpeak_mem_bytes\tgame_results\thas_won\tslow_draws\tload_failures\targs\n' > logs/summary.tsv

run() {
  local id=$1; shift
  local name="spike-$id-$$" ts="logs/$id.stdout.ts.tsv" rc
  ( sleep "$RUN_LIMIT_S" && docker kill "$name" >/dev/null 2>&1 && echo "KILLED after ${RUN_LIMIT_S}s" >> "logs/$id.stderr.log" ) 2>/dev/null &
  local watchdog=$!
  disown "$watchdog"
  echo "== $id: sim $*" >&2
  set +e
  docker run --rm --name "$name" --network none --memory 3g -v "$PWD/decks:/decks:ro" "$IMAGE" \
    sh -c 'java -Xmx2g -XX:+DisableExplicitGC -jar "$FORGE_JAR" sim "$@"; rc=$?; echo "SPIKE_MEMORY_PEAK=$(cat /sys/fs/cgroup/memory.peak 2>/dev/null)" >&2; exit $rc' sh "$@" \
    2>> "logs/$id.stderr.log" \
    | perl -MTime::HiRes=time -ne 'BEGIN { $| = 1; $t0 = time } printf "%.3f\t%s", time - $t0, $_; END { printf STDERR "%.3f", time - $t0 }' \
      > "$ts" 2> "logs/$id.wall"
  rc=${PIPESTATUS[0]}
  set -e
  pkill -P "$watchdog" sleep 2>/dev/null || true
  kill "$watchdog" 2>/dev/null || true
  cut -f2- "$ts" > "logs/$id.stdout.log"
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$id" "$rc" "$(cat "logs/$id.wall")" \
    "$(awk -F'\t' '$2 ~ /^Simulation mode/ { print $1; exit }' "$ts")" \
    "$(sed -n 's/^SPIKE_MEMORY_PEAK=//p' "logs/$id.stderr.log")" \
    "$(grep -c '^Game Result:' "logs/$id.stdout.log" || true)" \
    "$(grep -c 'has won' "logs/$id.stdout.log" || true)" \
    "$(grep -c 'Stopping slow match as draw' "logs/$id.stdout.log" || true)" \
    "$(grep -c 'Could not load deck' "logs/$id.stdout.log" || true)" \
    "$*" >> logs/summary.tsv
  rm "logs/$id.wall"
}

D2='d1.dck d2.dck'
D4='d1.dck d2.dck d3.dck d4.dck'
# shellcheck disable=SC2086
{
  run A1 -d /decks/d1.dck /decks/d2.dck -f Commander -n 1 -c 300
  run R1 -D /decks -d $D2 -f Commander -n 1 -c 300
  run R2 -D /decks -d $D2 -f Commander -n 6 -c 300
  run R3 -D /decks -d $D4 -f Commander -n 6 -c 300
  run R4 -D /decks -d $D4 -f Commander -n 2 -c 30
  run R5 -D /decks -d d1.dck missing.dck -f Commander -n 1 -c 300
  run R6 -D /decks -d malformed.dck d2.dck -f Commander -n 1 -c 300
  run R7 -D /decks -d unknown-card.dck d2.dck -f Commander -n 1 -c 300
  run R8a -D /decks -d $D2 -f Commander -n 1 -c 300 -s 42
  run R8b -D /decks -d $D2 -f Commander -n 1 -c 300 -s 42
  run R9 -D /decks -d $D2 -f Commander -n 1 -c 300 -q
}
column -t -s $'\t' logs/summary.tsv

#!/usr/bin/env bash
# Logs RSS (MB) of the API node process every INTERVAL seconds to memlog.csv.
# Usage: INTERVAL=300 OUT=memlog.csv ./scripts/memlog.sh
INTERVAL=${INTERVAL:-30}
OUT=${OUT:-memlog.csv}
[ -f "$OUT" ] || echo "date,time,pid,rss_mb" > "$OUT"
while true; do
  PID=$(pgrep -f 'node --enable-source-maps.*dist/main' | while read p; do
    [ "$(ps -o comm= -p "$p")" = "node" ] && echo "$p"; done | head -1)
  if [ -n "$PID" ]; then
    RSS=$(ps -o rss= -p "$PID")
    echo "$(date +%F),$(date +%T),$PID,$((RSS/1024))" | tee -a "$OUT"
  else
    echo "$(date +%F),$(date +%T),no-process," | tee -a "$OUT"
  fi
  sleep "$INTERVAL"
done

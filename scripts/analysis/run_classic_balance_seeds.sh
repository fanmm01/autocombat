#!/usr/bin/env bash
# 经典模式多次独立种子评测驱动（5 次并发，每次 4 worker）。
# 用法： SEEDS="30001 30002 30003 30004 30005" WORKERS=4 \
#         ./scripts/analysis/run_classic_balance_seeds.sh [输出目录]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="${1:-$ROOT/archive/artifacts/balance_2026-11-26/classic}"
SEEDS="${SEEDS:-30001 30002 30003 30004 30005}"
WORKERS="${WORKERS:-4}"
mkdir -p "$OUT"

pids=()
for seed in $SEEDS; do
  python "$ROOT/scripts/analysis/classic_balance_rating.py" \
    --solo-cycles 4 --team-cycles 2 --workers "$WORKERS" --seed "$seed" \
    --out-json "$OUT/seed_${seed}.json" \
    > "$OUT/seed_${seed}.log" 2>&1 &
  pids+=("$!")
done

status=0
for pid in "${pids[@]}"; do
  wait "$pid" || status=1
done
echo "classic seeds finished: $SEEDS (status=$status)"
exit "$status"

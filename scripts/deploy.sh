#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
bun run build
if [[ $# -gt 0 ]]; then
  vaults=("$@")
else
  vaults=(/home/sisi/o/sisi2 /home/sisi/o/obsidian-vault)
fi
for vault in "${vaults[@]}"; do
  bash scripts/install-to-vault.sh "$vault"
done

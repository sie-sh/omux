#!/usr/bin/env bash
set -euo pipefail
VAULT="${1:-/home/sisi/o/obsidian-vault}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$VAULT/.obsidian/plugins/omux"
mkdir -p "$DEST"
cp "$HERE/manifest.json" "$HERE/main.js" "$DEST/"
if [[ -f "$HERE/styles.css" ]]; then cp "$HERE/styles.css" "$DEST/"; fi
# Enable the plugin for the next load. Community plugins must also be un-restricted in the app profile.
if [[ -f "$VAULT/.obsidian/community-plugins.json" ]]; then
  node -e 'const fs=require("fs");const p=process.argv[1];let a=[];try{a=JSON.parse(fs.readFileSync(p,"utf8"))}catch{};if(!Array.isArray(a))a=[];if(!a.includes("omux"))a.push("omux");fs.writeFileSync(p,JSON.stringify(a));' "$VAULT/.obsidian/community-plugins.json"
else
  printf '["omux"]\n' > "$VAULT/.obsidian/community-plugins.json"
fi
echo "Installed omux into $DEST and enabled it in $VAULT/.obsidian/community-plugins.json"

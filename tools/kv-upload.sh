#!/usr/bin/env bash
# Eine Datei in Teilen à 24 MB nach KV legen, zuletzt das Manifest; alte Teile danach löschen (src/download.js).
# Aufruf: kv-upload.sh <Datei> <Schlüssel> <Version>   (Version z. B. 0.2.17, steht im Manifest; der Updater vergleicht sie)
set -euo pipefail
F="$1"; K="$2"; VERSION="$3"
NS=f9eb4b838a5e4d16aa0e85560531ab0d
V="${VERSION}-${GITHUB_SHA::8}"
SIZE=$(stat -c %s "$F"); SHA=$(sha256sum "$F" | cut -d' ' -f1)
P=$(mktemp -d); split -b 24m -d -a 2 "$F" "$P/p"
W="npx --yes wrangler@4 kv key"
OLD=$($W get "$K" --namespace-id "$NS" --remote 2>/dev/null || echo '{}')
N=0
for f in "$P"/p*; do $W put "$K/$V/$N" --path "$f" --namespace-id "$NS" --remote; N=$((N+1)); done
printf '{"v":"%s","parts":%d,"size":%d,"sha256":"%s","version":"%s","built":"%s"}' "$V" "$N" "$SIZE" "$SHA" "$VERSION" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$P/manifest.json"
$W put "$K" --path "$P/manifest.json" --namespace-id "$NS" --remote
OV=$(echo "$OLD" | sed -n 's/.*"v":"\([^"]*\)".*/\1/p'); ON=$(echo "$OLD" | sed -n 's/.*"parts":\([0-9]*\).*/\1/p')
if [ -n "$OV" ] && [ "$OV" != "$V" ]; then for i in $(seq 0 $(( ${ON:-0} - 1 ))); do $W delete "$K/$OV/$i" --namespace-id "$NS" --remote || true; done; fi

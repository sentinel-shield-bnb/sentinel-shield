#!/usr/bin/env bash
# Opens or closes buying and selling shares from the app (app.html). Closed, the app still lets people borrow
# against the shares they have, pay back and take them out: nobody is left inside.
#   bash deploy/compras.sh on|off
set -euo pipefail
DATOS=/srv/shield-web/datos
case "${1:-}" in
  on) SI=true ;;
  off) SI=false ;;
  *) echo "usage: compras.sh on|off   (now: $(cat "$DATOS/app.json" 2>/dev/null || echo on))"; exit 1 ;;
esac
[ "$(id -u)" -eq 0 ] || { echo "run it as root"; exit 1; }
TMP=$(mktemp "$DATOS/.app.XXXXXX")
printf '{"comprar":%s}\n' "$SI" > "$TMP"
chown shield:caddy "$TMP"
chmod 640 "$TMP"
mv "$TMP" "$DATOS/app.json"
echo "buying and selling shares in the app: $1"

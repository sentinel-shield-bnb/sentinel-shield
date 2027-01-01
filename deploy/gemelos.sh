#!/usr/bin/env bash
# Two loans against NVIDIA's share, both taken on purpose to the edge of Lista's limit: the project's own, with Shield
# behind it, and another one with nothing. This follows both from BNB Chain and shows on the website what becomes of each.
# It only reads: it can neither move money nor touch the loans.
#
#   bash /root/shield-v0.30.1/deploy/gemelos.sh 0xADDRESS   starts with the loan of that address as the one with nothing
#   bash /root/shield-v0.30.1/deploy/gemelos.sh             how both are now
#   bash /root/shield-v0.30.1/deploy/gemelos.sh stop        stops looking, and leaves on the website what there is
#   bash /root/shield-v0.30.1/deploy/gemelos.sh forget      stops, and takes it off the website
#
# The website shows nothing until one of the two gets within two points of the limit.
set -euo pipefail
umask 022

AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
RAIZ=/srv/shield
DATOS=/srv/shield-web/datos
UNIT=shield-gemelos.service
CONF=$RAIZ/config/gemelos.env
fallo() { printf '\nFAILED: %s\n' "$*" >&2; exit 1; }
cd /

[ "$(id -u)" -eq 0 ] || fallo "run it as root"
[ -f "$RAIZ/agente/src/gemelos.mjs" ] || fallo "install this version first: bash $AQUI/deploy/instalar.sh"
[ -d "$DATOS" ] || fallo "the website is missing: bash $AQUI/deploy/instalar_web.sh"

ver() { # both loans, read from BNB Chain now
  sudo -u shield "$RAIZ/node/bin/node" "$RAIZ/agente/src/cli.mjs" twins --without "$1" --once
}

case "${1:-}" in
  0x*)
    printf '%s' "$1" | grep -Eqx '0x[0-9a-fA-F]{40}' || fallo "that is not an address of BNB Chain: it has 0x and 40 more characters"
    ver "$1" || exit 1
    if [ -f "$CONF" ] && ! grep -qix "SHIELD_TWIN=$1" "$CONF"; then rm -f "$DATOS/gemelos.json"; fi
    printf 'SHIELD_TWIN=%s\n' "$1" > "$CONF"
    chown root:shield "$CONF"; chmod 640 "$CONF"
    install -o root -g root -m 644 "$AQUI/deploy/$UNIT" "/etc/systemd/system/$UNIT"
    systemctl daemon-reload
    systemctl enable "$UNIT" >/dev/null 2>&1
    T0=$(date +%s)
    systemctl restart "$UNIT"
    for _ in $(seq 1 20); do [ -s "$DATOS/gemelos.json" ] && [ "$(stat -c %Y "$DATOS/gemelos.json")" -ge "$T0" ] && break; sleep 2; done
    systemctl is-active --quiet "$UNIT" || { journalctl -u "$UNIT" --since "@$T0" -o cat --no-pager | tail -5 | sed 's/^/  /'; fallo "it stopped"; }
    [ "$(stat -c %Y "$DATOS/gemelos.json" 2>/dev/null || echo 0)" -ge "$T0" ] || fallo "it has not written anything: journalctl -u $UNIT -n 20"
    echo
    echo "It is looking at both. The website shows them as soon as one is within two points of the limit: https://shield.h10xindex.xyz/#twins"
    ;;
  "")
    [ -f "$CONF" ] || fallo "it has not started yet: give it the address of the loan with nothing behind it"
    ver "$(sed -n 's/^SHIELD_TWIN=//p' "$CONF")"
    echo
    echo "What it has seen ($(systemctl is-active "$UNIT" || true)):"
    journalctl -u "$UNIT" -o cat --no-pager -n 200 | grep -aE "With |WARNING|over" | tail -12 | sed 's/^/  /' || true
    ;;
  stop)
    systemctl disable --now "$UNIT" >/dev/null 2>&1 || true
    echo "Stopped. The website keeps what there is."
    ;;
  forget)
    systemctl disable --now "$UNIT" >/dev/null 2>&1 || true
    rm -f "$DATOS/gemelos.json" "$CONF" "/etc/systemd/system/$UNIT"
    systemctl daemon-reload
    echo "Forgotten: the website shows nothing of it."
    ;;
  *) fallo "I don't know «$1». See the first lines of this file" ;;
esac

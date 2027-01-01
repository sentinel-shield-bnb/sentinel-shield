#!/usr/bin/env bash
# Publishes Shield's website at https://shield.h10xindex.xyz, isolated from every other project.
#
# Before: this version of Shield installed with deploy/instalar.sh, and a GoDaddy A record
# `shield` pointing to the same IP as sentinel.h10xindex.xyz.
#
# Usage, as root, from the package copy:
#   bash /root/shield-v0.31.1/deploy/instalar_web.sh
#
# What it does:
#   1. Checks the DNS (if it does not resolve yet, it goes on: Caddy gets the certificate once it does).
#   2. /srv/shield-web (root:caddy 750) with the page, owned by root: Caddy reads it and nobody else.
#   3. /srv/shield-web/datos (shield:caddy 2750): the only place on the website Shield writes to.
#   4. shield-web.service and its timer: every minute it writes datos/shield.json, with no network.
#      shield-radar.service and its timer: the Lista radar (datos/radar.json), read-only on BSC.
#   5. Adds the shield.h10xindex.xyz block to the Caddyfile between two markers, with a backup,
#      validation and a rollback if Caddy refuses the reload. Other sites' blocks are untouched.
#   6. Checks the website over HTTPS, and that it serves nothing outside the page and its data.
set -euo pipefail
umask 022
trap 'printf "\nFAILED at line %s of instalar_web.sh\n" "$LINENO" >&2' ERR

AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd /

SITIO=shield.h10xindex.xyz
REFERENCIA=sentinel.h10xindex.xyz
WEB=/srv/shield-web
CADDYFILE=/etc/caddy/Caddyfile
BIN=/srv/shield/bin/shield
USR=shield
# the markers must stay exactly as they are: they find the block installed by earlier versions
INICIO="# >>> $SITIO (Shield, deploy/instalar_web.sh)"
FIN="# <<< $SITIO"

paso() { printf '\n== %s\n' "$*"; }
fallo() { printf '\nFAILED: %s\n' "$*" >&2; exit 1; }
carpeta() { # owner group mode path
  mkdir -p "$4"
  chown "$1:$2" "$4"
  chmod "$3" "$4"
}

[ "$(id -u)" -eq 0 ] || fallo "run it as root"
# every file of the page (agente/test/sitio-web.test.mjs fails if one is missing here)
PAGINA=(index.html try.html crash.html live.html near.html verificar.html judges.html evidence.html app.html data.html enclave.html nym.html zec.html panel.html dueno.html console.html privacy.html estilo.css finde.css usar.css loan.css inicio.css visita.css movil.css previa.png app-movil.png qr-app.svg llms.txt
  app.js inicio.js visita.js gemelos.js ciudad.js acciones.js regla.js robo.js cielo.js finde.js mundo.js mundo.json evm.js bnb.js mesa.js usar.js privado.js abierta.js lista.js venus.js cartera.js puente.js sinnombre.js movil.js datos.js radar.js prestamos.js nym.js abi.js verificar.js comprobar.js keccak.js near.js zec.js qr.js panel.js
  avisos.js avisos-sw.js app.webmanifest panel.webmanifest icono-180.png icono-192.png icono-512.png insignia.png
  dueno.js webauthn.js reto.js tee.js dcap.js enclave.js live.js console.js canal.js shieldvault.json
  fuentes/archivo.woff2 fuentes/inter-tight.woff2 fuentes/doto.woff2 fuentes/OFL-archivo.txt fuentes/OFL-inter-tight.txt fuentes/OFL-doto.txt
  acciones/AAPL.png acciones/AMZN.png acciones/GLD.png acciones/GOOGL.png acciones/META.png acciones/MSFT.png acciones/NVDA.png acciones/QQQ.png acciones/SPCX.png acciones/SPY.png acciones/TSLA.png)
for f in "${PAGINA[@]/#/web/}" deploy/shield-web.service deploy/shield-web.timer deploy/shield-radar.service deploy/shield-radar.timer deploy/shield.caddy; do
  [ -f "$AQUI/$f" ] || fallo "$AQUI/$f is missing"
done
case "$AQUI/" in /srv/*) fallo "run it from root's copy (for example /root/shield-v0.31.1)" ;; esac
id "$USR" >/dev/null 2>&1 || fallo "user $USR does not exist: install Shield first with deploy/instalar.sh"
[ -x "$BIN" ] || fallo "$BIN is missing: install Shield first with deploy/instalar.sh"
"$BIN" web --help >/dev/null 2>&1 || fallo "$BIN has no web command: install this version first with deploy/instalar.sh"
"$BIN" radar --help >/dev/null 2>&1 || fallo "$BIN has no radar command: install this version first with deploy/instalar.sh"
for c in caddy systemctl curl getent python3 sudo; do command -v "$c" >/dev/null || fallo "$c is missing"; done
getent group caddy >/dev/null || fallo "the caddy group does not exist"
[ -f "$CADDYFILE" ] || fallo "cannot find $CADDYFILE"
systemctl is-active --quiet caddy || fallo "Caddy is not running"

paso "1/6 DNS of $SITIO"
IP_SITIO=$(getent ahostsv4 "$SITIO" | awk '{print $1}' | sort -u | xargs || true)
IP_REF=$(getent ahostsv4 "$REFERENCIA" | awk '{print $1}' | sort -u | xargs || true)
DNS_OK=""
if [ -z "$IP_SITIO" ]; then
  echo "  WARNING: $SITIO does not resolve yet."
  echo "  On GoDaddy: A record, name 'shield', value ${IP_REF:-this server IP}. Caddy gets the certificate once it resolves."
elif [ -n "$IP_REF" ] && [ "$IP_SITIO" = "$IP_REF" ]; then
  echo "  ok: $SITIO -> $IP_SITIO, the same IP as $REFERENCIA"
  DNS_OK=yes
elif hostname -I | awk -v ip="$IP_SITIO" '{for (i = 1; i <= NF; i++) if ($i == ip) f = 1} END {exit !f}'; then
  echo "  ok: $SITIO -> $IP_SITIO, an IP of this server"
  DNS_OK=yes
else
  echo "  WARNING: $SITIO -> $IP_SITIO, which is not $REFERENCIA's (${IP_REF:-not resolved}). Check the record on GoDaddy."
fi

paso "2/6 website folders"
carpeta root caddy 750 "$WEB"
carpeta root caddy 750 "$WEB/fuentes"
carpeta root caddy 750 "$WEB/acciones"
for f in "${PAGINA[@]}"; do install -o root -g caddy -m 640 "$AQUI/web/$f" "$WEB/$f"; done
# where the app for phones is: what this version knows (movil/tiendas.json), and over it whatever movil/compilar.sh has
# written on this server
python3 -I - "$AQUI/movil/tiendas.json" "$WEB/movil.json" <<'PY'
import json, sys
def leer(ruta):
    try:
        x = json.load(open(ruta, encoding="utf-8"))
        return x if isinstance(x, dict) else {}
    except (OSError, ValueError):
        return {}
x = {**leer(sys.argv[1]), **leer(sys.argv[2])}
open(sys.argv[2], "w", encoding="utf-8").write(json.dumps(x) + "\n")
print("  the app for phones:", ", ".join(f"{k} {v}" for k, v in x.items()) or "nowhere yet")
PY
chown root:caddy "$WEB/movil.json"; chmod 640 "$WEB/movil.json"
# what earlier versions left and no page asks for any more
rm -f "$WEB"/{portada,simulador,vivo,prestado}.js "$WEB"/radar.html "$WEB"/fuentes/{libre-franklin.woff2,OFL-libre-franklin.txt}
echo "  ${#PAGINA[@]} files, from fonts to pages: a visit loads nothing from third parties"
# Nym's own client for browsers, for the mixnet page: 18 MB that are not in the repository. It comes
# from npm, checked against the hash written here (the one in npm's own lock files, as hexadecimal),
# and is served from here like everything else. Without it that page says so, and the rest works
NYM_V=0.3.7
NYM_TGZ=https://registry.npmjs.org/@nymproject/mix-tunnel/-/mix-tunnel-$NYM_V.tgz
NYM_SHA512=6db07b03987c0a497c40b0d70662224d1bc10b0f8b8d988e50c776f1922b93f89a4b2cc1bc2d3feab1daf1719a3f5d8801f0729f7aeafa6e0a99ca0c6de43bb7
NYM_SHA256=62dbfcf3cfff6968946c8b4f49b47693298212565f12003176278fda0afaecee
carpeta root caddy 750 "$WEB/nym"
NYM_JS=$WEB/nym/mix-tunnel-$NYM_V.js
if ! printf '%s  %s\n' "$NYM_SHA256" "$NYM_JS" | sha256sum -c --status 2>/dev/null || [ ! -s "$NYM_JS.gz" ]; then
  TMPN=$(mktemp -d /tmp/shield-nym.XXXXXX)
  if curl -fsSL --retry 3 --max-time 180 -o "$TMPN/nym.tgz" "$NYM_TGZ" \
    && printf '%s  %s\n' "$NYM_SHA512" "$TMPN/nym.tgz" | sha512sum -c --status \
    && tar -C "$TMPN" --no-same-owner -xzf "$TMPN/nym.tgz" package/dist/esm/index.js \
    && printf '%s  %s\n' "$NYM_SHA256" "$TMPN/package/dist/esm/index.js" | sha256sum -c --status; then
    gzip -9 -c "$TMPN/package/dist/esm/index.js" > "$TMPN/nym.gz"
    install -o root -g caddy -m 640 "$TMPN/package/dist/esm/index.js" "$NYM_JS"
    install -o root -g caddy -m 640 "$TMPN/nym.gz" "$NYM_JS.gz"
  else
    echo "  WARNING: Nym's client could not be downloaded from npm, or it is not the one expected: the mixnet page will not work until this script runs again"
  fi
  rm -rf "$TMPN"
fi
find "$WEB/nym" -type f ! -name "mix-tunnel-$NYM_V.js" ! -name "mix-tunnel-$NYM_V.js.gz" -delete
[ ! -s "$NYM_JS.gz" ] || echo "  Nym's client $NYM_V for the mixnet page, checked: $(stat -c %s "$NYM_JS.gz" | awk '{printf "%.1f", $1 / 1000000}') MB to download"
# the enclave the owner's phone checks before signing: the one deployed from this server
# (deploy/enclave/enclave.sh), and only while there is one. The repository's copy pins nothing here
TEEAPP=/srv/shield-tee/app/tee-app.json
if [ -f "$TEEAPP" ]; then
  install -o root -g caddy -m 640 "$TEEAPP" "$WEB/tee-app.json"
  echo "  enclave app pinned: $(python3 -I -c 'import json,sys; a=json.load(open(sys.argv[1])); print(a.get("origen","(no origin)"), "compose", a["compose_hash"][:16] + "…", len(a.get("medidas",[])), "measurement set(s)")' "$TEEAPP")"
else
  rm -f "$WEB/tee-app.json"
fi
carpeta "$USR" caddy 2750 "$WEB/datos"
# whether the app lets people buy and sell shares: on, unless somebody has turned it off (deploy/compras.sh)
[ -f "$WEB/datos/app.json" ] || bash "$AQUI/deploy/compras.sh" on >/dev/null
stat -c '  %U:%G %a %n' "$WEB" "$WEB/index.html" "$WEB/fuentes" "$WEB/datos"

paso "3/6 website data every minute (no network)"
install -o root -g root -m 644 "$AQUI/deploy/shield-web.service" /etc/systemd/system/shield-web.service
install -o root -g root -m 644 "$AQUI/deploy/shield-web.timer" /etc/systemd/system/shield-web.timer
systemctl daemon-reload
systemctl start shield-web.service || { journalctl -u shield-web.service -n 20 --no-pager -o cat; fallo "shield-web could not write the data"; }
systemctl enable --now shield-web.timer >/dev/null 2>&1
JSON=$WEB/datos/shield.json
[ -f "$JSON" ] || fallo "$JSON was not written"
stat -c '  %U:%G %a %n' "$JSON"
python3 -I -c '
import json, sys
d = json.load(open(sys.argv[1]))
w = d["watcher"]
print("  %d stocks, %d data points, last block %s" % (len(d["stocks"]), w["samples"], w["lastBlock"]))
' "$JSON" || fallo "$JSON is not valid JSON"
install -o root -g root -m 644 "$AQUI/deploy/shield-radar.service" /etc/systemd/system/shield-radar.service
install -o root -g root -m 644 "$AQUI/deploy/shield-radar.timer" /etc/systemd/system/shield-radar.timer
systemctl daemon-reload
# the first run starts in the background: it can take several minutes walking back through old blocks
systemctl start --no-block shield-radar.service
systemctl enable --now shield-radar.timer >/dev/null 2>&1
echo "  Lista radar started in the background (follow it: journalctl -u shield-radar.service -f)"

paso "4/6 Caddy"
CONTENIDO=$(awk -v ini="$INICIO" -v fin="$FIN" '$0 == ini {s = 1; next} $0 == fin {s = 0; next} !s' "$CADDYFILE")
# awk reads everything (with pipefail, a grep -q that stops early could give a false negative)
if printf '%s\n' "$CONTENIDO" | awk -v s="$SITIO" '!/^[[:space:]]*#/ && index($0, s) {f = 1} END {exit !f}'; then
  fallo "the Caddyfile already has a $SITIO block not made by this script: check it by hand"
fi
NUEVO=$(mktemp /tmp/Caddyfile.shield.XXXXXX)
{
  printf '%s\n\n%s\n' "$CONTENIDO" "$INICIO"
  # connect-src gets the pinned enclave's origin (and its Onchain KMS RPC), never all of phala.network:
  # anyone can run a CVM there, and the CSP is what keeps a tampered page from sending keys away
  python3 -I - "$AQUI/deploy/shield.caddy" "$TEEAPP" <<'PY'
import json, os, re, sys
caddy, app = open(sys.argv[1]).read(), sys.argv[2]
extra = []
if os.path.exists(app):
    a = json.load(open(app))
    for url in [a.get("origen"), (a.get("kms_onchain") or {}).get("rpc")]:
        if url:
            if not re.fullmatch(r"https://[a-z0-9.-]+(:[0-9]+)?", url):
                sys.exit("tee-app.json: not an https origin: " + url)
            extra.append(url)
ancla = "https://bsc-rpc.publicnode.com;"
if ancla not in caddy:
    sys.exit("shield.caddy: connect-src not found")
sys.stdout.write(caddy.replace(ancla, " ".join(["https://bsc-rpc.publicnode.com"] + extra) + ";", 1))
PY
  printf '%s\n' "$FIN"
} > "$NUEVO"
if ! caddy validate --config "$NUEVO" --adapter caddyfile > /tmp/caddy-validate.log 2>&1; then
  tail -5 /tmp/caddy-validate.log | sed 's/^/  /'
  rm -f "$NUEVO"
  fallo "Caddy does not validate the new config; $CADDYFILE is untouched"
fi
COPIA=/root/Caddyfile.antes-shield.$(date +%Y%m%d%H%M%S)
cp -p "$CADDYFILE" "$COPIA"
cat "$NUEVO" > "$CADDYFILE"
rm -f "$NUEVO"
if ! systemctl reload caddy; then
  cp -p "$COPIA" "$CADDYFILE"
  systemctl reload caddy || true
  fallo "Caddy refused the reload; the Caddyfile is back as it was ($COPIA)"
fi
echo "  $SITIO block in place (replacing the previous one, if any); backup of the previous Caddyfile in $COPIA"

paso "5/6 HTTPS checks"
if [ -z "$DNS_OK" ]; then
  echo "  Waiting for the DNS. Once it resolves, check it with:"
  echo "  curl -s -o /dev/null -w '%{http_code}\\n' https://$SITIO/"
else
  CODIGO=000
  for _ in $(seq 1 30); do
    CODIGO=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/" || true)
    [ "$CODIGO" = 200 ] && break
    sleep 3
  done
  echo "  page:              $CODIGO (must be 200)"
  for p in app:the\ app try:the\ challenges crash:the\ crash live:the\ rescue near:the\ robbery judges:the\ judges console:the\ owner; do
    printf '  %-18s %s (must be 200)\n' "${p#*:}:" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/${p%%:*}.html")"
  done
  echo "  short addresses:   $(curl -s -o /dev/null -w '%{redirect_url}' --max-time 10 "https://$SITIO/judges") $(curl -s -o /dev/null -w '%{redirect_url}' --max-time 10 "https://$SITIO/app") $(curl -s -o /dev/null -w '%{redirect_url}' --max-time 10 "https://$SITIO/owner")"
  echo "  live data page:    $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/data.html") (must be 200)"
  echo "  link preview:      $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/previa.png") (must be 200)"
  echo "  verifier page:     $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/verificar.html") (must be 200)"
  echo "  enclave page:      $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/enclave.html") (must be 200)"
  echo "  mixnet page:       $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/nym.html") (must be 200)"
  echo "  Nym's client:      $(curl -s -o /dev/null -w '%{http_code}' -H 'Accept-Encoding: gzip' --max-time 30 "https://$SITIO/nym/mix-tunnel-$NYM_V.js") (must be 200)"
  echo "  ZEC top-up page:   $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/zec.html") (must be 200)"
  echo "  owner's panel:     $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/panel.html") (must be 200; with no key it shows demo data)"
  echo "  data:              $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/datos/shield.json") (must be 200)"
  echo "  .env:              $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/.env") (must be 404)"
  echo "  datos/ listing:    $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/datos/") (must be 404)"
  if curl -sI --max-time 10 "https://$SITIO/" | awk 'tolower($0) ~ /^content-security-policy:/ {f = 1} END {exit !f}'; then
    echo "  security headers: ok"
  else
    echo "  WARNING: no Content-Security-Policy header"
  fi
  if curl -sI --max-time 10 "https://$SITIO/nym.html" | awk 'tolower($0) ~ /^content-security-policy:/ {f = /wss:\/\/\*:9001/ && !/wss:[ ;]/ && !/bnbchain|publicnode|defibit/} END {exit !f}'; then
    echo "  mixnet page: its policy lets it reach Nym and no BNB Chain node"
  else
    echo "  WARNING: the mixnet page does not have its own Content-Security-Policy"
  fi
  # the mixnet page asks about every market in one light question (web/prestamos.js), run by the node
  # without being deployed; a node that refuses it is asked the long way, some fifteen times heavier
  LIGERA=$(/srv/shield/node/bin/node -e '
    const vm = require("node:vm"), fs = require("node:fs");
    for (const f of ["keccak", "abi", "prestamos"]) vm.runInThisContext(fs.readFileSync(`${process.argv[1]}/web/${f}.js`, "utf8"));
    const P = globalThis.shieldPrestamos;
    console.log(P.ligera(P.LISTA.moolah, "0xFcC4343f766Af57a157BCe775631eaC1736a3b38", ["0x0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a"]));' "$AQUI" 2>/dev/null || true)
  for N in https://bsc-rpc.publicnode.com https://bsc-dataseed.bnbchain.org; do
    if [ -n "$LIGERA" ] && curl -s --max-time 15 -H 'content-type: application/json' -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_call\",\"params\":[{\"data\":\"$LIGERA\"},\"latest\"]}" "$N" | grep -qE '"result": *"0x[0-9a-f]*"'; then
      echo "  light question:    ${N#https://} answers it"
    else
      echo "  light question:    ${N#https://} does not answer it now; the mixnet page asks it the long way"
    fi
  done
  [ "$CODIGO" = 200 ] || echo "  WARNING: the page does not answer 200 yet; Caddy may take a minute to get the certificate"
fi

paso "6/6 isolation"
if sudo -u caddy test -x /srv/shield 2>/dev/null; then echo "  WARNING: Caddy can enter /srv/shield"; else echo "  ok: Caddy cannot enter /srv/shield (neither the database nor the config)"; fi
if sudo -u "$USR" test -r "$WEB/index.html" 2>/dev/null; then echo "  WARNING: $USR can read the page"; else echo "  ok: $USR cannot touch the page; it only writes datos/ from its service"; fi

paso "Done: https://$SITIO"
systemctl list-timers shield-web.timer shield-radar.timer --no-pager 2>/dev/null | sed -n '1,3s/^/  /p' || true

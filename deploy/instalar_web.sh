#!/usr/bin/env bash
# Publica la web de Shield en https://shield.h10xindex.xyz, aislada del resto de proyectos.
#
# Antes: Shield de esta version instalado con deploy/instalar.sh, y en GoDaddy un registro A
# `shield` que apunte a la misma IP que sentinel.h10xindex.xyz.
#
# Uso, como root, desde la copia del paquete:
#   bash /root/shield-v0.8.0/deploy/instalar_web.sh
#
# Que hace:
#   1. Comprueba el DNS (si aun no resuelve, sigue: Caddy pedira el certificado cuando resuelva).
#   2. /srv/shield-web (root:caddy 750) con la pagina, de root: Caddy la lee y nadie mas.
#   3. /srv/shield-web/datos (shield:caddy 2750): el unico sitio de la web donde escribe Shield.
#   4. shield-web.service y su temporizador: cada minuto escribe datos/shield.json, sin red.
#   5. Anade el bloque de shield.h10xindex.xyz al Caddyfile entre dos marcas, con copia previa,
#      validacion y vuelta atras si Caddy no acepta la recarga. No toca los bloques de otros sitios.
#   6. Comprueba la web por HTTPS y que no sirve nada fuera de la pagina y sus datos.
set -euo pipefail
umask 022
trap 'printf "\nFALLO en la linea %s de instalar_web.sh\n" "$LINENO" >&2' ERR

AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd /

SITIO=shield.h10xindex.xyz
REFERENCIA=sentinel.h10xindex.xyz
WEB=/srv/shield-web
CADDYFILE=/etc/caddy/Caddyfile
BIN=/srv/shield/bin/shield
USR=shield
INICIO="# >>> $SITIO (Shield, deploy/instalar_web.sh)"
FIN="# <<< $SITIO"

paso() { printf '\n== %s\n' "$*"; }
fallo() { printf '\nFALLO: %s\n' "$*" >&2; exit 1; }
carpeta() { # dueno grupo modo ruta
  mkdir -p "$4"
  chown "$1:$2" "$4"
  chmod "$3" "$4"
}

[ "$(id -u)" -eq 0 ] || fallo "ejecutalo como root"
for f in web/index.html web/estilo.css web/app.js web/dueno.html web/dueno.js web/webauthn.js web/verificar.html web/verificar.js web/comprobar.js web/keccak.js web/shieldvault.json deploy/shield-web.service deploy/shield-web.timer deploy/shield.caddy; do
  [ -f "$AQUI/$f" ] || fallo "falta $AQUI/$f"
done
case "$AQUI/" in /srv/*) fallo "ejecutalo desde la copia de root (por ejemplo /root/shield-v0.8.0)" ;; esac
id "$USR" >/dev/null 2>&1 || fallo "no existe el usuario $USR: instala antes Shield con deploy/instalar.sh"
[ -x "$BIN" ] || fallo "falta $BIN: instala antes Shield con deploy/instalar.sh"
"$BIN" web --help >/dev/null 2>&1 || fallo "$BIN no tiene el comando web: instala antes esta version con deploy/instalar.sh"
for c in caddy systemctl curl getent python3 sudo; do command -v "$c" >/dev/null || fallo "falta $c"; done
getent group caddy >/dev/null || fallo "no existe el grupo caddy"
[ -f "$CADDYFILE" ] || fallo "no encuentro $CADDYFILE"
systemctl is-active --quiet caddy || fallo "Caddy no esta en marcha"

paso "1/6 DNS de $SITIO"
IP_SITIO=$(getent ahostsv4 "$SITIO" | awk '{print $1}' | sort -u | xargs || true)
IP_REF=$(getent ahostsv4 "$REFERENCIA" | awk '{print $1}' | sort -u | xargs || true)
DNS_OK=""
if [ -z "$IP_SITIO" ]; then
  echo "  AVISO: $SITIO aun no resuelve."
  echo "  En GoDaddy: registro A, nombre 'shield', valor ${IP_REF:-la IP del VPS}. Caddy pedira el certificado cuando resuelva."
elif [ -n "$IP_REF" ] && [ "$IP_SITIO" = "$IP_REF" ]; then
  echo "  bien: $SITIO -> $IP_SITIO, la misma IP que $REFERENCIA"
  DNS_OK=si
elif hostname -I | awk -v ip="$IP_SITIO" '{for (i = 1; i <= NF; i++) if ($i == ip) f = 1} END {exit !f}'; then
  echo "  bien: $SITIO -> $IP_SITIO, una IP de este servidor"
  DNS_OK=si
else
  echo "  AVISO: $SITIO -> $IP_SITIO, que no es la de $REFERENCIA (${IP_REF:-sin resolver}). Revisa el registro en GoDaddy."
fi

paso "2/6 carpetas de la web"
carpeta root caddy 750 "$WEB"
install -o root -g caddy -m 640 "$AQUI/web/index.html" "$AQUI/web/estilo.css" "$AQUI/web/app.js" "$AQUI/web/dueno.html" "$AQUI/web/dueno.js" "$AQUI/web/webauthn.js" "$AQUI/web/verificar.html" "$AQUI/web/verificar.js" "$AQUI/web/comprobar.js" "$AQUI/web/keccak.js" "$AQUI/web/shieldvault.json" "$WEB/"
carpeta "$USR" caddy 2750 "$WEB/datos"
stat -c '  %U:%G %a %n' "$WEB" "$WEB"/index.html "$WEB"/estilo.css "$WEB"/app.js "$WEB"/dueno.html "$WEB"/dueno.js "$WEB"/webauthn.js "$WEB"/datos

paso "3/6 datos de la web cada minuto (sin red)"
install -o root -g root -m 644 "$AQUI/deploy/shield-web.service" /etc/systemd/system/shield-web.service
install -o root -g root -m 644 "$AQUI/deploy/shield-web.timer" /etc/systemd/system/shield-web.timer
systemctl daemon-reload
systemctl start shield-web.service || { journalctl -u shield-web.service -n 20 --no-pager -o cat; fallo "shield-web no pudo escribir los datos"; }
systemctl enable --now shield-web.timer >/dev/null 2>&1
JSON=$WEB/datos/shield.json
[ -f "$JSON" ] || fallo "no se ha escrito $JSON"
stat -c '  %U:%G %a %n' "$JSON"
python3 -I -c '
import json, sys
d = json.load(open(sys.argv[1]))
w = d["watcher"]
print("  %d acciones, %d puntos de datos, ultimo bloque %s" % (len(d["stocks"]), w["samples"], w["lastBlock"]))
' "$JSON" || fallo "$JSON no es un JSON valido"

paso "4/6 Caddy"
CONTENIDO=$(awk -v ini="$INICIO" -v fin="$FIN" '$0 == ini {s = 1; next} $0 == fin {s = 0; next} !s' "$CADDYFILE")
# awk lee todo (con pipefail, un grep -q que corta antes podria dar un falso negativo)
if printf '%s\n' "$CONTENIDO" | awk -v s="$SITIO" '!/^[[:space:]]*#/ && index($0, s) {f = 1} END {exit !f}'; then
  fallo "el Caddyfile ya tiene un bloque de $SITIO que no es de este script: revisalo a mano"
fi
NUEVO=$(mktemp /tmp/Caddyfile.shield.XXXXXX)
{
  printf '%s\n\n%s\n' "$CONTENIDO" "$INICIO"
  cat "$AQUI/deploy/shield.caddy"
  printf '%s\n' "$FIN"
} > "$NUEVO"
if ! caddy validate --config "$NUEVO" --adapter caddyfile > /tmp/caddy-validate.log 2>&1; then
  tail -5 /tmp/caddy-validate.log | sed 's/^/  /'
  rm -f "$NUEVO"
  fallo "Caddy no valida la configuracion nueva; no he tocado $CADDYFILE"
fi
COPIA=/root/Caddyfile.antes-shield.$(date +%Y%m%d%H%M%S)
cp -p "$CADDYFILE" "$COPIA"
cat "$NUEVO" > "$CADDYFILE"
rm -f "$NUEVO"
if ! systemctl reload caddy; then
  cp -p "$COPIA" "$CADDYFILE"
  systemctl reload caddy || true
  fallo "Caddy no acepto la recarga; he dejado el Caddyfile como estaba ($COPIA)"
fi
echo "  bloque de $SITIO puesto (sustituye al anterior si lo habia); copia del Caddyfile anterior en $COPIA"

paso "5/6 comprobaciones por HTTPS"
if [ -z "$DNS_OK" ]; then
  echo "  Pendiente del DNS. Cuando resuelva, compruebalo con:"
  echo "  curl -s -o /dev/null -w '%{http_code}\\n' https://$SITIO/"
else
  CODIGO=000
  for _ in $(seq 1 30); do
    CODIGO=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/" || true)
    [ "$CODIGO" = 200 ] && break
    sleep 3
  done
  echo "  pagina:            $CODIGO (debe ser 200)"
  echo "  datos:             $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/datos/shield.json") (debe ser 200)"
  echo "  .env:              $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/.env") (debe ser 404)"
  echo "  listado de datos/: $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$SITIO/datos/") (debe ser 404)"
  if curl -sI --max-time 10 "https://$SITIO/" | awk 'tolower($0) ~ /^content-security-policy:/ {f = 1} END {exit !f}'; then
    echo "  cabeceras de seguridad: bien"
  else
    echo "  AVISO: no veo la cabecera Content-Security-Policy"
  fi
  [ "$CODIGO" = 200 ] || echo "  AVISO: la pagina aun no responde 200; Caddy puede tardar un minuto en sacar el certificado"
fi

paso "6/6 aislamiento"
if sudo -u caddy test -x /srv/shield 2>/dev/null; then echo "  AVISO: Caddy puede entrar en /srv/shield"; else echo "  bien: Caddy no puede entrar en /srv/shield (ni en la base ni en la configuracion)"; fi
if sudo -u "$USR" test -r "$WEB/index.html" 2>/dev/null; then echo "  AVISO: $USR puede leer la pagina"; else echo "  bien: $USR no puede tocar la pagina; solo escribe datos/ desde su servicio"; fi

paso "Hecho: https://$SITIO"
systemctl list-timers shield-web.timer --no-pager 2>/dev/null | sed -n '1,2s/^/  /p' || true

#!/usr/bin/env bash
# Instala o actualiza Shield en el VPS, aislado del resto de proyectos.
#
# Uso, como root, con el paquete extraido en una carpeta de root:
#   bash /root/shield-v0.8.0/deploy/instalar.sh
#
# Que hace:
#   1. Crea el usuario de sistema `shield`, sin contrasena, sin shell de acceso y sin grupos extra.
#   2. Crea /srv/shield (root:shield 750) con home, src, bin, config y data.
#   3. Copia el codigo a /srv/shield/src (conserva target/ para compilar mas rapido).
#   4. Instala Rust solo para `shield`, en /srv/shield/home (si no esta ya).
#   5. Compila y pasa las pruebas como `shield`.
#   6. Instala el binario en /srv/shield/bin (de root: `shield` no puede cambiarlo).
#   7. Instala Node.js 24 solo para Shield, en /srv/shield/node, comprobando su SHA-256.
#   8. Prueba e instala el agente de NEAR Intents en /srv/shield/agente (de root) y su orden
#      /srv/shield/bin/shield-agente. Su clave y su concesion no las ve el vigia ni la web.
#   9. Pide la URL de BSC si falta y comprueba los contratos con `shield estado`.
#  10. Instala y arranca el servicio shield-vigia y comprueba lo que ve.
#  11. Instala el servicio shield-defensa (defensa automatica). Arranca en modo simulacion: calcula
#      y avisa, no paga, hasta que se pase a real con `shield-agente modo real`.
# Al volver a ejecutarlo (una version nueva) conserva config/ y data/.
# No modifica nada de otros usuarios, carpetas ni servicios.
set -euo pipefail
umask 027
trap 'printf "\nFALLO en la linea %s de instalar.sh\n" "$LINENO" >&2' ERR

AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# los comandos como `shield` no pueden entrar en la carpeta de root
cd /
RAIZ=/srv/shield
USR=shield
UNIT=shield-vigia.service
ENVF=$RAIZ/config/shield.env

paso() { printf '\n== %s\n' "$*"; }
fallo() { printf '\nFALLO: %s\n' "$*" >&2; exit 1; }
carpeta() { # dueno grupo modo ruta
  mkdir -p "$4"
  chown "$1:$2" "$4"
  chmod "$3" "$4"
}
como() { sudo -u "$USR" -H "$@"; }

[ "$(id -u)" -eq 0 ] || fallo "ejecutalo como root"
[ -f "$AQUI/Cargo.toml" ] && [ -f "$AQUI/deploy/$UNIT" ] || fallo "no encuentro el paquete en $AQUI"
case "$AQUI/" in "$RAIZ"/*) fallo "ejecutalo desde la copia de root (por ejemplo /root/shield-v0.8.0), no desde $RAIZ" ;; esac
[ "$(uname -m)" = x86_64 ] || fallo "este instalador es para x86_64"
NODE=$RAIZ/node
AENV=$RAIZ/config/agente.env
CENV=$RAIZ/config/copiloto.env
for c in systemctl journalctl curl tar xz sha256sum sudo useradd getent; do command -v "$c" >/dev/null || fallo "falta $c"; done
VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' "$AQUI/Cargo.toml" | head -1)
echo "Shield $VERSION desde $AQUI"

paso "1/11 usuario $USR"
if id "$USR" >/dev/null 2>&1; then
  echo "ya existe: $(id "$USR")"
else
  carpeta root root 755 "$RAIZ"
  useradd --system --user-group --home-dir "$RAIZ/home" --create-home --shell /usr/sbin/nologin "$USR"
  echo "creado: $(id "$USR")"
fi
[ "$(id -u "$USR")" -ne 0 ] || fallo "el usuario $USR tiene UID 0"
[ "$(id -nG "$USR")" = "$USR" ] || fallo "el usuario $USR esta en otros grupos: $(id -nG "$USR")"
MIEMBROS=$(getent group "$USR" | cut -d: -f4)
[ -z "$MIEMBROS" ] || fallo "el grupo $USR tiene otros miembros: $MIEMBROS"

paso "2/11 carpetas y permisos"
carpeta root "$USR" 750 "$RAIZ"
carpeta "$USR" "$USR" 700 "$RAIZ/home"
carpeta "$USR" "$USR" 750 "$RAIZ/src"
carpeta root "$USR" 750 "$RAIZ/bin"
carpeta root "$USR" 750 "$RAIZ/config"
carpeta "$USR" "$USR" 700 "$RAIZ/data"
stat -c '  %U:%G %a %n' "$RAIZ" "$RAIZ"/home "$RAIZ"/src "$RAIZ"/bin "$RAIZ"/config "$RAIZ"/data

paso "3/11 codigo"
como find "$RAIZ/src" -mindepth 1 -maxdepth 1 ! -name target -exec rm -rf {} +
tar -C "$AQUI" --exclude=./target --exclude='*.db' --exclude='*.env' --exclude=./contracts/node_modules --exclude=./contracts/vendor --exclude=./contracts/artifacts --exclude=./contracts/cache --exclude=./agente/node_modules -cf - . | como tar -C "$RAIZ/src" --no-overwrite-dir -xf -
carpeta "$USR" "$USR" 750 "$RAIZ/src"
echo "  $(como find "$RAIZ/src" -path "$RAIZ/src/target" -prune -o -type f -print | wc -l) ficheros en $RAIZ/src"

paso "4/11 Rust solo para $USR"
if como test -x "$RAIZ/home/.cargo/bin/cargo"; then
  echo "  ya instalado"
else
  como bash -c 'set -eo pipefail; cd ~; curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable --no-modify-path' 2>&1 | tail -3 | sed 's/^/  /'
  como test -x "$RAIZ/home/.cargo/bin/cargo" || fallo "no se pudo instalar Rust para $USR"
fi
como bash -c '. ~/.cargo/env && rustc --version && cargo --version' | sed 's/^/  /'

paso "5/11 compilar y probar (la primera vez, de 10 a 20 minutos)"
NUCLEOS=$(nproc)
J=$(( NUCLEOS < 4 ? NUCLEOS : 4 ))
como bash -c "set -uo pipefail; . ~/.cargo/env; cd $RAIZ/src
  nice -n 10 cargo build --release --locked -j $J > build.log 2>&1 || { tail -40 build.log; exit 1; }
  tail -1 build.log
  nice -n 10 cargo test --release --locked -j $J > test.log 2>&1 || { tail -40 test.log; exit 1; }
  grep 'test result' test.log" | sed 's/^/  /'

paso "6/11 binario"
install -o root -g "$USR" -m 750 "$RAIZ/src/target/release/shield" "$RAIZ/bin/shield"
echo "  $("$RAIZ/bin/shield" --version) en $RAIZ/bin/shield"

paso "7/11 Node.js 24 solo para Shield"
if [ -x "$NODE/bin/node" ] && "$NODE/bin/node" --version | grep -q '^v24\.'; then
  echo "  ya instalado"
else
  TMPN=$(mktemp -d)
  BASE=https://nodejs.org/dist/latest-v24.x
  curl --proto '=https' --tlsv1.2 -sSf "$BASE/SHASUMS256.txt" -o "$TMPN/SHASUMS256.txt"
  F=$(awk '$2 ~ /^node-v24\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz$/ {print $2}' "$TMPN/SHASUMS256.txt" | sed -n 1p)
  [ -n "$F" ] || fallo "no encuentro Node 24 para linux-x64 en nodejs.org"
  curl --proto '=https' --tlsv1.2 -sSf "$BASE/$F" -o "$TMPN/$F"
  (cd "$TMPN" && awk -v f="$F" '$2 == f' SHASUMS256.txt | sha256sum -c --quiet -) || fallo "la suma SHA-256 de $F no coincide"
  mkdir "$TMPN/x"
  tar -C "$TMPN/x" -xJf "$TMPN/$F" --strip-components=1 --no-same-owner
  rm -rf "$NODE"
  mv "$TMPN/x" "$NODE"
  rm -rf "$TMPN"
  echo "  $F: SHA-256 comprobada"
fi
chown -R root:"$USR" "$NODE"
chmod -R u+rwX,g+rX,g-w,o-rwx "$NODE"
echo "  $("$NODE/bin/node" --version) en $NODE (de root: $USR puede usarlo, no cambiarlo)"

paso "8/11 agente de NEAR Intents"
como bash -c "set -uo pipefail; export PATH=$NODE/bin:\$PATH; cd $RAIZ/src/agente
  npm ci --ignore-scripts --no-audit --no-fund > npm.log 2>&1 || { tail -30 npm.log; exit 1; }
  npm test > test-agente.log 2>&1 || { tail -60 test-agente.log; exit 1; }
  grep -E '(tests|pass|fail) [0-9]+$' test-agente.log
  npm prune --omit=dev --ignore-scripts --no-audit --no-fund >> npm.log 2>&1 || { tail -30 npm.log; exit 1; }" | sed 's/^/  /'
rm -rf "$RAIZ/agente.nuevo"
mkdir "$RAIZ/agente.nuevo"
cp -a "$RAIZ/src/agente/package.json" "$RAIZ/src/agente/src" "$RAIZ/src/agente/contratos" "$RAIZ/src/agente/node_modules" "$RAIZ/agente.nuevo/"
chown -R root:"$USR" "$RAIZ/agente.nuevo"
chmod -R u+rwX,g+rX,g-w,o-rwx "$RAIZ/agente.nuevo"
rm -rf "$RAIZ/agente"
mv "$RAIZ/agente.nuevo" "$RAIZ/agente"
cat > "$RAIZ/bin/shield-agente" <<EOF
#!/bin/sh
# El agente de Shield en NEAR Intents. Uso: sudo -u $USR $RAIZ/bin/shield-agente ayuda
cd "$RAIZ/data/agente" 2>/dev/null || cd /
exec "$NODE/bin/node" "$RAIZ/agente/src/cli.mjs" "\$@"
EOF
chown root:"$USR" "$RAIZ/bin/shield-agente"
chmod 750 "$RAIZ/bin/shield-agente"
carpeta "$USR" "$USR" 700 "$RAIZ/data/agente"
# la orden instalada tiene que arrancar (carga todos sus modulos y contratos)
como "$RAIZ/bin/shield-agente" ayuda >/dev/null 2>"$RAIZ/src/agente/arranque.log" || { sed 's/^/  /' "$RAIZ/src/agente/arranque.log" | tail -20; fallo "el agente instalado no arranca"; }
stat -c '  %U:%G %a %n' "$RAIZ/agente" "$RAIZ/bin/shield-agente" "$RAIZ/data/agente"
if [ -f "$AENV" ]; then
  chown root:"$USR" "$AENV"
  chmod 640 "$AENV"
fi
if [ -f "$AENV" ] && grep -q '^NEAR_INTENTS_AGENT_API_KEY=.' "$AENV"; then
  como "$RAIZ/bin/shield-agente" red 2>&1 | sed 's/^/  /' || echo "  AVISO: el agente no puede hablar con la Agent API ahora; el vigia se instala igual."
else
  echo "  Falta la clave de la Agent API en $AENV: el agente queda instalado pero sin usar."
fi
# copiloto de riesgo: clave de NEAR AI Cloud (opcional; se escribe sin verse y no sale de este fichero)
if ! { [ -f "$CENV" ] && grep -q '^NEAR_AI_API_KEY=.' "$CENV"; } && [ -t 0 ]; then
  read -rsp "  Clave de NEAR AI Cloud para el copiloto (no se ve al escribir; Enter para dejarlo sin copiloto): " CLAVE_IA
  echo
  if [ -n "$CLAVE_IA" ]; then
    [[ "$CLAVE_IA" =~ ^[^[:space:]]+$ ]] || fallo "la clave no puede llevar espacios"
    install -o root -g "$USR" -m 640 /dev/null "$CENV"
    printf 'NEAR_AI_API_KEY=%s\n' "$CLAVE_IA" > "$CENV"
    echo "  guardada en $CENV (root:$USR 640)"
  fi
  unset CLAVE_IA
fi
if [ -f "$CENV" ] && grep -q '^NEAR_AI_API_KEY=.' "$CENV"; then
  chown root:"$USR" "$CENV"
  chmod 640 "$CENV"
  como "$RAIZ/bin/shield-agente" copiloto-tee 2>&1 | sed 's/^/  /' || echo "  AVISO: no se ha podido comprobar el TEE del copiloto ahora; el resto se instala igual."
else
  echo "  Sin clave de NEAR AI en $CENV: el copiloto queda instalado pero sin usar."
fi

paso "9/11 configuracion y comprobacion de los contratos"
[ -f "$ENVF" ] || : > "$ENVF"
chown root:"$USR" "$ENVF"
chmod 640 "$ENVF"
if ! grep -Eq '^BSC_RPC_URL=https?://.' "$ENVF"; then
  read -rsp "  URL de BSC solo para Shield (no se ve al escribir): " URL
  echo
  [[ "$URL" =~ ^https?://[^[:space:]]+$ ]] || fallo "la URL debe empezar por https:// y no llevar espacios"
  printf 'BSC_RPC_URL=%s\n' "$URL" >> "$ENVF"
  unset URL
  echo "  guardada en $ENVF (root:$USR 640)"
else
  echo "  BSC_RPC_URL ya esta en $ENVF"
fi
echo
como "$RAIZ/bin/shield" --env "$ENVF" estado || fallo "'shield estado' no pasa: el servicio no se instala. Mandame esta salida."

paso "10/11 servicio $UNIT"
if systemctl is-enabled --quiet sentinel-lista.service 2>/dev/null; then
  echo "  AVISO: sentinel-lista.service (v1.13.0 del motor) esta activo; Shield lo sustituye."
  echo "  Para quitarlo: systemctl disable --now sentinel-lista.service"
fi
install -o root -g root -m 644 "$AQUI/deploy/$UNIT" "/etc/systemd/system/$UNIT"
systemctl daemon-reload
systemctl enable "$UNIT" >/dev/null 2>&1
T0=$(date +%s)
systemctl restart "$UNIT"
VISTA=""
for _ in $(seq 1 30); do
  if journalctl -u "$UNIT" --since "@$T0" -o cat --no-pager | grep -c "vigia de Lista: 1 fotos" >/dev/null; then
    VISTA=si
    break
  fi
  sleep 2
done
journalctl -u "$UNIT" --since "@$T0" -o cat --no-pager | tail -12 | sed 's/^/  /'
systemctl is-active --quiet "$UNIT" || fallo "el servicio no esta en marcha"
[ -n "$VISTA" ] || fallo "el servicio arranco pero no ha guardado la primera foto en 60 s"
PID=$(systemctl show -p MainPID --value "$UNIT")
echo
echo "  Lo que ve el servicio en /srv:        $(ls /proc/"$PID"/root/srv | tr '\n' ' ')"
echo "  Lo que ve el servicio en /srv/shield: $(ls /proc/"$PID"/root/srv/shield | tr '\n' ' ')"
if [ -e "/proc/$PID/root$AENV" ]; then
  if [ "$(stat -c '%a %s' "/proc/$PID/root$AENV")" = "0 0" ]; then
    echo "  La clave del agente, vista desde el servicio: tapada (vacia y sin permisos)"
  else
    echo "  AVISO: el servicio ve $AENV"
  fi
fi
if [ -e "/proc/$PID/root$CENV" ]; then
  if [ "$(stat -c '%a %s' "/proc/$PID/root$CENV")" = "0 0" ]; then
    echo "  La clave del copiloto, vista desde el servicio: tapada (vacia y sin permisos)"
  else
    echo "  AVISO: el servicio ve $CENV"
  fi
fi

paso "11/11 servicio shield-defensa.service (defensa automatica)"
UDEF=shield-defensa.service
install -o root -g root -m 644 "$AQUI/deploy/$UDEF" "/etc/systemd/system/$UDEF"
systemctl daemon-reload
if [ -f "$AENV" ] && grep -q '^NEAR_INTENTS_AGENT_API_KEY=.' "$AENV" && [ -f "$RAIZ/data/agente/agente.json" ]; then
  systemctl enable "$UDEF" >/dev/null 2>&1
  T1=$(date +%s)
  systemctl restart "$UDEF"
  for _ in $(seq 1 30); do
    journalctl -u "$UDEF" --since "@$T1" -o cat --no-pager | grep -c "Defensa automatica de Shield" >/dev/null && break
    sleep 2
  done
  journalctl -u "$UDEF" --since "@$T1" -o cat --no-pager | tail -6 | sed 's/^/  /'
  if systemctl is-active --quiet "$UDEF"; then
    echo "  En marcha. $(como "$RAIZ/bin/shield-agente" modo)"
    PIDD=$(systemctl show -p MainPID --value "$UDEF")
    echo "  Lo que ve en /srv:        $(ls /proc/"$PIDD"/root/srv | tr '\n' ' ')"
    echo "  Lo que ve en /srv/shield: $(ls /proc/"$PIDD"/root/srv/shield | tr '\n' ' ')"
  else
    echo "  AVISO: el servicio de defensa no esta en marcha: journalctl -u $UDEF -n 50"
  fi
else
  systemctl disable --now "$UDEF" >/dev/null 2>&1 || true
  echo "  Instalado pero parado: falta la clave de la Agent API o el agente (shield-agente crear)."
fi

paso "Aislamiento"
for d in /srv/* /etc/sentinel /root /home/*; do
  [ -e "$d" ] || continue
  [ "$d" = "$RAIZ" ] && continue
  if como test -r "$d" 2>/dev/null && como test -x "$d" 2>/dev/null; then
    echo "  AVISO: $USR puede leer $d (lo permiten los permisos de esa carpeta; el servicio no la ve)"
  else
    echo "  bien: $USR no puede leer $d"
  fi
done
for d in /srv/*; do
  [ -d "$d" ] || continue
  DUENO=$(stat -c %U "$d")
  if [ "$DUENO" = root ] || [ "$DUENO" = "$USR" ]; then continue; fi
  if sudo -u "$DUENO" test -x "$RAIZ" 2>/dev/null; then
    echo "  AVISO: $DUENO puede entrar en $RAIZ"
  else
    echo "  bien: $DUENO no puede entrar en $RAIZ"
  fi
done

paso "Hecho: Shield $VERSION instalado"
cat <<EOF
  Registro en directo:   journalctl -u $UNIT -f
  Resumen de lo grabado: sudo -u $USR $RAIZ/bin/shield informe
  Web publica:           bash $AQUI/deploy/instalar_web.sh
  Agente:                sudo -u $USR $RAIZ/bin/shield-agente ayuda
  Defensa automatica:    journalctl -u shield-defensa.service -f
EOF
if systemctl is-enabled --quiet shield-web.timer 2>/dev/null; then
  systemctl start shield-web.service && echo "  Datos de la web actualizados con esta version."
fi

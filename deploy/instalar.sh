#!/usr/bin/env bash
# Installs or updates Shield on the server, isolated from every other project on it.
#
# Usage, as root, with the package extracted into a folder of root's:
#   bash /root/shield-v0.18.4/deploy/instalar.sh
#
# What it does:
#   1. Creates the system user `shield`, with no password, no login shell and no extra groups.
#   2. Creates /srv/shield (root:shield 750) with home, src, bin, config and data.
#   3. Copies the code to /srv/shield/src (keeps target/ so builds are faster).
#   4. Installs Rust for `shield` only, in /srv/shield/home (if not there yet).
#   5. Builds and runs the tests as `shield`.
#   6. Installs the binary in /srv/shield/bin (owned by root: `shield` cannot change it).
#   7. Installs Node.js 24 for Shield only, in /srv/shield/node, checking its SHA-256.
#   8. Tests and installs the NEAR Intents agent in /srv/shield/agente (owned by root) and its
#      command /srv/shield/bin/shield-agente. Neither the watcher nor the website see its key or grant.
#   9. Asks for the BSC URL if missing and checks the contracts with `shield status`.
#  10. Installs and starts the shield-vigia service (the watcher) and checks what it can see.
#  11. Installs the shield-defensa service (automatic defense). It starts in simulation mode:
#      it computes and logs, and pays nothing until `shield-agente mode live`. Once the enclave defends
#      (deploy/enclave/enclave.sh activate), this one stays stopped and the mirror is updated instead.
# Running it again (a new version) keeps config/ and data/.
# It changes nothing that belongs to other users, folders or services.
set -euo pipefail
umask 027
trap 'printf "\nFAILED at line %s of instalar.sh\n" "$LINENO" >&2' ERR

AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# commands run as `shield` cannot enter root's folder
cd /
RAIZ=/srv/shield
USR=shield
UNIT=shield-vigia.service
ENVF=$RAIZ/config/shield.env

paso() { printf '\n== %s\n' "$*"; }
fallo() { printf '\nFAILED: %s\n' "$*" >&2; exit 1; }
carpeta() { # owner group mode path
  mkdir -p "$4"
  chown "$1:$2" "$4"
  chmod "$3" "$4"
}
como() { sudo -u "$USR" -H "$@"; }

[ "$(id -u)" -eq 0 ] || fallo "run it as root"
[ -f "$AQUI/Cargo.toml" ] && [ -f "$AQUI/deploy/$UNIT" ] || fallo "cannot find the package in $AQUI"
case "$AQUI/" in "$RAIZ"/*) fallo "run it from root's copy (for example /root/shield-v0.18.4), not from $RAIZ" ;; esac
[ "$(uname -m)" = x86_64 ] || fallo "this installer is for x86_64"
NODE=$RAIZ/node
AENV=$RAIZ/config/agente.env
CENV=$RAIZ/config/copiloto.env
for c in systemctl journalctl curl tar xz sha256sum sudo useradd getent; do command -v "$c" >/dev/null || fallo "$c is missing"; done
VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' "$AQUI/Cargo.toml" | head -1)
echo "Shield $VERSION from $AQUI"

paso "1/11 user $USR"
if id "$USR" >/dev/null 2>&1; then
  echo "already exists: $(id "$USR")"
else
  carpeta root root 755 "$RAIZ"
  useradd --system --user-group --home-dir "$RAIZ/home" --create-home --shell /usr/sbin/nologin "$USR"
  echo "created: $(id "$USR")"
fi
[ "$(id -u "$USR")" -ne 0 ] || fallo "user $USR has UID 0"
[ "$(id -nG "$USR")" = "$USR" ] || fallo "user $USR is in other groups: $(id -nG "$USR")"
MIEMBROS=$(getent group "$USR" | cut -d: -f4)
[ -z "$MIEMBROS" ] || fallo "group $USR has other members: $MIEMBROS"

paso "2/11 folders and permissions"
carpeta root "$USR" 750 "$RAIZ"
carpeta "$USR" "$USR" 700 "$RAIZ/home"
carpeta "$USR" "$USR" 750 "$RAIZ/src"
carpeta root "$USR" 750 "$RAIZ/bin"
carpeta root "$USR" 750 "$RAIZ/config"
carpeta "$USR" "$USR" 700 "$RAIZ/data"
# the radar's cover list (every bStock borrower), written by the radar, read by the defense
carpeta "$USR" "$USR" 700 "$RAIZ/data/compartido"
stat -c '  %U:%G %a %n' "$RAIZ" "$RAIZ"/home "$RAIZ"/src "$RAIZ"/bin "$RAIZ"/config "$RAIZ"/data "$RAIZ"/data/compartido

paso "3/11 code"
como find "$RAIZ/src" -mindepth 1 -maxdepth 1 ! -name target -exec rm -rf {} +
tar -C "$AQUI" --exclude=./target --exclude=./puerta/target --exclude=./puerta/banco/nym --exclude=./puerta/banco/target --exclude='*.db' --exclude='*.env' --exclude=./contracts/node_modules --exclude=./contracts/vendor --exclude=./contracts/artifacts --exclude=./contracts/cache --exclude=./agente/node_modules -cf - . | como tar -C "$RAIZ/src" --no-overwrite-dir -xf -
carpeta "$USR" "$USR" 750 "$RAIZ/src"
echo "  $(como find "$RAIZ/src" -path "$RAIZ/src/target" -prune -o -type f -print | wc -l) files in $RAIZ/src"

paso "4/11 Rust for $USR only"
if como test -x "$RAIZ/home/.cargo/bin/cargo"; then
  echo "  already installed"
else
  como bash -c 'set -eo pipefail; cd ~; curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable --no-modify-path' 2>&1 | tail -3 | sed 's/^/  /'
  como test -x "$RAIZ/home/.cargo/bin/cargo" || fallo "could not install Rust for $USR"
fi
como bash -c '. ~/.cargo/env && rustc --version && cargo --version' | sed 's/^/  /'

paso "5/11 build and test (the first time, 10 to 20 minutes)"
NUCLEOS=$(nproc)
J=$(( NUCLEOS < 4 ? NUCLEOS : 4 ))
como bash -c "set -uo pipefail; . ~/.cargo/env; cd $RAIZ/src
  nice -n 10 cargo build --release --locked -j $J > build.log 2>&1 || { tail -40 build.log; exit 1; }
  tail -1 build.log
  nice -n 10 cargo test --release --locked -j $J > test.log 2>&1 || { tail -40 test.log; exit 1; }
  grep 'test result' test.log" | sed 's/^/  /'

paso "6/11 binary"
install -o root -g "$USR" -m 750 "$RAIZ/src/target/release/shield" "$RAIZ/bin/shield"
echo "  $("$RAIZ/bin/shield" --version) at $RAIZ/bin/shield"

paso "7/11 Node.js 24 for Shield only"
if [ -x "$NODE/bin/node" ] && "$NODE/bin/node" --version | grep -q '^v24\.'; then
  echo "  already installed"
else
  TMPN=$(mktemp -d)
  BASE=https://nodejs.org/dist/latest-v24.x
  curl --proto '=https' --tlsv1.2 -sSf "$BASE/SHASUMS256.txt" -o "$TMPN/SHASUMS256.txt"
  F=$(awk '$2 ~ /^node-v24\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz$/ {print $2}' "$TMPN/SHASUMS256.txt" | sed -n 1p)
  [ -n "$F" ] || fallo "cannot find Node 24 for linux-x64 on nodejs.org"
  curl --proto '=https' --tlsv1.2 -sSf "$BASE/$F" -o "$TMPN/$F"
  (cd "$TMPN" && awk -v f="$F" '$2 == f' SHASUMS256.txt | sha256sum -c --quiet -) || fallo "the SHA-256 of $F does not match"
  mkdir "$TMPN/x"
  tar -C "$TMPN/x" -xJf "$TMPN/$F" --strip-components=1 --no-same-owner
  rm -rf "$NODE"
  mv "$TMPN/x" "$NODE"
  rm -rf "$TMPN"
  echo "  $F: SHA-256 checked"
fi
chown -R root:"$USR" "$NODE"
chmod -R u+rwX,g+rX,g-w,o-rwx "$NODE"
echo "  $("$NODE/bin/node" --version) at $NODE (owned by root: $USR can use it, not change it)"

paso "8/11 NEAR Intents agent"
como bash -c "set -uo pipefail; export PATH=$NODE/bin:\$PATH; cd $RAIZ/src/agente
  npm ci --ignore-scripts --no-audit --no-fund > npm.log 2>&1 || { tail -30 npm.log; exit 1; }
  npm test > test-agente.log 2>&1 || { tail -60 test-agente.log; exit 1; }
  grep -E '(tests|pass|fail) [0-9]+$' test-agente.log
  npm prune --omit=dev --ignore-scripts --no-audit --no-fund >> npm.log 2>&1 || { tail -30 npm.log; exit 1; }" | sed 's/^/  /'
rm -rf "$RAIZ/agente.nuevo"
mkdir "$RAIZ/agente.nuevo"
cp -a "$RAIZ/src/agente/package.json" "$RAIZ/src/agente/src" "$RAIZ/src/agente/contratos" "$RAIZ/src/agente/node_modules" "$RAIZ/src/puerta/flujos.json" "$RAIZ/agente.nuevo/"
chown -R root:"$USR" "$RAIZ/agente.nuevo"
chmod -R u+rwX,g+rX,g-w,o-rwx "$RAIZ/agente.nuevo"
rm -rf "$RAIZ/agente"
mv "$RAIZ/agente.nuevo" "$RAIZ/agente"
cat > "$RAIZ/bin/shield-agente" <<EOF
#!/bin/sh
# Shield's agent on NEAR Intents. Usage: sudo -u $USR $RAIZ/bin/shield-agente help
cd "$RAIZ/data/agente" 2>/dev/null || cd /
exec "$NODE/bin/node" "$RAIZ/agente/src/cli.mjs" "\$@"
EOF
chown root:"$USR" "$RAIZ/bin/shield-agente"
chmod 750 "$RAIZ/bin/shield-agente"
carpeta "$USR" "$USR" 700 "$RAIZ/data/agente"
# the installed command must start (it loads all its modules and contracts)
como "$RAIZ/bin/shield-agente" help >/dev/null 2>"$RAIZ/src/agente/arranque.log" || { sed 's/^/  /' "$RAIZ/src/agente/arranque.log" | tail -20; fallo "the installed agent does not start"; }
stat -c '  %U:%G %a %n' "$RAIZ/agente" "$RAIZ/bin/shield-agente" "$RAIZ/data/agente"
if [ -f "$AENV" ]; then
  chown root:"$USR" "$AENV"
  chmod 640 "$AENV"
fi
if [ -f "$AENV" ] && grep -q '^NEAR_INTENTS_AGENT_API_KEY=.' "$AENV"; then
  como "$RAIZ/bin/shield-agente" network 2>&1 | sed 's/^/  /' || echo "  WARNING: the agent cannot reach the Agent API right now; the watcher is installed anyway."
else
  echo "  No Agent API key in $AENV: the agent is installed but unused."
fi
# risk copilot: NEAR AI Cloud key (optional; typed without echo and kept only in this file)
if ! { [ -f "$CENV" ] && grep -q '^NEAR_AI_API_KEY=.' "$CENV"; } && [ -t 0 ]; then
  read -rsp "  NEAR AI Cloud key for the copilot (hidden while typing; Enter to skip the copilot): " CLAVE_IA
  echo
  if [ -n "$CLAVE_IA" ]; then
    [[ "$CLAVE_IA" =~ ^[^[:space:]]+$ ]] || fallo "the key cannot contain spaces"
    install -o root -g "$USR" -m 640 /dev/null "$CENV"
    printf 'NEAR_AI_API_KEY=%s\n' "$CLAVE_IA" > "$CENV"
    echo "  saved in $CENV (root:$USR 640)"
  fi
  unset CLAVE_IA
fi
if [ -f "$CENV" ] && grep -q '^NEAR_AI_API_KEY=.' "$CENV"; then
  chown root:"$USR" "$CENV"
  chmod 640 "$CENV"
  como "$RAIZ/bin/shield-agente" copilot-tee 2>&1 | sed 's/^/  /' || echo "  WARNING: the copilot's TEE could not be checked right now; everything else is installed anyway."
else
  echo "  No NEAR AI key in $CENV: the copilot is installed but unused."
fi

paso "9/11 configuration and contract checks"
[ -f "$ENVF" ] || : > "$ENVF"
chown root:"$USR" "$ENVF"
chmod 640 "$ENVF"
if ! grep -Eq '^BSC_RPC_URL=https?://.' "$ENVF"; then
  read -rsp "  BSC URL for Shield only (hidden while typing): " URL
  echo
  [[ "$URL" =~ ^https?://[^[:space:]]+$ ]] || fallo "the URL must start with https:// and contain no spaces"
  printf 'BSC_RPC_URL=%s\n' "$URL" >> "$ENVF"
  unset URL
  echo "  saved in $ENVF (root:$USR 640)"
else
  echo "  BSC_RPC_URL is already in $ENVF"
fi
echo
como "$RAIZ/bin/shield" --env "$ENVF" status || fallo "'shield status' does not pass: the service is not installed. Send me this output."

paso "10/11 service $UNIT (the watcher)"
if systemctl is-enabled --quiet sentinel-lista.service 2>/dev/null; then
  echo "  WARNING: sentinel-lista.service (engine v1.13.0) is active; Shield replaces it."
  echo "  To remove it: systemctl disable --now sentinel-lista.service"
fi
install -o root -g root -m 644 "$AQUI/deploy/$UNIT" "/etc/systemd/system/$UNIT"
systemctl daemon-reload
systemctl enable "$UNIT" >/dev/null 2>&1
T0=$(date +%s)
systemctl restart "$UNIT"
VISTA=""
for _ in $(seq 1 30); do
  if journalctl -u "$UNIT" --since "@$T0" -o cat --no-pager | grep -c "Lista watcher: 1 snapshots" >/dev/null; then
    VISTA=yes
    break
  fi
  sleep 2
done
journalctl -u "$UNIT" --since "@$T0" -o cat --no-pager | tail -12 | sed 's/^/  /'
systemctl is-active --quiet "$UNIT" || fallo "the service is not running"
[ -n "$VISTA" ] || fallo "the service started but has not stored its first snapshot in 60 s"
PID=$(systemctl show -p MainPID --value "$UNIT")
echo
echo "  What the service sees in /srv:        $(ls /proc/"$PID"/root/srv | tr '\n' ' ')"
echo "  What the service sees in /srv/shield: $(ls /proc/"$PID"/root/srv/shield | tr '\n' ' ')"
if [ -e "/proc/$PID/root$AENV" ]; then
  if [ "$(stat -c '%a %s' "/proc/$PID/root$AENV")" = "0 0" ]; then
    echo "  The agent's key, as the service sees it: masked (empty, no permissions)"
  else
    echo "  WARNING: the service can see $AENV"
  fi
fi
if [ -e "/proc/$PID/root$CENV" ]; then
  if [ "$(stat -c '%a %s' "/proc/$PID/root$CENV")" = "0 0" ]; then
    echo "  The copilot's key, as the service sees it: masked (empty, no permissions)"
  else
    echo "  WARNING: the service can see $CENV"
  fi
fi

paso "11/11 service shield-defensa.service (automatic defense)"
UDEF=shield-defensa.service
install -o root -g root -m 644 "$AQUI/deploy/$UDEF" "/etc/systemd/system/$UDEF"
systemctl daemon-reload
if [ -f "$RAIZ/config/enclave-activo" ]; then
  # the enclave defends: a second defense here would pay twice for the same loan
  systemctl disable --now "$UDEF" >/dev/null 2>&1 || true
  install -o root -g root -m 644 "$AQUI/deploy/shield-espejo.service" /etc/systemd/system/shield-espejo.service
  install -o root -g root -m 644 "$AQUI/deploy/shield-espejo.timer" /etc/systemd/system/shield-espejo.timer
  systemctl daemon-reload
  systemctl enable --now shield-espejo.timer >/dev/null 2>&1
  echo "  Stopped here: the enclave defends ($(sed -n 's/^SHIELD_ENCLAVE_URL=//p' "$RAIZ/config/enclave-activo")). Its mirror: $(systemctl is-active shield-espejo.timer || true)"
elif [ -f "$AENV" ] && grep -q '^NEAR_INTENTS_AGENT_API_KEY=.' "$AENV" && [ -f "$RAIZ/data/agente/agente.json" ]; then
  systemctl enable "$UDEF" >/dev/null 2>&1
  T1=$(date +%s)
  systemctl restart "$UDEF"
  for _ in $(seq 1 30); do
    journalctl -u "$UDEF" --since "@$T1" -o cat --no-pager | grep -c "Shield automatic defense" >/dev/null && break
    sleep 2
  done
  journalctl -u "$UDEF" --since "@$T1" -o cat --no-pager | tail -6 | sed 's/^/  /'
  if systemctl is-active --quiet "$UDEF"; then
    echo "  Running. $(como "$RAIZ/bin/shield-agente" mode)"
    PIDD=$(systemctl show -p MainPID --value "$UDEF")
    echo "  What it sees in /srv:        $(ls /proc/"$PIDD"/root/srv | tr '\n' ' ')"
    echo "  What it sees in /srv/shield: $(ls /proc/"$PIDD"/root/srv/shield | tr '\n' ' ')"
  else
    echo "  WARNING: the defense service is not running: journalctl -u $UDEF -n 50"
  fi
else
  systemctl disable --now "$UDEF" >/dev/null 2>&1 || true
  echo "  Installed but stopped: the Agent API key or the agent is missing (shield-agente create)."
fi

paso "Isolation"
for d in /srv/* /etc/sentinel /root /home/*; do
  [ -e "$d" ] || continue
  [ "$d" = "$RAIZ" ] && continue
  if como test -r "$d" 2>/dev/null && como test -x "$d" 2>/dev/null; then
    echo "  WARNING: $USR can read $d (that folder's permissions allow it; the service cannot see it)"
  else
    echo "  ok: $USR cannot read $d"
  fi
done
for d in /srv/*; do
  [ -d "$d" ] || continue
  DUENO=$(stat -c %U "$d")
  if [ "$DUENO" = root ] || [ "$DUENO" = "$USR" ]; then continue; fi
  if sudo -u "$DUENO" test -x "$RAIZ" 2>/dev/null; then
    echo "  WARNING: $DUENO can enter $RAIZ"
  else
    echo "  ok: $DUENO cannot enter $RAIZ"
  fi
done

paso "Done: Shield $VERSION installed"
cat <<EOF
  Live log:            journalctl -u $UNIT -f
  What was recorded:   sudo -u $USR $RAIZ/bin/shield report
  Public website:      bash $AQUI/deploy/instalar_web.sh
  Agent:               sudo -u $USR $RAIZ/bin/shield-agente help
  Automatic defense:   journalctl -u shield-defensa.service -f
  Enclave:             bash $AQUI/deploy/enclave/enclave.sh
EOF
if systemctl is-enabled --quiet shield-web.timer 2>/dev/null; then
  systemctl start shield-web.service && echo "  Website data refreshed with this version."
fi

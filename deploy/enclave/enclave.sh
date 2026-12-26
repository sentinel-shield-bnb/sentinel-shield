#!/usr/bin/env bash
# Shield's agent in its enclave (Intel TDX, on Phala Cloud), from the server. As root:
#
#   bash /root/shield-v0.18.4/deploy/enclave/enclave.sh deploy
#
#   deploy     creates the machine with this version's image, waits for it, checks what it attests and
#              publishes it on the website, where the owner's phone will compare it. It asks for a Phala
#              Cloud API key (typed without echo, never saved) and, for its contract on Base, some ETH.
#   activate   once the loan is protected in the enclave: stops the defense on this server and starts
#              the mirror that brings the enclave's public and encrypted files to the website
#   fallback   the way back: this server defends again (the owner signs its key and its vaults back)
#   status     what the enclave runs now, against what the website publishes
#   update     moves the machine to this version's image (same disk, same keys)
#   owner 0x.. hands the contract that decides which code the enclave may run to a wallet of yours
#   freeze     gives that contract to nobody: no one can change the enclave's code ever again
#   forget     deletes from this server the keys and seals the enclave has replaced
#   delete     deletes the machine and its disk (take the money out first)
#
# The machine is created with no secret at all: the owner types them on the phone, once the phone has
# checked the enclave, and they travel encrypted for it (web/console.html). Each program this script
# runs sees Node, Shield's public code and what it is given; nothing else on this server.
set -euo pipefail
umask 077
trap 'printf "\nFAILED at line %s of enclave.sh\n" "$LINENO" >&2' ERR

AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd /
RAIZ=/srv/shield
TEE=/srv/shield-tee
APP=$TEE/app
NODE=$RAIZ/node/bin/node
DESPLIEGUE=$RAIZ/agente/src/despliegue.mjs
ACTIVO=$RAIZ/config/enclave-activo
DUENO=$RAIZ/data/agente/dueno.json
REPO=${REPO:-sentinel-shield-bnb/sentinel-shield}
RPC=${SHIELD_BASE_RPC:-https://mainnet.base.org}
KMS=${KMS:-base}
IMAGEN_OS=${IMAGEN_OS:-dstack-0.6.7}
ETH_MINIMO=0.0012
SITIO=https://shield.h10xindex.xyz
VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' "$AQUI/Cargo.toml" | head -1)

paso() { printf '\n== %s\n' "$*"; }
fallo() { printf '\nFAILED: %s\n' "$*" >&2; exit 1; }
campo() { python3 -I -c 'import json,sys
v = json.load(open(sys.argv[1]))
for k in sys.argv[2].split("."): v = (v or {}).get(k)
print("" if v is None else v if isinstance(v, str) else json.dumps(v))' "$1" "$2"; }

[ "$(id -u)" -eq 0 ] || fallo "run it as root"
[ -n "$VERSION" ] || fallo "cannot find the version in $AQUI"
case "$AQUI/" in /srv/*) fallo "run it from root's copy (for example /root/shield-v$VERSION)" ;; esac
for c in systemd-run systemctl curl python3 git flock; do command -v "$c" >/dev/null || fallo "$c is missing"; done
[ -x "$NODE" ] && [ -f "$DESPLIEGUE" ] || fallo "install this version first: bash $AQUI/deploy/instalar.sh"

# a phone drops its connection easily, and these take a while: they go on without the terminal, one at a
# time, and leave what they say in a log that a second call shows
case "${1:-}" in deploy | resume | update)
  install -d -o root -g root -m 700 "$TEE"
  exec 9> "$TEE/cerrojo"
  if ! flock -n 9; then
    echo "It is still running from before. This is what it says (Ctrl+C stops looking; it goes on):"
    exec tail -n 40 -F "$TEE/registro.log"
  fi
  trap '' HUP
  printf '\n---- %s %s\n' "$(date '+%F %T')" "$1" >> "$TEE/registro.log"
  exec > >(tee -a "$TEE/registro.log") 2>&1
  ;;
esac

# the API key and the signing key live in a file in memory while a program needs them
SECRETOS=$(mktemp -d /run/shield-tee.XXXXXX)
trap 'rm -rf "$SECRETOS"' EXIT

NCAJA=0
caja() { # [-p PROPERTY=value]... command...   runs it apart from everything else on this server
  local extra=()
  while [ "${1:-}" = -p ]; do extra+=(-p "$2"); shift 2; done
  NCAJA=$((NCAJA + 1))
  systemd-run --quiet --wait --pipe --collect --unit="shield-tee-$$-$NCAJA-$RANDOM" \
    -p DynamicUser=yes -p SupplementaryGroups=shield -p UMask=0077 \
    -p ProtectSystem=strict -p ProtectHome=yes -p PrivateTmp=yes -p PrivateDevices=yes -p ProtectProc=invisible \
    -p TemporaryFileSystem=/srv:ro -p "BindReadOnlyPaths=$RAIZ/node $RAIZ/agente -$TEE/phala" \
    -p "InaccessiblePaths=-/etc/sentinel -/etc/caddy -/var/www -/opt -/etc/shadow" \
    -p "RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX" -p NoNewPrivileges=yes -p CapabilityBoundingSet= -p RestrictSUIDSGID=yes \
    -p Environment=HOME=/tmp -p Environment=NODE_ENV=production -p "Environment=SHIELD_BASE_RPC=$RPC" \
    "${extra[@]}" "$@"
}
# «_lee» for those that are given something to read: the rest never touch the terminal, which may be gone
despliegue_lee() { caja "$NODE" "$DESPLIEGUE" "$@"; }
despliegue() { despliegue_lee "$@" < /dev/null; }
phala_lee() { caja -p "EnvironmentFile=$SECRETOS/phala.env" -p WorkingDirectory=/tmp "$NODE" "$TEE/phala/phala.mjs" "$@"; }
phala() { phala_lee "$@" < /dev/null; }

pedir_clave_phala() {
  [ -s "$SECRETOS/phala.env" ] && return
  local k=${PHALA_CLOUD_API_KEY:-}
  if [ -z "$k" ]; then
    echo "  Create an API key at https://cloud.phala.com (your workspace > API tokens). It is not saved here."
    read -rsp "  Phala Cloud API key (hidden while typing): " k
    echo
  fi
  [[ "$k" =~ ^[A-Za-z0-9_-]{16,200}$ ]] || fallo "that does not look like an API key"
  { printf 'PHALA_CLOUD_API_KEY=%s\nPHALA_DISABLE_UPDATE_CHECK=1\n' "$k"; [ -z "${PHALA_CLOUD_API_PREFIX:-}" ] || printf 'PHALA_CLOUD_API_PREFIX=%s\n' "$PHALA_CLOUD_API_PREFIX"; } > "$SECRETOS/phala.env"
  if [ -f "$TEE/propietario.json" ]; then printf 'PRIVATE_KEY=%s\n' "$(campo "$TEE/propietario.json" clave)" >> "$SECRETOS/phala.env"; fi
  phala whoami --json > "$SECRETOS/yo.json" 2> "$SECRETOS/yo.err" || { tail -qn 5 "$SECRETOS/yo.err" "$SECRETOS/yo.json"; rm -f "$SECRETOS/phala.env"; fallo "Phala Cloud does not accept that key"; }
  echo "  Phala Cloud accepts the key"
}

# this version's image, by digest, and who built it
buscar_imagen() {
  local c
  while :; do
    c=0
    DIGEST=$(despliegue digest "$REPO" "v$VERSION" 2> "$SECRETOS/digest.err") || c=$?
    [ "$c" != 0 ] || break
    sed 's/^/  /' "$SECRETOS/digest.err"
    case "$c" in
      3) echo "  Make it public, once: https://github.com/$REPO/pkgs/container/${REPO#*/} > Package settings > Change visibility > Public" ;;
      4) echo "  GitHub builds it when a version is published (20 to 40 minutes): https://github.com/$REPO/actions" ;;
      *) fallo "the image cannot be found" ;;
    esac
    [ -t 0 ] || fallo "run this again then"
    read -rp "  Press Enter to look again (Ctrl+C to leave) "
  done
  IMAGEN="ghcr.io/$REPO@$DIGEST"
  echo "  $IMAGEN"
  local p commit mio
  p=$(despliegue provenance "$REPO" "$DIGEST" 2>/dev/null || true)
  commit=$(printf '%s' "$p" | python3 -I -c 'import json,sys
try: print((json.load(sys.stdin) or {}).get("commit") or "")
except Exception: print("")')
  mio=$(git -C /root/sentinel-shield-repo rev-parse -q --verify "v$VERSION^{commit}" 2>/dev/null || true)
  if [ -z "$commit" ]; then echo "  WARNING: GitHub has no signed statement of how it was built (yet): https://github.com/$REPO/attestations"
  elif [ -n "$mio" ] && [ "$commit" != "$mio" ]; then fallo "GitHub built that image from commit $commit, but this server published v$VERSION as $mio"
  else echo "  GitHub signed that it built it from commit ${commit:0:12}${mio:+, the one this server published}"; fi
}

preparar_phala() {
  if [ -f "$TEE/phala/node_modules/phala/package.json" ] && cmp -s "$AQUI/deploy/enclave/phala/package-lock.json" "$TEE/phala/package-lock.json"; then
    echo "  already installed: phala $(campo "$TEE/phala/node_modules/phala/package.json" version)"
  else
    # downloaded by the user shield, without running anything of it, and checked against the lockfile
    local obra=$RAIZ/src/deploy/enclave/phala
    sudo -u shield -H env PATH="$RAIZ/node/bin:$PATH" bash -c "cd '$obra' && npm ci --ignore-scripts --no-audit --no-fund > npm.log 2>&1 || { tail -20 npm.log; exit 1; }" || fallo "Phala's command line could not be downloaded"
    rm -rf "$TEE/phala"
    install -d -o root -g root -m 755 "$TEE/phala"
    cp -a "$obra/package.json" "$obra/package-lock.json" "$obra/phala.mjs" "$obra/node_modules" "$TEE/phala/"
    chown -R root:root "$TEE/phala"
    chmod -R u+rwX,go+rX,go-w "$TEE/phala"
    rm -rf "$obra/node_modules"
    echo "  installed: phala $(campo "$TEE/phala/node_modules/phala/package.json" version), every package checked against the lockfile"
  fi
}

preparar_compose() {
  local h
  h=$(despliegue_lee owner-hash < "$DUENO") || fallo "the owner's passkey cannot be read from $DUENO"
  despliegue_lee compose "$IMAGEN" "$h" < "$AQUI/deploy/enclave/docker-compose.plantilla.yml" > "$SECRETOS/docker-compose.yml"
  install -d -o root -g root -m 755 "$APP"
  install -o root -g root -m 644 "$SECRETOS/docker-compose.yml" "$APP/docker-compose.nuevo.yml"
  echo "  it will take orders from one passkey only: ${h:0:16}…"
}

# the wallet that registers the app on Base and owns its contract until it is handed over
preparar_propietario() {
  if [ ! -f "$TEE/propietario.json" ]; then
    despliegue wallet > "$SECRETOS/w.json"
    install -o root -g root -m 600 "$SECRETOS/w.json" "$TEE/propietario.json"
  fi
  local a
  a=$(campo "$TEE/propietario.json" address)
  echo "  The app's contract on Base says which code may have the enclave's keys. This wallet, made here, registers it:"
  echo
  echo "    $a"
  echo
  echo "  Send it 0.0015 ETH on Base, from any account but the loan's (what is left comes back with «owner»)."
  echo "  Waiting for it (up to an hour)..."
  echo "  It holds $(despliegue wait-balance "$a" "$ETH_MINIMO") ETH"
  sed -i '/^PRIVATE_KEY=/d' "$SECRETOS/phala.env"
  printf 'PRIVATE_KEY=%s\n' "$(campo "$TEE/propietario.json" clave)" >> "$SECRETOS/phala.env"
}

# waits until the machine answers with the compose whose hash is $1 (empty: whatever it runs)
esperar_enclave() {
  local uuid=$1 hash=$2 fin=$((SECONDS + 60 * 60)) dicho=0 ahora
  while :; do
    if [ -z "${ORIGEN:-}" ]; then
      ORIGEN=$(phala cvms get "$uuid" --json 2>/dev/null | despliegue_lee address 2>/dev/null || true)
      [ -z "$ORIGEN" ] || echo "  its address: $ORIGEN"
    fi
    if [ -n "${ORIGEN:-}" ]; then
      ahora=$(curl -s --max-time 25 "$ORIGEN/attestation?nonce=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" 2>/dev/null | python3 -I -c 'import hashlib,json,sys
try: print(hashlib.sha256(json.load(sys.stdin)["compose"].encode()).hexdigest())
except Exception: print("")' || true)
      if [ -n "$ahora" ] && { [ -z "$hash" ] || [ "$ahora" = "$hash" ]; }; then echo "  it answers, and shows its compose"; return 0; fi
    fi
    [ $SECONDS -lt $fin ] || fallo "the enclave has not answered in an hour. See it at https://cloud.phala.com/dashboard, and run «$0 resume» when it is up"
    if [ $((SECONDS - dicho)) -ge 120 ]; then echo "  $(date +%H:%M) still starting..."; dicho=$SECONDS; fi
    sleep "${PAUSA:-20}"
  done
}

# checks the enclave's attestation, pins it and publishes it on the website
medir_y_publicar() {
  local fin=$((SECONDS + 900))
  # Intel's certificates reach the enclave through its door, which may still be opening the mixnet. A
  # certificate that has not come yet is asked for again; an attestation that does not check out is not
  until despliegue measure "$ORIGEN" "$(cat "$AQUI/deploy/enclave/medidas.json")" > "$SECRETOS/medida.json" 2> "$SECRETOS/medida.err"; do
    if [ $SECONDS -ge $fin ] || ! grep -qE "collateral|fetch failed" "$SECRETOS/medida.err"; then
      tail -n 5 "$SECRETOS/medida.err"
      fallo "the enclave's attestation does not check out"
    fi
    sleep "${PAUSA:-20}"
  done
  python3 -I - "$SECRETOS/medida.json" "$APP" "$1" "$RPC" <<'PY'
import json, os, sys
m, dir, contrato, rpc = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3], sys.argv[4]
app = m["app"]
if contrato:
    if app["app_id"] != contrato.lower().removeprefix("0x"):
        sys.exit("the enclave's app id (%s) is not the contract (%s)" % (app["app_id"], contrato))
    app["kms_onchain"] = {"rpc": rpc, "app": contrato.lower()}
def escribir(n, t):
    with open(os.path.join(dir, n), "w") as f: f.write(t)
    os.chmod(os.path.join(dir, n), 0o644)
escribir("tee-app.json", json.dumps(app, indent=2) + "\n")
escribir("app-compose.json", m["compose"])
print("  Intel's signature, this check's own nonce, the boot log and the compose: ok")
print("  compose hash %s\n  TCB %s%s" % (app["compose_hash"], ", ".join(app["tcb"]), " with advisories " + ", ".join(app["avisos"]) if app["avisos"] else ""))
if m["publicada"]: print("  it booted %s, exactly as dstack publishes it" % m["publicada"])
else: print("  its measurements are the machine's word for now. Send this line to have them computed from dstack's image:\n    " + json.dumps(m["vm_config"]))
PY
  mv -f "$APP/docker-compose.nuevo.yml" "$APP/docker-compose.yml" 2>/dev/null || true
  chmod 700 "$TEE"
  chmod 755 "$APP"
}

guardar_estado() { # uuid app_id contrato
  python3 -I - "$APP/estado.json" "$@" "$KMS" "$VERSION" <<'PY'
import json, sys
json.dump({"uuid": sys.argv[2], "app_id": sys.argv[3], "contrato": sys.argv[4] or None, "kms": sys.argv[5], "version": sys.argv[6]}, open(sys.argv[1], "w"), indent=2)
PY
}

despues() {
  cat <<EOF

== The enclave is up: $ORIGEN
  1. On the iPhone, open $SITIO/console.html, unlock it with Face ID and follow its steps.
     Its third step asks for a block of text that this prints:
       sudo -u shield $RAIZ/bin/shield-agente export
  2. When the console says the loan is protected in there:
       bash $AQUI/deploy/enclave/enclave.sh activate
  3. Publish what the enclave runs in the repository, so anyone can compare it:
       bash $AQUI/deploy/publicar_github.sh
EOF
}

case "${1:-}" in
deploy)
  [ ! -f "$APP/estado.json" ] || fallo "there is an enclave already ($(campo "$APP/estado.json" app_id)): «update» moves it to this version"
  [ -f "$DUENO" ] || fallo "$DUENO is missing: the enclave has to know its owner's passkey"
  echo "Shield $VERSION into its enclave (key service: $KMS)"
  paso "1/6 the image"
  buscar_imagen
  preparar_compose
  paso "2/6 Phala Cloud"
  preparar_phala
  pedir_clave_phala
  EXTRA=()
  if [ "$KMS" != phala ]; then
    paso "3/6 the app's contract on Base"
    preparar_propietario
    EXTRA=(--rpc-url "$RPC")
  else
    paso "3/6 the app's contract on Base: none (KMS=phala: Phala decides which code gets the keys)"
  fi
  paso "4/6 the machine: tdx.small, 1 vCPU, 2 GB, 20 GB of disk, about 1.50 USD a day from your balance"
  if [ -t 0 ]; then read -rp "  Create it now? [y/N] " R; [[ "$R" =~ ^[yYsS]$ ]] || fallo "nothing was created"; fi
  phala_lee deploy -n shield-agent -c /dev/stdin -t tdx.small --disk-size 20G --image "$IMAGEN_OS" --kms "$KMS" "${EXTRA[@]}" \
    --no-public-logs --no-public-sysinfo --public-tcbinfo --secure-time --no-pre-launch-script --listed --json \
    < "$APP/docker-compose.nuevo.yml" > "$SECRETOS/d.json" 2> "$SECRETOS/d.err" || { tail -qn 25 "$SECRETOS/d.err" "$SECRETOS/d.json"; fallo "Phala did not create the machine"; }
  UUID=$(campo "$SECRETOS/d.json" vm_uuid)
  CONTRATO=$(campo "$SECRETOS/d.json" app_contract_address)
  [ -n "$UUID" ] || { cat "$SECRETOS/d.json"; fallo "Phala's answer names no machine"; }
  guardar_estado "$UUID" "$(campo "$SECRETOS/d.json" app_id)" "$CONTRATO"
  echo "  created: $(campo "$SECRETOS/d.json" app_id)${CONTRATO:+ · contract https://basescan.org/address/$CONTRATO}"
  paso "5/6 its first start$([ "$KMS" = phala ] || echo ' (Base takes 20 to 30 minutes to make the contract final)')"
  echo "  It goes on if this terminal closes. To see it again: bash $AQUI/deploy/enclave/enclave.sh resume"
  esperar_enclave "$UUID" ""
  medir_y_publicar "$CONTRATO"
  paso "6/6 the website"
  bash "$AQUI/deploy/instalar_web.sh" | grep -E 'enclave|WARNING|FAILED|Done' | sed 's/^/  /'
  despues
  ;;
resume)
  # a deployment left halfway: the machine exists, but this script did not see it come up
  [ -f "$APP/estado.json" ] || fallo "there is no machine to wait for: «deploy»"
  [ -d "$TEE/phala" ] || preparar_phala
  pedir_clave_phala
  paso "waiting for the enclave"
  esperar_enclave "$(campo "$APP/estado.json" uuid)" ""
  medir_y_publicar "$(campo "$APP/estado.json" contrato)"
  bash "$AQUI/deploy/instalar_web.sh" | grep -E 'enclave|WARNING|FAILED|Done' | sed 's/^/  /'
  despues
  ;;
update)
  [ -f "$APP/estado.json" ] && [ -f "$APP/tee-app.json" ] || fallo "there is no enclave yet: «deploy»"
  UUID=$(campo "$APP/estado.json" uuid)
  CONTRATO=$(campo "$APP/estado.json" contrato)
  ORIGEN=$(campo "$APP/tee-app.json" origen)
  KMS=$(campo "$APP/estado.json" kms)
  paso "1/4 the image"
  buscar_imagen
  preparar_compose
  if cmp -s "$APP/docker-compose.nuevo.yml" "$APP/docker-compose.yml"; then rm -f "$APP/docker-compose.nuevo.yml"; echo "  the enclave already runs this version"; exit 0; fi
  paso "2/4 Phala Cloud"
  preparar_phala
  pedir_clave_phala
  paso "3/4 the machine"
  EXTRA=()
  if [ -n "$CONTRATO" ]; then
    EXTRA=(--rpc-url "$RPC")
    if [ -f "$TEE/propietario.json" ]; then
      A=$(campo "$TEE/propietario.json" address)
      echo "  The change is signed on Base by $A, and Phala's tool wants 0.001 ETH there."
      echo "  (If it holds less, send it 0.0005 ETH on Base, not from the loan's account: this goes on by itself.)"
      echo "  It holds $(despliegue wait-balance "$A" 0.001) ETH"
    fi
  fi
  phala_lee deploy --cvm-id "$UUID" -c /dev/stdin "${EXTRA[@]}" --json < "$APP/docker-compose.nuevo.yml" > "$SECRETOS/d.json" 2> "$SECRETOS/d.err" || { tail -qn 25 "$SECRETOS/d.err" "$SECRETOS/d.json"; fallo "Phala did not update the machine"; }
  NUEVO=$(python3 -I -c 'import json,re,sys
t = open(sys.argv[1]).read()
m = re.search(r"\"compose_hash\"\s*:\s*\"(?:0x)?([0-9a-f]{64})\"", t)
print(m.group(1) if m else "")' "$SECRETOS/d.json")
  ANTES=$(campo "$APP/tee-app.json" compose_hash)
  echo "  accepted. Phala restarts the machine once Base has made the change final, 20 to 30 minutes from now."
  echo "  Until then the enclave goes on defending with the version it has"
  FIN=$((SECONDS + 5400)); DICHO=$SECONDS
  while :; do
    HASH=$(curl -s --max-time 25 "$ORIGEN/attestation?nonce=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" 2>/dev/null | python3 -I -c 'import hashlib,json,sys
try: print(hashlib.sha256(json.load(sys.stdin)["compose"].encode()).hexdigest())
except Exception: print("")' || true)
    if [ -n "$HASH" ] && [ "$HASH" != "$ANTES" ]; then break; fi
    if [ -n "$HASH" ]; then COMO="still with the version before"; else COMO="not answering yet: restarting, or opening the mixnet"; fi
    [ $SECONDS -lt $FIN ] || fallo "an hour and a half later the enclave is $COMO. See https://cloud.phala.com/dashboard, and run «$0 resume» once it is up"
    if [ $((SECONDS - DICHO)) -ge 300 ]; then echo "  $(date +%H:%M) $COMO"; DICHO=$SECONDS; fi
    sleep "${PAUSA:-20}"
  done
  [ -z "$NUEVO" ] || [ "$HASH" = "$NUEVO" ] || fallo "the enclave runs another compose ($HASH) than the one Phala accepted ($NUEVO)"
  paso "4/4 its attestation, and the website"
  medir_y_publicar "$CONTRATO"
  guardar_estado "$UUID" "$(campo "$APP/tee-app.json" app_id)" "$CONTRATO"
  bash "$AQUI/deploy/instalar_web.sh" | grep -E 'enclave|WARNING|FAILED|Done' | sed 's/^/  /'
  echo "  Publish it: bash $AQUI/deploy/publicar_github.sh"
  ;;
activate)
  [ -f "$APP/tee-app.json" ] || fallo "there is no enclave yet: «deploy»"
  ORIGEN=$(campo "$APP/tee-app.json" origen)
  curl -sf --max-time 20 "$ORIGEN/health" >/dev/null || fallo "the enclave does not answer: this server goes on defending"
  if [ -t 0 ]; then
    echo "The defense on this server stops, and the enclave's takes over."
    read -rp "Does the console show the loan armed, a keeper with gas and its mode? [y/N] " R
    [[ "$R" =~ ^[yYsS]$ ]] || fallo "nothing changed: this server goes on defending"
  fi
  systemctl disable --now shield-defensa.service >/dev/null 2>&1 || true
  printf 'SHIELD_ENCLAVE_URL=%s\n' "$ORIGEN" > "$SECRETOS/activo"
  install -o root -g shield -m 640 "$SECRETOS/activo" "$ACTIVO"
  install -o root -g root -m 644 "$AQUI/deploy/shield-espejo.service" /etc/systemd/system/shield-espejo.service
  install -o root -g root -m 644 "$AQUI/deploy/shield-espejo.timer" /etc/systemd/system/shield-espejo.timer
  systemctl daemon-reload
  systemctl start shield-espejo.service || { journalctl -u shield-espejo.service -n 15 --no-pager -o cat; fallo "the mirror does not work: «fallback» goes back"; }
  systemctl enable --now shield-espejo.timer >/dev/null 2>&1
  echo "The enclave defends now. The defense here is stopped, and the website shows the enclave's files, brought every minute."
  echo "Last step, in the console: «The only key», which leaves this server's key without use."
  echo "If anything goes wrong: bash $AQUI/deploy/enclave/enclave.sh fallback"
  ;;
fallback)
  [ -f "$RAIZ/config/agente.env" ] && [ -f "$RAIZ/data/agente/prestamos.json" ] || fallo "this server has nothing to defend with any more («forget»): protect the loan again from «shield-agente»"
  systemctl disable --now shield-espejo.timer >/dev/null 2>&1 || true
  rm -f "$ACTIVO"
  echo "This server takes the defense back. If the enclave left it without a key or without its vaults, the owner"
  echo "signs them again on the phone: two signatures at most. After that the enclave's key can pay nothing."
  if ! sudo -u shield "$RAIZ/bin/shield-agente" take-over; then
    echo "  WARNING: it could not take over completely. The service starts anyway; run this again when it can:"
    echo "    sudo -u shield $RAIZ/bin/shield-agente take-over"
  fi
  systemctl enable --now shield-defensa.service || fallo "the defense does not start: journalctl -u shield-defensa.service -n 50"
  sleep 3
  journalctl -u shield-defensa.service -n 6 --no-pager -o cat | sed 's/^/  /'
  MODO=$(sudo -u shield "$RAIZ/bin/shield-agente" mode)
  echo "This server defends again: $MODO"
  case "$MODO" in *simulation*) echo "  In simulation it pays nothing. To let it pay: sudo -u shield $RAIZ/bin/shield-agente mode live" ;; esac
  ;;
status)
  [ -f "$APP/tee-app.json" ] || fallo "there is no enclave yet: «deploy»"
  ORIGEN=$(campo "$APP/tee-app.json" origen)
  echo "$ORIGEN: $(curl -s --max-time 20 "$ORIGEN/health" || echo "no answer")"
  despliegue measure "$ORIGEN" "$(cat "$AQUI/deploy/enclave/medidas.json")" > "$SECRETOS/medida.json" || fallo "its attestation does not check out"
  python3 -I - "$SECRETOS/medida.json" "$APP/tee-app.json" <<'PY'
import json, sys
a, b = json.load(open(sys.argv[1]))["app"], json.load(open(sys.argv[2]))
quita = lambda x: {k: v for k, v in x.items() if k in ("mrtd", "rtmr0", "rtmr1", "rtmr2")}
mal = [k for k in ("compose_hash", "app_id", "dueno", "imagen") if a.get(k) != b.get(k)]
if quita(a["medidas"][0]) not in [quita(m) for m in b["medidas"]]: mal.append("medidas")
print("What it attests now is what the website publishes." if not mal else "DIFFERENT from what the website publishes: " + ", ".join(mal))
sys.exit(1 if mal else 0)
PY
  C=$(campo "$APP/estado.json" contrato)
  [ -z "$C" ] || echo "Its contract $C belongs to $(despliegue contract-owner "$C")"
  echo "Defending: $([ -f "$ACTIVO" ] && echo "the enclave (this server's defense: $(systemctl is-active shield-defensa.service || true); mirror: $(systemctl is-active shield-espejo.timer || true))" || echo "this server")"
  ;;
owner | freeze)
  C=$(campo "$APP/estado.json" contrato)
  [ -n "$C" ] || fallo "this enclave has no contract on Base"
  if [ "$1" = owner ]; then
    [[ "${2:-}" =~ ^0x[0-9a-fA-F]{40}$ ]] || fallo "owner needs your wallet's address: owner 0x…"
    NUEVO=$2
  else
    echo "Nobody will be able to change the enclave's code again: not Phala, not this server, not you. A new version would need a new enclave."
    read -rp "Type FREEZE to go on: " R
    [ "$R" = FREEZE ] || fallo "nothing changed"
    NUEVO=nobody
  fi
  printf 'PRIVATE_KEY=%s\n' "$(campo "$TEE/propietario.json" clave)" > "$SECRETOS/base.env"
  R=$(caja -p "EnvironmentFile=$SECRETOS/base.env" "$NODE" "$DESPLIEGUE" give-contract "$C" "$NUEVO" < /dev/null) || fallo "the contract did not change hands"
  printf '%s' "$R" > "$SECRETOS/r.json"
  echo "Transaction: https://basescan.org/tx/$(campo "$SECRETOS/r.json" tx)"
  if [ "$1" = owner ]; then
    echo "Now accept it from that wallet, on Base: https://basescan.org/address/$C#writeProxyContract > acceptOwnership"
    [ -z "$(campo "$SECRETOS/r.json" returned)" ] || echo "What was left of the ETH went with it: $(campo "$SECRETOS/r.json" returned)"
  else
    echo "The contract belongs to nobody now: $(campo "$SECRETOS/r.json" owner)"
  fi
  ;;
forget)
  [ -f "$ACTIVO" ] || fallo "the enclave is not the one defending yet: «activate» first"
  echo "This deletes from the server: the agent's old key, its Agent API key, the old keeper, the panel's key and the seals"
  echo "of the old vaults. The watcher, the radar and the website stay. «fallback» will not work after this."
  echo "Take out the old keeper's BNB first, and delete the old Agent API key at NEAR too."
  read -rp "Type FORGET to go on: " R
  [ "$R" = FORGET ] || fallo "nothing was deleted"
  find "$RAIZ/data/agente" -mindepth 1 -maxdepth 1 ! -name dueno.json -exec rm -rf {} +
  rm -f "$RAIZ/config/agente.env"
  echo "Deleted. This server can no longer read or do anything about the loan."
  ;;
delete)
  [ -f "$APP/estado.json" ] || fallo "there is no enclave"
  echo "Everything on the enclave's disk is lost with it: the agent's key, the keeper and its BNB, the sealed vaults."
  [ ! -f "$ACTIVO" ] || echo "It is the one defending now: after this nobody defends the loan until you run «fallback»."
  read -rp "Type DELETE to go on: " R
  [ "$R" = DELETE ] || fallo "nothing was deleted"
  pedir_clave_phala
  phala cvms delete "$(campo "$APP/estado.json" uuid)" --force || fallo "Phala did not delete it: https://cloud.phala.com/dashboard"
  systemctl disable --now shield-espejo.timer >/dev/null 2>&1 || true
  rm -f "$ACTIVO"
  mv "$APP" "$TEE/app-$(date +%Y%m%d%H%M%S)"
  bash "$AQUI/deploy/instalar_web.sh" | grep -E 'WARNING|FAILED|Done' | sed 's/^/  /'
  echo "Deleted, and off the website. deploy/publicar_github.sh takes it out of the repository too."
  ;;
*)
  sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 1
  ;;
esac

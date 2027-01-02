#!/usr/bin/env bash
# Pushes Shield's code to its GitHub repository from the server, with that repository's deploy key
# (/root/.ssh/sentinel_shield). Nobody else signs or pushes anything.
#
#   bash /root/shield-v0.31.6/deploy/publicar_github.sh
#
# What it does:
#   1. Checks the key, and github.com's host key against the fingerprint GitHub publishes.
#   2. Asks GitHub which repository the key belongs to (a deploy key works for one repository only).
#   3. Copies this folder's code to /root/sentinel-shield-repo, without builds, dependencies,
#      databases or .env files.
#   4. Scans for secrets before every commit: the BSC URL in /srv/shield/config/shield.env, the
#      agent's and copilot's keys, private keys and RPC URLs with keys. If it finds any, it stops
#      without pushing anything.
#   5. Commits with your name and the notes since the last published version, from CHANGELOG.md, and
#      pushes with a version tag. On GitHub, the push runs the tests and the tag publishes the version's notes.
#
# Run again with a new version, it pushes only what changed.
set -euo pipefail

CLAVE=${CLAVE:-/root/.ssh/sentinel_shield}
COPIA=${COPIA:-/root/sentinel-shield-repo}
ENV_SHIELD=${ENV_SHIELD:-/srv/shield/config/shield.env}
HOSTS=/root/.ssh/known_hosts_github
# github.com's ed25519 key and fingerprint as published by GitHub (docs: "GitHub's SSH key fingerprints")
HUELLA_GITHUB='SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU'
CLAVE_GITHUB='github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'

paso() { printf '\n== %s\n' "$*"; }
fallo() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

AQUI=$(cd "$(dirname "$0")/.." && pwd)
VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' "$AQUI/Cargo.toml" | head -1)
[ -n "$VERSION" ] || fallo "cannot find the version in $AQUI/Cargo.toml"
case "$AQUI/" in /srv/*) fallo "run it from root's copy (for example /root/shield-v$VERSION)" ;; esac
[ "$(id -u)" = 0 ] || fallo "run it as root"
command -v git >/dev/null || fallo "git is missing: apt install git"
bash "$AQUI/deploy/notas.sh" "$VERSION" >/dev/null || fallo "CHANGELOG.md has no notes for $VERSION"
echo "Shield $VERSION from $AQUI"

# For local tests: PRUEBA_REMOTO=<local git repository> skips GitHub and SSH
if [ -n "${PRUEBA_REMOTO:-}" ]; then
  REMOTO=$PRUEBA_REMOTO
  REPO=prueba/local
  export GIT_SSH_COMMAND=false
else
  paso "1/5 key and github.com fingerprint"
  [ -f "$CLAVE" ] || fallo "$CLAVE is missing. Create it with: ssh-keygen -t ed25519 -N \"\" -C \"sentinel-shield VPS\" -f $CLAVE"
  chmod 600 "$CLAVE"
  for c in ssh ssh-keygen; do command -v "$c" >/dev/null || fallo "$c is missing"; done
  TMP=$(mktemp)
  trap 'rm -f "$TMP"' EXIT
  printf '%s\n' "$CLAVE_GITHUB" > "$TMP"
  HUELLA=$(ssh-keygen -lf "$TMP" | awk '{print $2}')
  [ "$HUELLA" = "$HUELLA_GITHUB" ] || fallo "this script's github.com key does not match its fingerprint"
  install -m 600 "$TMP" "$HOSTS"
  echo "  key: $CLAVE ($(ssh-keygen -lf "$CLAVE.pub" 2>/dev/null | awk '{print $2}'))"
  echo "  github.com pinned in $HOSTS with fingerprint $HUELLA_GITHUB"
  export GIT_SSH_COMMAND="ssh -i $CLAVE -o IdentitiesOnly=yes -o HostKeyAlgorithms=ssh-ed25519 -o UserKnownHostsFile=$HOSTS -o StrictHostKeyChecking=yes -o BatchMode=yes"

  paso "2/5 the key's repository"
  SALUDO=$($GIT_SSH_COMMAND -T git@github.com 2>&1 || true)
  REPO=$(printf '%s\n' "$SALUDO" | sed -n 's/^Hi \([^!]*\)!.*/\1/p' | head -1)
  if [ -z "$REPO" ]; then
    printf '%s\n' "$SALUDO" | sed 's/^/  /'
    fallo "GitHub does not recognize the key. Add it to the repository: Settings > Deploy keys > Add deploy key, with Allow write access"
  fi
  case "$REPO" in
    */*) ;;
    *) fallo "the key belongs to the account $REPO, not to a repository: use a deploy key" ;;
  esac
  if [ -n "${1:-}" ] && [ "$1" != "$REPO" ]; then fallo "the key belongs to $REPO, not to $1"; fi
  echo "  the key belongs to repository $REPO"
  REMOTO="git@github.com:$REPO.git"
fi

paso "3/5 working copy in $COPIA"
if [ ! -d "$COPIA/.git" ]; then
  mkdir -p "$COPIA"
  chmod 700 "$COPIA"
  CABEZAS=$(git ls-remote --heads "$REMOTO") || fallo "cannot read $REPO on GitHub"
  if [ -n "$CABEZAS" ]; then
    git clone -q "$REMOTO" "$COPIA.clon" && rm -rf "$COPIA" && mv "$COPIA.clon" "$COPIA"
    echo "  cloned from $REPO"
  else
    git -C "$COPIA" init -q -b main
    git -C "$COPIA" remote add origin "$REMOTO"
    echo "  empty repository on GitHub: starting the history"
  fi
fi
git -C "$COPIA" remote set-url origin "$REMOTO"
if git -C "$COPIA" rev-parse -q --verify HEAD >/dev/null; then
  git -C "$COPIA" pull -q --ff-only origin main || fallo "GitHub has commits that are not in $COPIA: review them before pushing"
fi

# this copy's config only: the server's global git identity is not used
if ! git -C "$COPIA" config --local user.name >/dev/null; then
  read -rp "  Name for the commits: " NOMBRE
  read -rp "  Email for the commits (GitHub's noreply works): " EMAIL
  [ -n "$NOMBRE" ] && [ -n "$EMAIL" ] || fallo "a name and an email are needed"
  git -C "$COPIA" config user.name "$NOMBRE"
  git -C "$COPIA" config user.email "$EMAIL"
fi
echo "  author: $(git -C "$COPIA" config --local user.name) <$(git -C "$COPIA" config --local user.email)>"

# what the enclave deployed from this server runs, so anyone can compare it (deploy/enclave/enclave.sh)
for f in tee-app.json app-compose.json docker-compose.yml; do
  if [ -f "/srv/shield-tee/app/$f" ]; then cp "/srv/shield-tee/app/$f" "$AQUI/deploy/enclave/$f"; else rm -f "$AQUI/deploy/enclave/$f"; fi
done

# the list behind the study (estudio/liquidaciones.mjs --save), if it has been made on this server. It names
# transactions, never a borrower
LISTA=/root/liquidaciones.json
if [ -f "$LISTA" ]; then
  if python3 -I -c '
import json, sys
d = json.load(open(sys.argv[1]))
ok = {"t", "tx", "stock", "lltv", "repaid", "shares", "price", "loan"}
assert d["liquidations"] and all(set(x) <= ok for x in d["liquidations"])' "$LISTA" 2>/dev/null; then
    install -m 644 "$LISTA" "$AQUI/estudio/liquidaciones.json"
    echo "  the study's list goes along: $LISTA"
  else
    echo "  WARNING: $LISTA is not the study's list, so it is left out"
  fi
fi

# the proofs of every rescue so far, as the website has them: verify.mjs reads them here if it doesn't answer
DATOS=${DATOS:-/srv/shield-web/datos}
if [ -r "$DATOS/defensa.json" ]; then
  python3 -I - "$DATOS" "$AQUI/docs/evidence" <<'PY' || echo "  WARNING: the proofs of the rescues could not be copied"
import json, os, re, sys
de, a = sys.argv[1:3]
os.makedirs(a, exist_ok=True)
for f in os.listdir(a):
    if f.endswith(".json"):
        os.unlink(os.path.join(a, f))
recibos, n = set(), 0
for f in ("defensa.json", "trials.json"):
    try:
        with open(os.path.join(de, f)) as d:
            loans = json.load(d).get("loans") or []
    except FileNotFoundError:
        continue
    n += len(loans)
    for x in loans:
        u = x.get("lastRescue") or {}
        recibos |= {y.get("proof") for y in (u, u.get("prefunded") or {}, u.get("collateral") or {})}
    with open(os.path.join(a, f), "w") as d:  # without the hour, so that it only changes when there is a rescue
        json.dump({"loans": loans}, d, indent=1, sort_keys=True)
        d.write("\n")
recibos = sorted(r for r in recibos if r and re.fullmatch(r"recibo-[A-Za-z0-9_-]+\.json", r))
for r in recibos:
    with open(os.path.join(de, r)) as d, open(os.path.join(a, r), "w") as e:
        json.dump(json.load(d), e)
        e.write("\n")
print(f"  the proofs go along: {n} rescues, {len(recibos)} receipts of NEAR's")
PY
fi

# Replaces the tree with this version's (what was deleted here is deleted in the repository too)
find "$COPIA" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
tar -C "$AQUI" --exclude=./target --exclude=./puerta/target --exclude=./puerta/banco/nym --exclude=./puerta/banco/target --exclude='*.db' --exclude='*.db-*' --exclude='*.env' --exclude='.env*' \
  --exclude=./contracts/node_modules --exclude=./contracts/vendor --exclude=./contracts/artifacts \
  --exclude=./contracts/cache --exclude=./agente/node_modules --exclude=./movil/node_modules --exclude=./movil/.expo --exclude=./deploy/enclave/phala/node_modules -cf - . | tar -C "$COPIA" -xf -
git -C "$COPIA" add -A
echo "  $(git -C "$COPIA" ls-files | grep -c .) files"

paso "4/5 secret scan"
MALOS=0
aviso() { echo "  STOP: $*"; MALOS=1; }
# the server's real BSC URL, without showing it
if [ -r "$ENV_SHIELD" ]; then
  while IFS= read -r linea; do
    case "$linea" in *_URL=*)
      valor=${linea#*=}; valor=${valor%\"}; valor=${valor#\"}
      [ ${#valor} -ge 12 ] || continue
      if git -C "$COPIA" grep -qF -e "$valor" --cached; then aviso "the value of ${linea%%=*} from $ENV_SHIELD appears"
      else echo "  the value of ${linea%%=*} from $ENV_SHIELD does not appear"; fi
      ;;
    esac
  done < "$ENV_SHIELD"
fi
# the agent's and the copilot's keys, without showing them
for f in /srv/shield/config/agente.env /srv/shield/config/copiloto.env; do
  [ -r "$f" ] || continue
  while IFS= read -r linea; do
    case "$linea" in *_KEY=*)
      valor=${linea#*=}; valor=${valor%\"}; valor=${valor#\"}
      [ ${#valor} -ge 12 ] || continue
      if git -C "$COPIA" grep -qF -e "$valor" --cached; then aviso "the value of ${linea%%=*} from $f appears"
      else echo "  the value of ${linea%%=*} from $f does not appear"; fi
      ;;
    esac
  done < "$f"
done
ficheros=$(git -C "$COPIA" ls-files | grep -E '(^|/)(\.env[^/]*|[^/]*\.env|[^/]*\.db|id_[a-z0-9]+|[^/]*\.pem|[^/]*\.key)$' || true)
[ -z "$ficheros" ] || aviso "files that must not be pushed: $ficheros"
if git -C "$COPIA" grep -qIE --cached -e '-----BEGIN [A-Z ]*PRIVATE KEY-----'; then aviso "a PEM/OpenSSH private key"; fi
if git -C "$COPIA" grep -qIiE --cached -e '(priv(ate)?_?key|secret|mnemonic)[^=:]{0,20}[=:][[:space:]]*["'"'"']?(0x)?[0-9a-f]{64}'; then aviso "something that looks like a private key"; fi
if git -C "$COPIA" grep -qIiE --cached -e 'https?://[a-z0-9.-]*(chainstack\.com|alchemy\.com|quiknode\.pro|infura\.io|ankr\.com|blastapi\.io|nodereal\.io)/[^[:space:]"'"'"')]*[0-9a-z]{20,}'; then aviso "an RPC URL with a key"; fi
# (0x... contract addresses do not count)
if git -C "$COPIA" grep -IiE --cached -e '(api[_-]?key|token|bearer)[^=:]{0,20}[=:][[:space:]]*["'"'"'][A-Za-z0-9_-]{24,}' | grep -vE '["'"'"']0x[0-9a-fA-F]{40}["'"'"']' >/dev/null; then aviso "something that looks like an API key"; fi
if [ "$MALOS" != 0 ]; then
  git -C "$COPIA" reset -q
  fallo "nothing was pushed; check the above"
fi
echo "  nothing suspicious"

paso "5/5 commit and push"
# what changed since the last version on GitHub
ANTERIOR=$(git -C "$COPIA" describe --tags --abbrev=0 --match 'v*' --exclude "v$VERSION" 2>/dev/null || true)
NOTAS=$(bash "$AQUI/deploy/notas.sh" "$VERSION" "${ANTERIOR#v}")
if git -C "$COPIA" diff --cached --quiet && git -C "$COPIA" rev-parse -q --verify HEAD >/dev/null; then
  echo "  no changes from what is already on GitHub"
else
  git -C "$COPIA" diff --cached --stat | tail -1 | sed 's/^/  /'
  # the version is already published, and what changed is the enclave that runs it, or that there have been more rescues
  CAMBIA=$(git -C "$COPIA" diff --cached --name-only)
  if git -C "$COPIA" rev-parse -q --verify "refs/tags/v$VERSION" >/dev/null && [ -z "$(grep -vE '^(deploy/enclave|docs/evidence)/' <<<"$CAMBIA" || true)" ]; then
    if grep -q '^deploy/enclave/' <<<"$CAMBIA"; then
      git -C "$COPIA" commit -q -m "The enclave that runs Shield $VERSION" -m "Its compose, and what the owner's phone and the website compare its attestation with."
    else
      git -C "$COPIA" commit -q -m "The proofs of the rescues so far" -m "What verify.mjs checks when the website doesn't answer."
    fi
  else
    git -C "$COPIA" commit -q -m "Shield $VERSION" -m "$NOTAS"
  fi
  echo "  commit $(git -C "$COPIA" rev-parse --short HEAD): Shield $VERSION"
fi
if ! git -C "$COPIA" rev-parse -q --verify "refs/tags/v$VERSION" >/dev/null; then
  git -C "$COPIA" tag -a "v$VERSION" --cleanup=whitespace -m "Shield $VERSION" -m "$NOTAS"
fi
if ! SALIDA=$(git -C "$COPIA" push -u origin main --follow-tags 2>&1); then
  printf '%s\n' "$SALIDA" | sed 's/^/  /'
  case "$SALIDA" in *"read only"*|*"read-only"*) fallo "the key is read-only: tick Allow write access in Deploy keys" ;; esac
  fallo "the push failed"
fi
printf '%s\n' "$SALIDA" | sed -n '/->/s/^/  /p'

paso "Done: Shield $VERSION at https://github.com/$REPO"
echo "  tests on GitHub: https://github.com/$REPO/actions"
echo "  last commit: $(git -C "$COPIA" log -1 --format='%h %an %ad' --date=format:'%Y-%m-%d %H:%M')"

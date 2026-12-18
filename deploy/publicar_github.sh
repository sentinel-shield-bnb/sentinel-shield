#!/usr/bin/env bash
# Sube el codigo de Shield a su repositorio de GitHub desde el VPS, con la clave de despliegue
# de ese repositorio (/root/.ssh/sentinel_shield). Nadie mas firma ni sube nada.
#
#   bash /root/shield-v0.7.1/deploy/publicar_github.sh
#
# Que hace:
#   1. Comprueba la clave y la huella de github.com contra la que publica GitHub.
#   2. Pregunta a GitHub de que repositorio es la clave (una clave de despliegue sirve para uno solo).
#   3. Copia el codigo de esta carpeta a /root/sentinel-shield-repo, sin compilados, dependencias,
#      bases de datos ni .env.
#   4. Busca secretos antes de cada commit: la URL de BSC de /srv/shield/config/shield.env,
#      claves privadas y URLs de RPC con clave. Si encuentra algo, para sin subir nada.
#   5. Hace el commit con tu nombre y lo sube, con una etiqueta de la version.
#
# Al repetirlo con una version nueva, sube solo lo que haya cambiado.
set -euo pipefail

CLAVE=${CLAVE:-/root/.ssh/sentinel_shield}
COPIA=${COPIA:-/root/sentinel-shield-repo}
ENV_SHIELD=${ENV_SHIELD:-/srv/shield/config/shield.env}
HOSTS=/root/.ssh/known_hosts_github
# Huella y clave ed25519 de github.com publicadas por GitHub (docs: "GitHub's SSH key fingerprints")
HUELLA_GITHUB='SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU'
CLAVE_GITHUB='github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'

paso() { printf '\n== %s\n' "$*"; }
fallo() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

AQUI=$(cd "$(dirname "$0")/.." && pwd)
VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' "$AQUI/Cargo.toml" | head -1)
[ -n "$VERSION" ] || fallo "no encuentro la version en $AQUI/Cargo.toml"
case "$AQUI/" in /srv/*) fallo "ejecutalo desde la copia de root (por ejemplo /root/shield-v$VERSION)" ;; esac
[ "$(id -u)" = 0 ] || fallo "ejecutalo como root"
command -v git >/dev/null || fallo "falta git: apt install git"
echo "Shield $VERSION desde $AQUI"

# Para las pruebas locales: PRUEBA_REMOTO=<repositorio git local> salta GitHub y SSH
if [ -n "${PRUEBA_REMOTO:-}" ]; then
  REMOTO=$PRUEBA_REMOTO
  REPO=prueba/local
  export GIT_SSH_COMMAND=false
else
  paso "1/5 clave y huella de github.com"
  [ -f "$CLAVE" ] || fallo "no esta $CLAVE. Creala con: ssh-keygen -t ed25519 -N \"\" -C \"sentinel-shield VPS\" -f $CLAVE"
  chmod 600 "$CLAVE"
  for c in ssh ssh-keygen; do command -v "$c" >/dev/null || fallo "falta $c"; done
  TMP=$(mktemp)
  trap 'rm -f "$TMP"' EXIT
  printf '%s\n' "$CLAVE_GITHUB" > "$TMP"
  HUELLA=$(ssh-keygen -lf "$TMP" | awk '{print $2}')
  [ "$HUELLA" = "$HUELLA_GITHUB" ] || fallo "la clave de github.com de este script no coincide con su huella"
  install -m 600 "$TMP" "$HOSTS"
  echo "  clave: $CLAVE ($(ssh-keygen -lf "$CLAVE.pub" 2>/dev/null | awk '{print $2}'))"
  echo "  github.com fijado en $HOSTS con la huella $HUELLA_GITHUB"
  export GIT_SSH_COMMAND="ssh -i $CLAVE -o IdentitiesOnly=yes -o HostKeyAlgorithms=ssh-ed25519 -o UserKnownHostsFile=$HOSTS -o StrictHostKeyChecking=yes -o BatchMode=yes"

  paso "2/5 repositorio de la clave"
  SALUDO=$($GIT_SSH_COMMAND -T git@github.com 2>&1 || true)
  REPO=$(printf '%s\n' "$SALUDO" | sed -n 's/^Hi \([^!]*\)!.*/\1/p' | head -1)
  if [ -z "$REPO" ]; then
    printf '%s\n' "$SALUDO" | sed 's/^/  /'
    fallo "GitHub no reconoce la clave. Anadela en el repositorio: Settings > Deploy keys > Add deploy key, con Allow write access"
  fi
  case "$REPO" in
    */*) ;;
    *) fallo "la clave es de la cuenta $REPO, no de un repositorio: usa una clave de despliegue" ;;
  esac
  if [ -n "${1:-}" ] && [ "$1" != "$REPO" ]; then fallo "la clave es de $REPO, no de $1"; fi
  echo "  la clave es del repositorio $REPO"
  REMOTO="git@github.com:$REPO.git"
fi

paso "3/5 copia de trabajo en $COPIA"
if [ ! -d "$COPIA/.git" ]; then
  mkdir -p "$COPIA"
  chmod 700 "$COPIA"
  CABEZAS=$(git ls-remote --heads "$REMOTO") || fallo "no puedo leer $REPO en GitHub"
  if [ -n "$CABEZAS" ]; then
    git clone -q "$REMOTO" "$COPIA.clon" && rm -rf "$COPIA" && mv "$COPIA.clon" "$COPIA"
    echo "  clonado de $REPO"
  else
    git -C "$COPIA" init -q -b main
    git -C "$COPIA" remote add origin "$REMOTO"
    echo "  repositorio vacio en GitHub: empieza la historia"
  fi
fi
git -C "$COPIA" remote set-url origin "$REMOTO"
if git -C "$COPIA" rev-parse -q --verify HEAD >/dev/null; then
  git -C "$COPIA" pull -q --ff-only origin main || fallo "GitHub tiene commits que no estan en $COPIA: revisalos antes de subir"
fi

# solo la configuracion de esta copia: no se usa la identidad global de git del servidor
if ! git -C "$COPIA" config --local user.name >/dev/null; then
  read -rp "  Nombre para los commits: " NOMBRE
  read -rp "  Email para los commits (vale el noreply de GitHub): " EMAIL
  [ -n "$NOMBRE" ] && [ -n "$EMAIL" ] || fallo "hacen falta nombre y email"
  git -C "$COPIA" config user.name "$NOMBRE"
  git -C "$COPIA" config user.email "$EMAIL"
fi
echo "  autor: $(git -C "$COPIA" config --local user.name) <$(git -C "$COPIA" config --local user.email)>"

# Sustituye el arbol por el de esta version (lo borrado aqui tambien se borra en el repositorio)
find "$COPIA" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
tar -C "$AQUI" --exclude=./target --exclude='*.db' --exclude='*.db-*' --exclude='*.env' --exclude='.env*' \
  --exclude=./contracts/node_modules --exclude=./contracts/vendor --exclude=./contracts/artifacts \
  --exclude=./contracts/cache --exclude=./agente/node_modules -cf - . | tar -C "$COPIA" -xf -
git -C "$COPIA" add -A
echo "  $(git -C "$COPIA" ls-files | grep -c .) ficheros"

paso "4/5 busqueda de secretos"
MALOS=0
aviso() { echo "  PARA: $*"; MALOS=1; }
# la URL de BSC real del servidor, sin mostrarla
if [ -r "$ENV_SHIELD" ]; then
  while IFS= read -r linea; do
    case "$linea" in *_URL=*)
      valor=${linea#*=}; valor=${valor%\"}; valor=${valor#\"}
      [ ${#valor} -ge 12 ] || continue
      if git -C "$COPIA" grep -qF -e "$valor" --cached; then aviso "aparece el valor de ${linea%%=*} de $ENV_SHIELD"
      else echo "  el valor de ${linea%%=*} de $ENV_SHIELD no aparece"; fi
      ;;
    esac
  done < "$ENV_SHIELD"
fi
# las claves del agente y del copiloto, sin mostrarlas
for f in /srv/shield/config/agente.env /srv/shield/config/copiloto.env; do
  [ -r "$f" ] || continue
  while IFS= read -r linea; do
    case "$linea" in *_KEY=*)
      valor=${linea#*=}; valor=${valor%\"}; valor=${valor#\"}
      [ ${#valor} -ge 12 ] || continue
      if git -C "$COPIA" grep -qF -e "$valor" --cached; then aviso "aparece el valor de ${linea%%=*} de $f"
      else echo "  el valor de ${linea%%=*} de $f no aparece"; fi
      ;;
    esac
  done < "$f"
done
ficheros=$(git -C "$COPIA" ls-files | grep -E '(^|/)(\.env[^/]*|[^/]*\.env|[^/]*\.db|id_[a-z0-9]+|[^/]*\.pem|[^/]*\.key)$' || true)
[ -z "$ficheros" ] || aviso "ficheros que no deben subirse: $ficheros"
if git -C "$COPIA" grep -qIE --cached -e '-----BEGIN [A-Z ]*PRIVATE KEY-----'; then aviso "una clave privada PEM/OpenSSH"; fi
if git -C "$COPIA" grep -qIiE --cached -e '(priv(ate)?_?key|secret|mnemonic)[^=:]{0,20}[=:][[:space:]]*["'"'"']?(0x)?[0-9a-f]{64}'; then aviso "algo que parece una clave privada"; fi
if git -C "$COPIA" grep -qIiE --cached -e 'https?://[a-z0-9.-]*(chainstack\.com|alchemy\.com|quiknode\.pro|infura\.io|ankr\.com|blastapi\.io|nodereal\.io)/[^[:space:]"'"'"')]*[0-9a-z]{20,}'; then aviso "una URL de RPC con clave"; fi
# (las direcciones 0x... de contratos no cuentan)
if git -C "$COPIA" grep -IiE --cached -e '(api[_-]?key|token|bearer)[^=:]{0,20}[=:][[:space:]]*["'"'"'][A-Za-z0-9_-]{24,}' | grep -vE '["'"'"']0x[0-9a-fA-F]{40}["'"'"']' >/dev/null; then aviso "algo que parece una clave de API"; fi
if [ "$MALOS" != 0 ]; then
  git -C "$COPIA" reset -q
  fallo "no se ha subido nada; revisa lo de arriba"
fi
echo "  nada sospechoso"

paso "5/5 commit y subida"
if git -C "$COPIA" diff --cached --quiet && git -C "$COPIA" rev-parse -q --verify HEAD >/dev/null; then
  echo "  sin cambios respecto a lo que ya esta en GitHub"
else
  git -C "$COPIA" diff --cached --stat | tail -1 | sed 's/^/  /'
  git -C "$COPIA" commit -q -m "Shield $VERSION"
  echo "  commit $(git -C "$COPIA" rev-parse --short HEAD): Shield $VERSION"
fi
if ! git -C "$COPIA" rev-parse -q --verify "refs/tags/v$VERSION" >/dev/null; then
  git -C "$COPIA" tag -a "v$VERSION" -m "Shield $VERSION"
fi
if ! SALIDA=$(git -C "$COPIA" push -u origin main --follow-tags 2>&1); then
  printf '%s\n' "$SALIDA" | sed 's/^/  /'
  case "$SALIDA" in *"read only"*|*"read-only"*) fallo "la clave es de solo lectura: marca Allow write access en Deploy keys" ;; esac
  fallo "no se ha podido subir"
fi
printf '%s\n' "$SALIDA" | sed -n '/->/s/^/  /p'

paso "Hecho: Shield $VERSION en https://github.com/$REPO"
echo "  ultimo commit: $(git -C "$COPIA" log -1 --format='%h %an %ad' --date=format:'%Y-%m-%d %H:%M')"

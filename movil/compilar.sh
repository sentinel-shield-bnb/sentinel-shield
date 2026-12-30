#!/usr/bin/env bash
# Builds Shield's app for iPhone and Android with Expo (EAS), and puts it where people can get it.
#
#   bash movil/compilar.sh android            builds the APK
#   bash movil/compilar.sh ios                builds for the iPhone and sends it to TestFlight
#   bash movil/compilar.sh apk                puts the last APK on the website
#   bash movil/compilar.sh testflight <link>  puts TestFlight's public link on the website
#
# The builds are made by Expo's machines: once one has started, this window can be closed. The app is copied first to a
# folder of its own (~/shield-app), which is what Expo gets: nothing else of this server goes there.
set -euo pipefail
trap 'printf "\nFAILED at line %s of compilar.sh\n" "$LINENO" >&2' ERR
AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
OBRA=${SHIELD_APP:-$HOME/shield-app}
WEB=/srv/shield-web
export EAS_NO_VCS=1
fallo() { printf '\nFAILED: %s\n' "$*" >&2; exit 1; }
paso() { printf '\n== %s\n' "$*"; }
eas() { if command -v eas >/dev/null; then command eas "$@"; else npx --yes eas-cli@latest "$@"; fi; }

preparar() {
  command -v node >/dev/null || fallo "node is missing"
  paso "The app, in $OBRA"
  mkdir -p "$OBRA"
  # what Expo wrote the first time (which project it is, and whose) stays from one version to the next
  local antes='{}'
  [ -f "$OBRA/app.json" ] && antes=$(node -p 'const e = JSON.parse(require("fs").readFileSync(process.argv[1])).expo; JSON.stringify({ owner: e.owner, id: e.extra?.eas?.projectId })' "$OBRA/app.json")
  find "$OBRA" -mindepth 1 -maxdepth 1 ! -name node_modules ! -name .expo -exec rm -rf {} +
  (cd "$AQUI" && tar --exclude=node_modules --exclude=.expo --exclude=dist -cf - .) | tar -xf - -C "$OBRA"
  node -e '
    const f = require("fs"), [, a, antes] = process.argv, j = JSON.parse(f.readFileSync(a)), x = JSON.parse(antes);
    if (x.owner) j.expo.owner = x.owner;
    if (x.id) j.expo.extra = { ...j.expo.extra, eas: { projectId: x.id } };
    f.writeFileSync(a, JSON.stringify(j, null, 2) + "\n");' "$OBRA/app.json" "$antes"
  cd "$OBRA"
  npm ci --no-audit --no-fund
  paso "Your Expo account"
  eas whoami || eas login
  if ! node -e 'process.exit(JSON.parse(require("fs").readFileSync("app.json")).expo.extra?.eas?.projectId ? 0 : 1)'; then
    paso "The first time: Expo makes the project. Answer yes"
    eas init
  fi
}
# movil.json is what the website reads to offer the app
apuntar() { # what value
  [ "$(id -u)" -eq 0 ] || fallo "run it as root"
  [ -d "$WEB" ] || fallo "$WEB is missing: install the website first"
  node -e '
    const f = require("fs"), [, a, que, x] = process.argv;
    let j = {}; try { j = JSON.parse(f.readFileSync(a)); } catch {}
    j[que] = x; f.writeFileSync(a, JSON.stringify(j) + "\n");' "$WEB/movil.json" "$1" "$2"
  chown root:caddy "$WEB/movil.json"; chmod 640 "$WEB/movil.json"
}

case "${1:-}" in
  android)
    preparar
    paso "Android. The first time it asks to make the app's signing key: answer yes, and Expo keeps it"
    eas build --platform android --profile android-apk --no-wait
    printf '\nIt takes some 15 minutes. When Expo says that it has finished:\n  bash %s/compilar.sh apk\n' "$AQUI" ;;
  ios)
    preparar
    paso "iPhone. The first time it asks for the Apple account, as with any other app"
    eas build --platform ios --profile testflight --auto-submit --no-wait
    printf '\nIt takes some 20 minutes, and Apple some more to process it. Then it is in App Store Connect, in TestFlight.\n' ;;
  apk)
    cd "$OBRA" 2>/dev/null || fallo "build it first: bash $AQUI/compilar.sh android"
    paso "The last APK"
    URL=$(eas build:list --platform android --status finished --limit 1 --json --non-interactive | node -e 'let s = ""; process.stdin.on("data", (x) => (s += x)).on("end", () => { const b = JSON.parse(s.slice(s.indexOf("[")))[0]; console.log(b?.artifacts?.applicationArchiveUrl ?? b?.artifacts?.buildUrl ?? ""); })')
    [ -n "$URL" ] || fallo "there is no finished build yet. Look at it in expo.dev"
    T=$(mktemp); curl -fL --proto '=https' --progress-bar -o "$T" "$URL"
    [ "$(head -c2 "$T")" = PK ] && [ "$(stat -c %s "$T")" -gt 5000000 ] || fallo "what came isn't an APK"
    apuntar android shield.apk
    install -o root -g caddy -m 640 "$T" "$WEB/shield.apk"; rm -f "$T"
    printf '\nOn the website: https://shield.h10xindex.xyz/shield.apk\nsha256 %s\n' "$(sha256sum "$WEB/shield.apk" | cut -d' ' -f1)" ;;
  testflight)
    [[ "${2:-}" =~ ^https://testflight\.apple\.com/join/[A-Za-z0-9]+$ ]] || fallo "give the public link: https://testflight.apple.com/join/…"
    apuntar ios "$2"
    echo "On the website." ;;
  *) sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' ;;
esac

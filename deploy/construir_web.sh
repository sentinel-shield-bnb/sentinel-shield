#!/usr/bin/env bash
# Rebuilds the four bundled scripts of the website from their sources and the packages locked in
# deploy/bundles/, and compares them with the ones in web/. Anyone can run it: the bundles hold no code
# that is not here or in those packages. ESCRIBIR=1 replaces them instead (commit the result).
#   web/near.js  the check of NEAR's payment receipts: agente/src/recibo.mjs on NEAR's own SDK
#   web/dcap.js  Phala's pure-JS verifier of Intel TDX quotes, for the owner's phone
#   web/qr.js    the QR code of a top-up
#   web/evm.js   the Ethereum virtual machine of the home page's sandbox (ethereumjs, MPL-2.0)
set -euo pipefail
AQUI=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/web" "$T/agente/src"
cp "$AQUI"/web/{near,dcap,qr,evm}-entrada.js "$T/web/"
cp "$AQUI/agente/src/recibo.mjs" "$T/agente/src/"
cp "$AQUI"/deploy/bundles/package{,-lock}.json "$T/"
cd "$T"
npm ci --silent --ignore-scripts --no-audit --no-fund
MAL=0
for n in near dcap qr evm; do
  npx esbuild "web/$n-entrada.js" --bundle --minify --format=iife --platform=browser --target=es2020 \
    --define:process.env.NODE_DEBUG=false --legal-comments=eof --log-level=warning --outfile="$n.js"
  if [ "${ESCRIBIR:-0}" = 1 ]; then
    cp "$n.js" "$AQUI/web/$n.js"
    echo "web/$n.js written: $(sha256sum "$n.js" | cut -c1-16)…"
  elif cmp -s "$n.js" "$AQUI/web/$n.js"; then
    echo "web/$n.js is this build: $(sha256sum "$n.js" | cut -c1-16)…"
  else
    echo "web/$n.js is NOT this build" >&2
    MAL=1
  fi
done
exit $MAL

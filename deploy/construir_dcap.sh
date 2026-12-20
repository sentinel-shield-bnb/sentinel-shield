#!/usr/bin/env bash
# Rebuilds web/dcap.js (Phala's pure-JS Intel DCAP quote verifier, bundled for the owner's phone)
# from web/dcap-entrada.js, with pinned versions. Anyone can run it and compare the output.
set -euo pipefail
AQUI=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
cp "$AQUI/web/dcap-entrada.js" "$T/entrada.js"
cd "$T"
npm init -y >/dev/null
npm install --silent @phala/dcap-qvl@0.7.5 esbuild@0.24.0
npx esbuild entrada.js --bundle --minify --format=iife --platform=browser --target=es2020 --define:process.env.NODE_DEBUG=false --legal-comments=eof --outfile=dcap.js
sha256sum dcap.js "$AQUI/web/dcap.js"
# ESCRIBIR=1 replaces web/dcap.js with this build (commit it: anyone can rebuild and compare)
if [ "${ESCRIBIR:-0}" = 1 ]; then
  cp dcap.js "$AQUI/web/dcap.js"
  echo "web/dcap.js replaced"
fi

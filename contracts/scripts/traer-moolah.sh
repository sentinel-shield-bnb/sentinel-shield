#!/usr/bin/env bash
# Trae el codigo de Moolah (Lista Lending, licencia MIT) en la version contra la que se prueba
# ShieldVault. Las pruebas despliegan el Moolah real, no una imitacion.
set -euo pipefail
COMMIT=a43f8e62523849802bdf3c2f4795324ad92b142e
DESTINO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/vendor/moolah
if [ "$(git -C "$DESTINO" rev-parse HEAD 2>/dev/null || true)" = "$COMMIT" ]; then
  echo "vendor/moolah ya esta en $COMMIT"
  exit 0
fi
rm -rf "$DESTINO"
git init -q "$DESTINO"
git -C "$DESTINO" remote add origin https://github.com/lista-dao/moolah.git
git -C "$DESTINO" fetch -q --depth 1 origin "$COMMIT"
git -C "$DESTINO" checkout -q FETCH_HEAD
echo "vendor/moolah en $(git -C "$DESTINO" rev-parse HEAD)"

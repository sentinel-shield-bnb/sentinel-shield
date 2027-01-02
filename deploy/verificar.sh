#!/usr/bin/env bash
# Publishes the source code of Shield's contracts on Sourcify and BscScan, so anyone can read it in
# the explorer and check that it is exactly what was deployed.
#
#   bash /root/shield-v0.31.2/deploy/verificar.sh              the agent's factory
#   bash /root/shield-v0.31.2/deploy/verificar.sh 0xADDRESS    the factory, a vault, or the visitors' desk
#   bash /root/shield-v0.31.2/deploy/verificar.sh venus        the contracts of the loans on Venus
#
# What it does:
#   1. Checks on BSC that the deploy transaction carries exactly this version's bytecode.
#   2. Sends Sourcify the solc input (contracts/verificacion/entrada-estandar.json). No key needed.
#   3. Given an Etherscan API key (free at etherscan.io; the same key works for BscScan), it does
#      the same on BscScan. The key is typed without echo and is not stored anywhere.
set -euo pipefail

fallo() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

AQUI=$(cd "$(dirname "$0")/.." && pwd)
NODE=${NODE:-/srv/shield/node/bin/node}
[ "$(id -u)" = 0 ] || fallo "run it as root"
[ -x "$NODE" ] || fallo "$NODE is missing: install Shield first with deploy/instalar.sh"
for f in contracts/verificacion/entrada-estandar.json contracts/verificacion/verificacion.json agente/contratos/ShieldVaultFactory.json deploy/verificar.mjs; do
  [ -f "$AQUI/$f" ] || fallo "$AQUI/$f is missing"
done

CLAVE_ETHERSCAN=""
if [ -t 0 ]; then
  read -rsp "Etherscan API key for BscScan (hidden; Enter to skip BscScan): " CLAVE_ETHERSCAN
  echo
fi
ETHERSCAN_API_KEY="$CLAVE_ETHERSCAN" exec "$NODE" "$AQUI/deploy/verificar.mjs" "$@"

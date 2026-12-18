#!/usr/bin/env bash
# Publica el codigo de los contratos de Shield en Sourcify y BscScan, para que cualquiera pueda
# leerlo en el explorador y comprobar que es exactamente lo desplegado.
#
#   bash /root/shield-v0.6.0/deploy/verificar.sh              la fabrica del agente
#   bash /root/shield-v0.6.0/deploy/verificar.sh 0xDIRECCION  la fabrica o una vault
#
# Que hace:
#   1. Comprueba en BSC que la transaccion de despliegue lleva exactamente el bytecode de esta version.
#   2. Manda a Sourcify la entrada de solc (contracts/verificacion/entrada-estandar.json). No pide clave.
#   3. Si le das una clave de API de Etherscan (gratis en etherscan.io; la misma sirve para BscScan),
#      hace lo mismo en BscScan. La clave se escribe sin verse y no se guarda en ningun sitio.
set -euo pipefail

fallo() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

AQUI=$(cd "$(dirname "$0")/.." && pwd)
NODE=${NODE:-/srv/shield/node/bin/node}
[ "$(id -u)" = 0 ] || fallo "ejecutalo como root"
[ -x "$NODE" ] || fallo "no esta $NODE: instala antes Shield con deploy/instalar.sh"
for f in contracts/verificacion/entrada-estandar.json contracts/verificacion/verificacion.json agente/contratos/ShieldVaultFactory.json deploy/verificar.mjs; do
  [ -f "$AQUI/$f" ] || fallo "falta $AQUI/$f"
done

CLAVE_ETHERSCAN=""
if [ -t 0 ]; then
  read -rsp "Clave de API de Etherscan para BscScan (Enter para saltar BscScan): " CLAVE_ETHERSCAN
  echo
fi
ETHERSCAN_API_KEY="$CLAVE_ETHERSCAN" exec "$NODE" "$AQUI/deploy/verificar.mjs" "$@"

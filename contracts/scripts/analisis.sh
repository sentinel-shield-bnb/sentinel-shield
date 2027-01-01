#!/bin/bash
# Slither over the vault and its factory, over Venus's adapter, and over the visitors' desk, compiled with the settings they were deployed
# with. A finding that is not in slither-conocidos.json fails; docs/SECURITY.md explains each one that is.
set -euo pipefail
cd "$(dirname "$0")/.."
for contrato in ShieldVaultFactory VenusAdapter ShieldTrial; do
  slither "src/$contrato.sol" --solc "${SOLC:-solc}" --solc-remaps "@openzeppelin/=node_modules/@openzeppelin/" \
    --solc-args "--via-ir --optimize --optimize-runs 20 --evm-version cancun --base-path . --include-path node_modules" \
    --filter-paths node_modules --exclude-informational --exclude-optimization \
    --triage-database scripts/slither-conocidos.json --fail-low
done

#!/usr/bin/env bash
# Prints what changed, from CHANGELOG.md: the notes of a version and of every one before it that has
# not been published yet. Used by publicar_github.sh and by the release workflow.
#
#   bash deploy/notas.sh 0.14.1 0.13.3     0.14.1 and 0.14.0, with their titles
#   bash deploy/notas.sh 0.14.1            only 0.14.1
set -euo pipefail
V=${1:?version}
ANTERIOR=${2:-}
AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
NOTAS=$(awk -v v="$V" -v ant="$ANTERIOR" '
  function posterior(a, b,   x, y, i) { split(a, x, "."); split(b, y, "."); for (i = 1; i <= 3; i++) { if (x[i] + 0 > y[i] + 0) return 1; if (x[i] + 0 < y[i] + 0) return 0 } return 0 }
  $1 == "##" { if ($2 == v) d = 1; else if (d && (ant == "" || !posterior($2, ant))) exit }
  d' "$AQUI/CHANGELOG.md")
grep -q '^- ' <<<"$NOTAS" || { echo "CHANGELOG.md has no notes for $V" >&2; exit 1; }
# one version: its title says nothing the release's does not
if [ "$(grep -c '^## ' <<<"$NOTAS")" = 1 ]; then NOTAS=$(sed '1d' <<<"$NOTAS"); fi
sed '/./,$!d' <<<"$NOTAS"

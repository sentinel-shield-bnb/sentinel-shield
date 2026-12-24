#!/usr/bin/env bash
# Runs the bench in a network namespace of its own: the addresses it uses are the Internet's, but they
# lead nowhere. It needs Linux, root (for the exit's TUN interface) and Rust; the first time it clones
# Nym's repository and builds their exit, some 10 to 20 minutes.
#   sudo ./corre.sh smolmix 0.5 60      Nym's tunnel, 0.5 % of the packets lost per link, 60 questions
#   sudo ./corre.sh door 0.5 60         the door's
#   sudo CUT=1 ./corre.sh entera 2 1 120   the whole door with two tunnels for 120 s, one of them cut
set -euo pipefail
cd "$(dirname "$0")"
NYM=8acda75
if [ ! -d nym ]; then
  git clone --filter=blob:none --no-checkout https://github.com/nymtech/nym nym
  git -C nym checkout --quiet "$NYM"
  git -C nym apply ../nym.patch
fi
cargo build --release
que=banco
if [ "${1:-}" = entera ]; then que=entera; shift; fi
exec unshare -n -m bash -c '
  ip link set lo up
  for a in 1.1.1.1 8.8.8.8 9.9.9.9 203.0.113.7 203.0.113.8; do ip addr add $a/32 dev lo; done
  mount -t tmpfs tmpfs /tmp
  { echo "127.0.0.1 localhost"; for h in checkip.amazonaws.com icanhazip.com api.ipify.org; do echo "203.0.113.8 $h"; done; } > /tmp/hosts
  mount --bind /tmp/hosts /etc/hosts
  exec "$@"' _ "${CARGO_TARGET_DIR:-target}/release/$que" "$@"

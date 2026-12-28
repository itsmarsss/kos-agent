#!/usr/bin/env bash
# What the VM's updater asks KOS (kos_get, scripts/vm/update.sh), against the
# image: run beside a KOS in a container named kos, with a made-up token. On
# an image with the proof it asks only a KOS that proves itself; on one from
# before it, as after a rollback, it asks all the same, whatever key a newer
# KOS left in the home.
set -euo pipefail
STATUS_MAX=65536
LIMIT=(timeout 10)
eval "$(sed -n '/^KOS_ASK=/,/^}/p' "$(dirname "$0")/../vm/update.sh")"
key=/home/kos/.kos/run/proof-4317.key
proof=/app/packages/harness/dist/kernel/hostproof.js

answers() { kos_get /api/status | jq -e '.restart.busy | type == "array"' >/dev/null || { echo "$1: KOS was not asked" >&2; exit 1; }; }
up=; for _ in $(seq 1 45); do kos_get /api/health >/dev/null && up=1 && break; sleep 2; done
[[ -n "$up" ]] || { docker logs kos; echo "KOS did not come up" >&2; exit 1; }
answers "proved"
if kos_get /api/no-such-route >/dev/null; then echo "a refusal read as an answer" >&2; exit 1; fi

docker exec kos cp "$key" /tmp/host.key
docker exec kos sh -c "echo another >$key"
if kos_get /api/health >/dev/null; then echo "asked what did not prove itself" >&2; exit 1; fi
docker exec -u 0 kos mv "$proof" "$proof.gone"
answers "an older KOS, with a key left by a newer"
docker exec kos rm "$key"
answers "an older KOS, with no key"

docker exec -u 0 kos mv "$proof.gone" "$proof"
docker exec kos cp /tmp/host.key "$key"
answers "proved again"
docker stop kos >/dev/null
if kos_get /api/health >/dev/null; then echo "a stopped KOS answered" >&2; exit 1; fi

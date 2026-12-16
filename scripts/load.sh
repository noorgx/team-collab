#!/usr/bin/env bash
# Runs scripts/load.mjs in a node container on the compose network. Usage: SOCKETS=5000 RATE=50 bash scripts/load.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p artifacts
MSYS_NO_PATHCONV=1 docker run --rm --network team-collab_default --ulimit nofile=65536:65536 \
  -e SOCKETS="${SOCKETS:-5000}" -e CHANNELS="${CHANNELS:-50}" -e RATE="${RATE:-50}" -e SECONDS="${SECONDS_:-60}" \
  -v "$PWD/scripts:/scripts:ro" -v "$PWD/api/node_modules:/api/node_modules:ro" -v "$PWD/artifacts:/out" \
  node:22-alpine node --max-old-space-size=4096 /scripts/load.mjs

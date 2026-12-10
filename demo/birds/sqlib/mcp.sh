#!/usr/bin/env bash
# Starts a sqlib server with MCP on 127.0.0.1:$SQLIB_MCP_PORT (default 3005), with a library of
# wrybill's named queries and the birds search queries over the birds data (manifest.ts). An MCP
# client then lists, runs and checks those queries. See docs/mcp.md.
#
# Usage: mcp.sh
#
# Settings, from the environment:
#
# | Name | Default | Use |
# | --- | --- | --- |
# | SQLIB_IMAGE | ghcr.io/recalcitrantsupplant/sqlib:latest | The sqlib server image |
# | SQLIB_DIR | ../sqlib | A sqlib checkout, for demo/scripts/seed-library.mjs |
# | SQLIB_MCP_PORT | 3005 | The host port of the API and of MCP at /mcp |
# | BIRDS_VERSION | v0.1.0 | The birds-dataset release |
# | BIRDS_DIR | | A local birds-dataset checkout, used in place of the release |
#
# The server runs with auth off and writes on, so it is published on 127.0.0.1 only. The store
# is in the Docker volume wrybill-sqlib-store and is seeded on the first start only. The largest
# birds file is 2.9 MB, over sqlib's default limit of 1 MB for one data graph version, so the
# server allows 4 MB.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
image="${SQLIB_IMAGE:-ghcr.io/recalcitrantsupplant/sqlib:latest}"
sqlib="${SQLIB_DIR:-$root/../sqlib}"
port="${SQLIB_MCP_PORT:-3005}"
version="${BIRDS_VERSION:-v0.1.0}"
release="https://github.com/recalcitrantsupplant/birds-dataset/releases/download/$version"
container=wrybill-sqlib
library=urn:sqlib:library:wrybill
api="http://127.0.0.1:$port"
seeder="$sqlib/demo/scripts/seed-library.mjs"
work="$root/.stack/mcp"

[[ -f "$seeder" ]] || { echo "No $seeder. Set SQLIB_DIR to a sqlib checkout of main." >&2; exit 1; }

# The birds data and wrybill.json, laid out as in the demo site, for manifest.ts.
site="$work/site"
if [[ ! -d "$site/birds" ]]; then
  mkdir -p "$site/birds"
  if [[ -n "${BIRDS_DIR:-}" ]]; then
    for part in ontology vocab data rules; do cp -r "$BIRDS_DIR/$part" "$site/birds/"; done
  else
    for part in ontology vocab data rules; do curl -fsSL "$release/$part.tar.gz" | tar xz -C "$site/birds"; done
  fi
fi
cp "$root/demo/birds/wrybill.json" "$site/wrybill.json"
rm -rf "$work/library"
node "$root/demo/birds/sqlib/manifest.ts" "$site" "$work/library"

docker rm -f "$container" >/dev/null 2>&1 || true
docker run -d --name "$container" -p "127.0.0.1:$port:3000" \
  -v "$container-store:/app/packages/api/storage" \
  -e SQLIB_AUTH_MODE=disabled -e SQLIB_READ_ONLY=false -e MCP_READ_ONLY=false \
  -e DATA_GRAPH_MAX_VERSION_BYTES=4194304 -e OTEL_ENABLED=false \
  -e SQLIB_CORS_ORIGINS="http://localhost:5178" \
  "$image" >/dev/null
for _ in $(seq 120); do
  curl -sf "$api/health" >/dev/null && break
  [[ "$(docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null)" == true ]] || { docker logs "$container" >&2; exit 1; }
  sleep 1
done
curl -sf "$api/health" >/dev/null || { echo "sqlib did not start; see: docker logs $container" >&2; exit 1; }

if curl -sf -o /dev/null "$api/libraries/$(node -p 'encodeURIComponent(process.argv[1])' "$library")"; then
  echo "The wrybill library is already in the store. Run 'just mcp-reset' to seed it again."
else
  node "$seeder" --api "$api" --library "$work/library"
fi
echo "sqlib API: $api  MCP: http://localhost:$port/mcp"

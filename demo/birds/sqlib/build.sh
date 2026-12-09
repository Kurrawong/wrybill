#!/usr/bin/env bash
# Builds sqlib's web app at <site>/sqlib/, with the API in a Worker in the visitor's browser and a
# library of wrybill's named queries and the birds search queries over the birds data, with the
# Birds search query group (group.mjs). The SPARQL popover's "Open in sqlib" button opens a
# query there (wrybill.json `sqlibUi`).
#
# Usage: SQLIB_DIR=<sqlib checkout> build.sh <site-dir>
#
# SQLIB_DIR is a sqlib checkout with its dependencies installed and its workspace packages built
# (`pnpm install`, `just _build-deps`). The library is seeded by starting sqlib's API from that
# checkout with auth off and writes open, on SQLIB_SEED_PORT (default 3997), and stopping it. The
# largest birds file is 2.9 MB, over sqlib's default limit of 1 MB for one data graph version, so
# the seeding API allows 4 MB.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
site="$(cd "${1:?usage: build.sh <site-dir>}" && pwd)"
sqlib="${SQLIB_DIR:?set SQLIB_DIR to a sqlib checkout}"
port="${SQLIB_SEED_PORT:-3997}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

node "$here/manifest.ts" "$site" "$work/library"

mkdir -p "$work/store"
(
  cd "$sqlib/packages/api"
  NODE_ENV=production OTEL_ENABLED=false PORT="$port" FASTIFY_ADDRESS=127.0.0.1 \
  INTERNAL_BACKEND_TYPE=sqlite LIBRARY_STORAGE_DIR="$work/store" ETL_OUTPUT_DIR="$work/etl" \
  SQLIB_READ_ONLY=false SQLIB_AUTH_MODE=disabled DATA_GRAPH_MAX_VERSION_BYTES=4194304 \
  FEATURE_QUERIES=true FEATURE_QUERY_GROUPS=true FEATURE_DATA_GRAPHS=true FEATURE_BACKENDS=true FEATURE_ARGUMENT_SETS=true \
    exec node_modules/.bin/tsx src/index.ts
) >"$work/api.log" 2>&1 &
pid=$!
stop() { kill -TERM "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; }
for _ in $(seq 120); do
  node -e "fetch('http://127.0.0.1:$port/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" && break
  kill -0 "$pid" 2>/dev/null || { cat "$work/api.log" >&2; exit 1; }
  sleep 1
done
node "$sqlib/demo/scripts/seed-library.mjs" --api "http://127.0.0.1:$port" --library "$work/library" \
  && node "$here/group.mjs" "http://127.0.0.1:$port" \
  || { stop; cat "$work/api.log" >&2; exit 1; }
stop

# The web app's pages: queries, query groups, data graphs, backends and argument sets.
FEATURE_QUERIES=true FEATURE_DATA_GRAPHS=true FEATURE_BACKENDS=true FEATURE_ARGUMENT_SETS=true \
FEATURE_QUERY_GROUPS=true FEATURE_RULES_SUITE=false FEATURE_BENCHMARKS=false FEATURE_TESTS=false \
FEATURE_TUPLE_SETS=false FEATURE_NOTEBOOK=false FEATURE_ETL=false FEATURE_SETTINGS=false \
FEATURE_ASSISTANT=false FEATURE_OGC=false FEATURE_BUILD=false \
SITE_BASE=/sqlib/ sh "$sqlib/scripts/build-static-site.sh" "$site/sqlib"
install -m 644 "$work/store/library.sqlite" "$site/sqlib/sqlib-api/library.sqlite"
gzip -9 -n -c "$work/store/library.sqlite" >"$site/sqlib/sqlib-api/library.sqlite.gz"
echo "sqlib site: $site/sqlib"

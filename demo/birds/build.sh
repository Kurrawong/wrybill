#!/usr/bin/env bash
# Builds the birds demo as a static site in demo/birds/site: the app, wrybill.json, and the
# birds dataset's Turtle under birds/, each file also gzipped for nginx's gzip_static.
# BIRDS_VERSION picks the birds-dataset release (default v0.1.0). BIRDS_DIR, when set, copies
# the Turtle from a local birds-dataset checkout instead of downloading the release.
# The data includes the triples the dataset's rules infer (rules/expected/*.nt), as the
# dataset's Fuseki holds them. The Browser search scope reads the dataset's jena-text
# configuration (fuseki/config.ttl) and answers its Lucene calls in the page.
# The Jena-Lucene scope searches a Fuseki endpoint with the birds dataset's Lucene indexes
# (birds and vocab): lucene.endpoint in demo/birds/wrybill.json, which is the local
# jena-lucene-demo Fuseki on port 8180 unless edited. LUCENE_ENDPOINT, when set, replaces it.
# Both scopes use birds-search.jsonld as the form.
# BASE, when set, is the path the site is served under, such as /wrybill/ (default /).
# SQLIB_DIR, when set, is a sqlib checkout: sqlib's web app is built at /sqlib/ with wrybill's
# queries over the birds data (sqlib/build.sh), and the SPARQL popover opens queries there.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
site="$here/site"
version="${BIRDS_VERSION:-v0.1.0}"
release="https://github.com/recalcitrantsupplant/birds-dataset/releases/download/$version"

rm -rf "$site"
(cd "$root" && pnpm --filter @wrybill/app exec vite build --base "${BASE:-/}" --outDir "$site" --emptyOutDir)
cp "$here/birds-search.jsonld" "$site/"
node -e '
  const fs = require("fs");
  const d = JSON.parse(fs.readFileSync(process.argv[1]));
  if (process.argv[2]) d.lucene.endpoint = process.argv[2];
  if (process.argv[4]) d.sqlibUi = { url: "sqlib/", backend: "urn:sqlib:backend:wrybill-birds" };
  fs.writeFileSync(process.argv[3], JSON.stringify(d, null, 2) + "\n");
' "$here/wrybill.json" "${LUCENE_ENDPOINT:-}" "$site/wrybill.json" "${SQLIB_DIR:-}"
mkdir -p "$site/birds/search"
cp "$here/search/birds.js" "$here/search/queries.json" "$site/birds/search/"
if [[ -n "${BIRDS_DIR:-}" ]]; then
  for part in ontology vocab data rules; do cp -r "$BIRDS_DIR/$part" "$site/birds/"; done
  mkdir -p "$site/birds/fuseki" && cp "$BIRDS_DIR/fuseki/config.ttl" "$site/birds/fuseki/"
  rm -f "$site/birds/ontology/shapes.ttl"
else
  for part in ontology vocab data rules fuseki; do curl -fsSL "$release/$part.tar.gz" | tar xz -C "$site/birds"; done
  rm -f "$site/birds/ontology/shapes.ttl"
fi
# Every file the demo's wrybill.json names must be there.
node -e '
  const fs = require("fs"), path = require("path");
  const site = process.argv[1];
  const missing = JSON.parse(fs.readFileSync(path.join(site, "wrybill.json"))).data.filter(f => !fs.existsSync(path.join(site, f)));
  if (missing.length) { console.error("missing: " + missing.join(", ")); process.exit(1); }
' "$site"
if [[ -n "${SQLIB_DIR:-}" ]]; then "$here/sqlib/build.sh" "$site"; fi
find "$site" -type f \( -name '*.ttl' -o -name '*.nt' -o -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.json' -o -name '*.wasm' -o -name '*.svg' \) -exec gzip -9 -k -f {} \;
du -sh "$site"

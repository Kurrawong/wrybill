# Dev stack: wrybill's dev server against the Kurrawong/jena mining demo, a Fuseki
# server with two Lucene indexes. `instance` holds reports, boreholes and sites;
# `reference` holds the classes, properties and SKOS concepts they use. Both set
# text:exposeConfig true, so luc:config reads their configuration from the endpoint.
#
#   just up      fetch, load, index, start Fuseki, then run `pnpm dev`
#   just down    stop Fuseki
#   just clean   stop Fuseki and delete its database and indexes

set shell := ["bash", "-euo", "pipefail", "-c"]

jena_repo := "https://github.com/Kurrawong/jena.git"
jena_dir := ".stack/jena"
image_repo := "ghcr.io/kurrawong/fuseki-lucene-shacl"
container := "wrybill-jena"
fuseki_port := env("FUSEKI_PORT", "3030")
demo_app_port := env("DEMO_APP_PORT", "8060")

# The demo config's paths resolve two ways. The Lucene and taxonomy directories are IRIs
# (<file:Lucene>), resolved against the config file's location; DB and data/assays.csv are
# strings, resolved against the working directory. With the config in /fuseki, both are
# under /fuseki. The image's entrypoint reads /config.ttl, which would put the indexes in /.
mounts := "-w /fuseki" \
  + " -v " + justfile_directory() / jena_dir / "demo/test/config.ttl:/fuseki/config.ttl:ro" \
  + " -v " + justfile_directory() / jena_dir / "demo/test/data:/fuseki/data:ro" \
  + " -v " + container + "-db:/fuseki/DB" \
  + " -v " + container + "-lucene:/fuseki/Lucene" \
  + " -v " + container + "-lucene-reference:/fuseki/LuceneReference" \
  + " -v " + container + "-taxonomy:/fuseki/Taxonomy"
java_opts := "--add-modules jdk.incubator.vector --enable-native-access=ALL-UNNAMED"

default:
    @just --list

# Fetch, load, index and start Fuseki, then run the wrybill dev server
up: jena
    @echo "SPARQL endpoint: http://localhost:{{fuseki_port}}/mining/query"
    pnpm dev

# Fetch, load, index and start Fuseki, in the background
jena: down fetch load index serve

# Clone or update Kurrawong/jena main and pick the newest image built from it
fetch:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ ! -d {{jena_dir}} ]; then
      git clone --quiet --depth 50 --filter=blob:none --sparse {{jena_repo}} {{jena_dir}}
      git -C {{jena_dir}} sparse-checkout set demo
    else
      git -C {{jena_dir}} fetch --quiet --depth 50 origin main
      git -C {{jena_dir}} reset --quiet --hard origin/main
    fi
    head=$(git -C {{jena_dir}} rev-parse --short=7 HEAD)
    # CI skips commits that only change docs/** or *.md, so walk back to the newest
    # commit that has an image.
    for c in $(git -C {{jena_dir}} rev-list --abbrev-commit --abbrev=7 HEAD); do
      if docker manifest inspect {{image_repo}}:sha-$c >/dev/null 2>&1; then
        echo "{{image_repo}}:sha-$c" > .stack/image
        echo "main is $head; using image sha-$c"
        changed=$(git -C {{jena_dir}} diff --name-only $c HEAD -- . ':!docs/**' ':!*.md')
        if [ -n "$changed" ]; then
          echo "warning: the image predates these changes on main:"
          echo "$changed" | sed 's/^/  /'
        fi
        exit 0
      fi
    done
    echo "No image found for the last 50 commits on main" >&2
    exit 1

# Load the demo data into TDB2, replacing the database and indexes
load: down _clean-volumes
    docker run --rm {{mounts}} --entrypoint java $(cat .stack/image) \
      -cp /fuseki/jena-fuseki-server.jar tdb2.tdbloader --loc=DB \
      data/mining.ttl data/generated.ttl data/reference.ttl

# Build both Lucene indexes, including the borehole assays from data/assays.csv
index: down
    docker run --rm {{mounts}} --entrypoint java $(cat .stack/image) {{java_opts}} \
      -cp /fuseki/jena-fuseki-server.jar org.apache.jena.query.text.cmd.shacltextindexer --desc=/fuseki/config.ttl

# Start Fuseki in the background and wait until it answers
serve:
    docker run -d --name {{container}} -p 127.0.0.1:{{fuseki_port}}:3030 {{mounts}} --entrypoint java $(cat .stack/image) \
      {{java_opts}} -jar /fuseki/jena-fuseki-server.jar --config /fuseki/config.ttl >/dev/null
    @for i in $(seq 1 60); do curl -sf http://localhost:{{fuseki_port}}/\$/ping >/dev/null && exit 0; sleep 1; done; \
      echo "Fuseki did not start; see: docker logs {{container}}" >&2; exit 1
    @echo "Fuseki: http://localhost:{{fuseki_port}}/mining/query"

# Run the jena demo's own search app against Fuseki
demo-app:
    cd {{jena_dir}}/demo && python3 serve_app.py --port {{demo_app_port}} --directory app-static --backend http://localhost:{{fuseki_port}}

# Follow Fuseki's log
logs:
    docker logs -f {{container}}

# Stop Fuseki
down:
    docker rm -f {{container}} >/dev/null 2>&1 || true

# Stop Fuseki and delete its database and indexes
clean: down _clean-volumes

_clean-volumes:
    docker volume rm -f {{container}}-db {{container}}-lucene {{container}}-lucene-reference {{container}}-taxonomy >/dev/null

# Build the birds demo as a static site and serve it from nginx at http://localhost:5180.
# The Jena-Lucene scope searches lucene.endpoint in demo/birds/wrybill.json; set LUCENE_ENDPOINT to use another Fuseki.
# Set SQLIB_DIR to a built sqlib checkout to add sqlib's web app at /sqlib/ (demo/birds/sqlib/build.sh).
birds-demo:
    demo/birds/build.sh
    docker build -t wrybill-birds-demo demo/birds
    docker rm -f wrybill-birds-demo >/dev/null 2>&1 || true
    docker run -d --name wrybill-birds-demo -p 127.0.0.1:5180:8080 wrybill-birds-demo
    @echo "Birds demo: http://localhost:5180"

# Start a sqlib server with MCP at http://localhost:3005/mcp, with wrybill's queries and the
# birds search queries over the birds data. Needs Docker and a sqlib checkout at SQLIB_DIR
# (default ../sqlib). See docs/mcp.md.
mcp:
    demo/birds/sqlib/mcp.sh

# Stop the sqlib MCP server
mcp-down:
    docker rm -f wrybill-sqlib >/dev/null 2>&1 || true

# Stop the sqlib MCP server and delete its store, so the next `just mcp` seeds it again
mcp-reset: mcp-down
    docker volume rm -f wrybill-sqlib-store >/dev/null

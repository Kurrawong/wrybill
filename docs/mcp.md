# Writing queries with an MCP client

`just mcp` starts a sqlib server in Docker, with MCP at `http://localhost:3005/mcp`. Its library, `urn:sqlib:library:wrybill`, holds:

- every named query in [packages/core/src/sparql/queries.ts](../packages/core/src/sparql/queries.ts), under its name;
- the birds search page's SPARQL scope queries, from [demo/birds/search/queries.json](../demo/birds/search/queries.json), each with an argument set that returns rows;
- the birds dataset as data graphs;
- one backend, `urn:sqlib:backend:wrybill-birds`, an in-memory Oxigraph store with all of the birds data in its default graph.

An MCP client can then list these queries, run them on the birds data, change them, and check their parameters. The library is the same one the birds demo builds at `/sqlib/` ([demo/birds/sqlib/manifest.ts](../demo/birds/sqlib/manifest.ts) writes both).

## Requirements

- Docker.
- Node, as for the rest of the repo.
- A sqlib checkout of `main`, for `demo/scripts/seed-library.mjs`. The default is `../sqlib`; set `SQLIB_DIR` for another path. It needs no build.

## Start and stop

| Command | Effect |
| --- | --- |
| `just mcp` | Gets the birds data, writes the library, starts the server and seeds the library on the first start |
| `just mcp-down` | Stops the server. The store stays in the Docker volume `wrybill-sqlib-store` |
| `just mcp-reset` | Stops the server and deletes the store. Run it after you change queries.ts or queries.json, then run `just mcp` again |

The server runs with auth off and writes on. It is published on 127.0.0.1 only.

| Setting | Default | Use |
| --- | --- | --- |
| `SQLIB_IMAGE` | `ghcr.io/recalcitrantsupplant/sqlib:latest` | The server image. To use a local build, run `just build-docker` in sqlib and set `sparql-query-lib:latest` |
| `SQLIB_DIR` | `../sqlib` | The sqlib checkout |
| `SQLIB_MCP_PORT` | `3005` | The host port of the API and of MCP |
| `BIRDS_VERSION` | `v0.1.0` | The birds-dataset release |
| `BIRDS_DIR` | | A local birds-dataset checkout, used in place of the release |

## Connect a client

[.mcp.json](../.mcp.json) names the server as `sqlib`. Claude Code, started in this folder, offers its tools once `just mcp` is running. Another client takes the URL `http://localhost:3005/mcp`, with no credentials.

## Work on a query

1. Run `just mcp`.
2. Ask the client for the change, for example a new field on the resource page or a new search facet.
3. The client reads the current text with `queries_list` and `queries_get`, and runs a query with `execute_run` and the backend `urn:sqlib:backend:wrybill-birds`.
4. The client checks a draft with `detection_validateQuery`, and its parameters with `detection_detectInputs`. A parameter is a `VALUES` clause whose only row is all `UNDEF`, and `LIMIT 0001` and `OFFSET 0002` are page parameters ([sparql.md](sparql.md#relation-to-sqlib)).
5. The client saves a draft as a new version with `queries_createVersion`, or runs it unsaved with `sparql_proxyQuery`.
6. Copy the final text into the source, under the same name. A named query goes in queries.ts; then run `pnpm bundle`. A search query is assembled in [demo/birds/search/queries.mjs](../demo/birds/search/queries.mjs); then run `node demo/birds/search/queries.mjs` to write queries.json. Run `pnpm test`.
7. Run `just mcp-reset` and `just mcp`, so the library holds the committed text again.

Versions saved in sqlib stay in the store. Nothing copies them back to this repo.

## See a change in the app

The app can run its queries on the same server. A saved version is then what the app runs:

```sh
VITE_SQLIB_API=http://localhost:3005 VITE_SQLIB_LIBRARY=urn:sqlib:library:wrybill \
  VITE_SQLIB_BACKEND=urn:sqlib:backend:wrybill-birds pnpm dev
```

The server allows requests from `http://localhost:5178`, the dev server's origin.

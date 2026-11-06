# Architecture: data sources and query execution

This page explains where wrybill's data comes from and how its queries run. The design was decided and built on 2026-10-22. [sparql.md](sparql.md) is the reference for the queries themselves.

## Decisions

1. Every SPARQL query wrybill runs follows the [sqlib](https://github.com/recalcitrantsupplant/sqlib) execution model: fixed query text with parameters, called by name with arguments. The text is written in wrybill, in [packages/core/src/sparql/queries.ts](../packages/core/src/sparql/queries.ts), and packaged as a sqlib export bundle; it does not have to be authored or stored in a sqlib server. [Where the query text lives](#where-the-query-text-lives) explains the arrangement. Queries run in one of three modes: the client-side runtime, `@sparql-query-lib/runtime`, substitutes arguments from an export bundle and sends the query to a remote SPARQL endpoint; the same runtime sends it to a triplestore running in the page; or a sqlib server takes the query name and arguments through its REST API and sends the query to its own SPARQL endpoint. The app supports all three in one build.
2. A data source is anything that implements `Runner` in [packages/core/src/sparql/client.ts](../packages/core/src/sparql/client.ts). Pages call named queries on a runner and do not branch on where the data lives.
3. Turtle in the page, whether pasted, opened from a file or fetched from a URL, is served by the client-side runtime over [Oxigraph](https://github.com/oxigraph/oxigraph), a SPARQL store compiled to WebAssembly. Oxigraph is imported when the first such source is opened, so a page that only uses an endpoint or a sqlib server never downloads it.
4. When queries run on an endpoint or a sqlib server, the browser loads no RDF parser. Triples arrive as SELECT rows, and Turtle shown or downloaded is written by core's own writer.
5. Each kind of thing wrybill can show is defined by named queries: one that discovers instances and one that fetches one instance's closure. A project changes what is fetched by supplying queries with the same names and parameters, not by changing core.
6. Pages are of two kinds. Closure pages hold one whole graph in memory. Query pages call the runner per interaction. Both kinds work against every source.

## Where the query text lives

wrybill writes its own queries and runs them the way sqlib runs queries. The two parts are separate:

| Part | What wrybill uses | Where it is |
| --- | --- | --- |
| Query text | The named queries in `queries.ts`, written to sqlib's parameter conventions | wrybill |
| Packaging | An export bundle in sqlib's format, `bundle.generated.ts`, built from `queries.ts` by `pnpm bundle` | wrybill |
| Substitution and execution | `@sparql-query-lib/runtime` in the page, or a sqlib server | sqlib |

The parameter conventions are sqlib's: a `VALUES` clause whose only row is all `UNDEF` is a parameter, and `LIMIT 000n` and `OFFSET 000n` are named page parameters. A caller passes a query name and arguments, never text.

sqlib's own export, `GET /libraries/{id}/export-bundle`, compiles each stored query with a SPARQL parser and records where its parameters are. wrybill's bundle builder, [bundle.ts](../packages/core/src/sparql/bundle.ts), finds the same spans with patterns instead, which works for queries written to the conventions. The runtime checks the bundle when it loads it, and a test checks that `bundle.generated.ts` matches `queries.ts` and that its hashes match its text.

The three deployment options below differ in who substitutes and runs the text:

- **Direct** and **In page**: the sqlib runtime in the browser substitutes the arguments into the text from wrybill's bundle. No sqlib server is involved.
- **sqlib**: the browser sends the query name and arguments to a sqlib server, which substitutes them into the text stored in its library. That library must hold wrybill's queries under the same names. sqlib has no route that imports a bundle, so a library is filled one query at a time, with `POST /queries` and then `POST /queries/{id}/versions`; `saveSqlibQuery` in [runners.ts](../packages/core/src/sparql/runners.ts) does both. Nothing keeps a library in step with `queries.ts` after that: a query changed in wrybill must be saved to the library again.

Because the bundle format is sqlib's, a bundle exported from a sqlib library that holds the same queries under the same names can replace wrybill's own. `RuntimeRunner` takes any bundle. The app does not do this today; it always uses `bundle.generated.ts`.

## Deployment options

| Option | Runner | Queries run by | Data lives in | Client-side packages beyond core |
| --- | --- | --- | --- | --- |
| 1. Client runtime, remote endpoint | `RuntimeRunner` with `endpointExecutor` | The SPARQL endpoint the page names | The endpoint | `@sparql-query-lib/runtime` |
| 2. Client runtime, store in the page | `RuntimeRunner` over `storeSource` | Oxigraph in the page | Turtle loaded into the store | `@sparql-query-lib/runtime`, and `oxigraph` with its adapter `@sparql-query-lib/runtime-oxigraph`, imported on demand |
| 3. Remote sqlib server | `SqlibRunner` | The sqlib server, against the backend it is given | The backend: a SPARQL endpoint, or data loaded into sqlib's own in-memory store | none |

The runtime and the sqlib server apply arguments by the same rules, so a query with the same text behaves the same in every option. The runtime has no SPARQL parser: it substitutes into the parameter spans the bundle records, which for wrybill's bundle, [bundle.generated.ts](../packages/core/src/sparql/bundle.generated.ts), wrybill found itself when `pnpm bundle` built it from queries.ts.

In the app the three options are three ways to open a source on the Open page (`/open`). Pasted Turtle, a file and a URL use option 2. A SPARQL endpoint uses option 1, labelled **Direct**. Option 3, labelled **sqlib**, is offered when `VITE_SQLIB_API` and `VITE_SQLIB_LIBRARY` name a sqlib server and library. The Open page names the option in use, and the source, under what was detected. [packages/app/src/runner.ts](../packages/app/src/runner.ts) maps each source to its runner.

`RuntimeRunner` sends every query to an endpoint as an HTML form POST (`query=…`). The runtime's own HTTP executor POSTs an `application/sparql-query` body. A browser sends a CORS preflight request before such a body, and some endpoints answer queries but not preflight requests. A form POST is a CORS simple request and needs no preflight. `EndpointRunner`, which substituted parameters with wrybill's own code, has been removed.

### The store in the page

`storeSource` in [packages/core/src/sparql/store.ts](../packages/core/src/sparql/store.ts) makes the store. It loads each document into its own named graph and runs queries with the union of the graphs as the default graph. The named graphs let `wrybill-ontology` read an ontology as the graph that declares it. The union lets the scheme queries read every document at once, as they read an endpoint.

wrybill creates the Oxigraph store itself and hands it to sqlib's adapter, `oxigraphExecutor`. The adapter then only converts results: it asks Oxigraph for SPARQL Results JSON for SELECT and for Turtle for CONSTRUCT, the same shapes an HTTP endpoint returns. The adapter's package carries its own copy of `oxigraph`. Terms such as a graph name must come from the same copy as the store that takes them, which is why wrybill does not let the adapter create the store.

Closure queries against a store run as one query, with a page size of 1,000,000 (`STORE_PAGE_SIZE`). Paging keeps an endpoint's responses small, but each page re-evaluates the membership pattern over the whole store, so against a store it only adds time. The figures are under [Measurements](#measurements).

### Queries that are not in the library

Four kinds of query have text that cannot be registered in advance:

- A saved view, which the scheme view designer writes and the user keeps.
- The two Lucene queries whose text holds property paths read from an index's SHACL configuration, `boundsQuery` and `suggestQuery` in [packages/core/src/facet/form.ts](../packages/core/src/facet/form.ts).
- A term-list query the user writes in the Jena-Lucene search.
- The path builder's queries in the view designer, whose text holds the path being built: the next steps, the trace and the coverage (`suggestSteps`, `tracePath` and `pathCoverage` in [packages/core/src/sparql/paths.ts](../packages/core/src/sparql/paths.ts)). The focus nodes they sample are a parameter, `VALUES ?focus { UNDEF }`.

These run as text. With a sqlib server they go to its `POST /sparql` with their arguments. With the client runtime, `substitute` in [params.ts](../packages/core/src/sparql/params.ts) applies the arguments, which is the only use that module has left. A view becomes a library query when the user saves it to the sqlib library with **Save to sqlib** on the Views page, which appears when a sqlib server is configured. The view records the stored query's id, and saving again adds a version to the same query.

### Designed queries

Three pages have a designer: the scheme pages (Canvas, Browse and List share one view query), the resource page and the SPARQL search. A designer is a drawer of controls beside the page, with the SPARQL the controls generate in a pane below it. The page redraws as the controls change. The SPARQL is read only: the controls are the only way to change it.

A designed query starts with one comment line, `# wrybill-design: {...}`, holding the settings it was written from. [packages/core/src/design.ts](../packages/core/src/design.ts) reads and writes that line. The settings are the source and the rest of the text is generated from them, by `buildViewQuery`, `resourceQuery` and `searchQueries`. A query is pristine when generating from its settings gives its text again. Only a pristine query opens in a designer. A query changed by hand, in a sqlib library for example, still runs, and the designer marks it "edited outside wrybill" and starts from the default rather than overwrite it. The line is a comment, so the query runs unchanged as a stored sqlib query.

The values a designed query needs at run time stay sqlib parameters, as in the named queries: `?scheme`, `?resource`, `?q`, `?in`, `LIMIT 0001` and `OFFSET 0002`. What the designer chose, such as a property list, a blank node depth or a weight, is written into the text, and changes only when the design is saved again. Designs are saved in this browser with the views, and can be saved to a sqlib library from the Views page.

## Sources and pages

| Kind | Pages | Takes | Gets it from |
| --- | --- | --- | --- |
| Closure page | canvas, browse, list, ontology document, client search, details panel | A `Dataset`: one `Vocab` and its `Tree` | `loadItem(runner, item)` in [items.ts](../packages/core/src/sparql/items.ts) |
| Query page | resource, backend search, scheme view designer, Lucene search, labels | A `Runner` | One or more named queries per interaction |

Every query page works against Turtle in the page, because that Turtle is in a store. Before this design the resource page and the label lookup had a second body that read the loaded Turtle directly, and the view builder and backend search needed an endpoint.

## Kinds of things

A kind is a pair of named queries. The discover query takes no parameters and returns one row per instance with its labels and a count. The closure query takes the instance's IRI and returns its triples as `?s ?p ?o` rows.

| Kind | Discover | Closure | Paged |
| --- | --- | --- | --- |
| Concept scheme | `wrybill-schemes` | `wrybill-scheme` and `wrybill-scheme-concepts` | Yes, by concept, `LIMIT 0001` and `OFFSET 0002` |
| Ontology | `wrybill-ontologies` | `wrybill-ontology` | No |
| Concepts in no scheme | none; opened when a source has no schemes and no ontologies | `wrybill-unscheme-concepts` | Yes, by concept |
| View of a scheme | the saved views for the scheme and source | the view's own SELECT query, with the scheme closure's parameters | Yes, by concept |

The app opens a source by running both discover queries and listing what they find on the Open page, schemes and ontologies together, as choices. It opens the item the source last showed, or else the first scheme, else the first ontology, else the concepts in no scheme. Choosing an ontology reads it as an ontology; choosing a scheme reads it as SKOS. This replaced the **Style** setting and `detectStyle`, which guessed the reading from the types a document used.

An ontology's closure is every triple in the named graph that declares it with `owl:Ontology`. It is fetched in one response, because blank node labels hold only within one response and an ontology's restrictions and lists are blank nodes. A Turtle file in the page is its own named graph. An ontology an endpoint holds in its default graph is not listed.

A scheme's members are the concepts `wrybill-scheme-concepts` returns: those that name the scheme, are one of its top concepts, or are reached from a top concept through `skos:narrower` or `skos:broader`. `buildVocab` reads the closure's focus nodes as the concepts, and `buildTree` draws all of them. A resource that only appears as the object of a link, such as a broader concept outside the scheme, is not a member. [model.md](model.md) describes the rules, and the whole-document rules that `parseTurtle` still applies.

A saved view shows the override mechanism: it is a query with the scheme closure's parameters that fetches a chosen set of properties. A project that needs a different membership rule or a different closure supplies a query with the same name and parameters in its library or bundle.

## RDF in the browser

Core has its own `Quad` and `Term` types in [packages/core/src/term.ts](../packages/core/src/term.ts), shaped like RDF/JS so that n3 and Oxigraph quads satisfy them, with a factory and `quadsFromRows`, which builds triples from `?s ?p ?o` rows. Blank node labels from one response are prefixed per response, so two pages cannot share a blank node.

Turtle is written by `toTurtle` in [turtle.ts](../packages/core/src/turtle.ts), which declares only the prefixes it uses. The resource page reads `wrybill-resource`, the resource's triples and the blank nodes under it two deep, or the resource design in use ([sparql.md](sparql.md#designed-resource-queries)), and writes its Turtle snippet from those rows. The Views page's Turtle download runs the view's SELECT and writes the triples its rows describe, which are the triples the view's CONSTRUCT form returns.

n3 is used in three places, all loaded on demand from `@wrybill/core/n3`, which core's index does not export:

- The Jena-Lucene search parses `luc:config` and `luc:stats` responses, and a pasted server configuration file. The index configuration needs the prefixes the response declares, to compact property paths, and a SELECT result has none. The app loads the Jena-Lucene search, with n3, when it is first opened.
- The Open page parses the bundled examples with n3 to draw their thumbnails, and loads n3 when it is first shown.
- The `src` attribute of `<wrybill-canvas>` reads a Turtle file with `parseTurtle`, so an embedded canvas does not need a SPARQL store.
- The Styles page reads its sample with `parseTurtle`.

The CLI reads a file through Oxigraph's Node build, with the same queries as the app.

A production build confirms the split. A page whose source is an endpoint or a sqlib server downloads the main chunk and its CSS only. A page with Turtle in it also downloads Oxigraph's JavaScript, the adapter and the WebAssembly. The Jena-Lucene search adds its own chunk and n3's, and the Open page adds n3's. The adapter's own import of `oxigraph` produces a second Oxigraph chunk that is never requested, because wrybill gives the adapter a store.

[docs/plans/2026-10-22-reuse.md](plans/2026-10-22-reuse.md) is affected: a project that copies core installs `@sparql-query-lib/runtime`, and installs `oxigraph` and its adapter only if it opens Turtle in the page. It needs n3 only for the Jena-Lucene search, the Open page's example thumbnails or the canvas's `src` attribute.

## Search

The split is unchanged. Client search with MiniSearch serves closure pages. The backend search queries serve every source, including a store in the page. Lucene search needs the `luc:` property functions, so it works only against a Fuseki endpoint with jena-facet. The Jena-Lucene search runs `wrybill-lucene-config` and shows its "no text index" state when that fails; `Runner` has no capability field.

## Reference data

Small vocabularies and ontologies that a project's data refers to are provided as files. In the page, `storeSource` takes several documents, each in its own graph, and the same queries see them all; the app's tabs load one document each. With a server they are already in the backend. Labels for IRIs outside the loaded data come from the label cache, after the current source, as [packages/app/src/labels.ts](../packages/app/src/labels.ts) describes.

## Static export

A page that must run with no server can use the store in the page with the data files beside it. A separate export that runs the closure queries once and serves their results as files is not planned. It would answer only the discover and closure queries, so the query pages would not work.

## Measurements

Measured on 2026-10-22 on one Linux workstation, with generated SKOS files: each concept has a label, an altLabel, a definition, a notation and one broader concept, ten to a parent. The browser figures are from Chrome against `vite preview` and a file server on the same machine.

Downloads for Turtle in the page:

| File | Size | Compressed (gzip) |
| --- | --- | --- |
| Oxigraph WebAssembly | 4,049 KB | 1,467 KB |
| Oxigraph JavaScript | 21 KB | 5 KB |
| sqlib adapter | 1 KB | 0.6 KB |

In Node, by stage:

| Concepts | n3 whole-document reader | Store load | Closure in pages of 1,000 | Closure in one page |
| --- | --- | --- | --- | --- |
| 1,000 | 27 ms | 39 ms | 59 ms | 43 ms |
| 5,000 | 104 ms | 61 ms | 334 ms | 185 ms |
| 20,000 | 328 ms | 240 ms | 3,592 ms | 750 ms |

In the browser, with one page:

| Concepts | Fetch, store, discover and closure | First canvas after navigation |
| --- | --- | --- |
| 1,000 | 62 ms | 0.9 s |
| 5,000 | 246 ms | 1.9 s |
| 20,000 | 1.1 s | 5.8 s |

The store reads a file more slowly than the n3 reader did: about 1 s against 0.33 s at 20,000 concepts in Node. The store runs on the main thread, so the page does not respond while it loads and queries. At 5,000 concepts that is about a quarter of a second. Most of the time to the first canvas at 20,000 concepts is building and drawing the canvas, which does not depend on the source.

The store stays on the main thread. Moving it to a Web Worker is worth doing if Turtle files beyond about 10,000 concepts are opened in the page; the queries would not change.

For the three examples in `examples/`, the store path draws the same tree as the whole-document reader in English and French, and the CLI's SVG of `rock-types.ttl` is byte-for-byte the same. A test in [test/sources.test.ts](../test/sources.test.ts) checks the trees.

## Open points

- Whether `luc:config` can be read as rows with the prefixes carried some other way, which would remove n3 from the Jena-Lucene search.
- A sqlib library used with option 3 must hold every query in queries.ts under its name, including the ones added with this design: `wrybill-unscheme-concepts`, `wrybill-ontologies`, `wrybill-ontology` and `wrybill-resource`. Option 3 was checked against a local stand-in for the sqlib API (`.stack/check/mock-sqlib.ts`, not committed), not against a sqlib server.

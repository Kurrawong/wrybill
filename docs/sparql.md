# Reading vocabularies and ontologies with SPARQL

wrybill reads everything it shows with the named SPARQL queries in [packages/core/src/sparql/queries.ts](../packages/core/src/sparql/queries.ts), whatever the source: an endpoint, a sqlib server, or Turtle loaded into a store in the page. [architecture.md](architecture.md) explains how a source is chosen and how its queries run.

## Discover and closure queries

| Query | Type | Parameters | Returns |
| --- | --- | --- | --- |
| `wrybill-schemes` | SELECT | none | Each `skos:ConceptScheme`, one row per label (`skos:prefLabel`, `dcterms:title`, `rdfs:label` or `schema:name`), with the number of concepts that name it with `skos:inScheme` |
| `wrybill-ontologies` | SELECT | none | Each `owl:Ontology` declared in a named graph, one row per label, with the number of classes and properties that graph types |
| `wrybill-scheme` | SELECT | `?scheme` | Every triple whose subject is the scheme, as `?s ?p ?o` rows |
| `wrybill-scheme-concepts` | SELECT | `?scheme`, `LIMIT 0001`, `OFFSET 0002` | Every triple about one page of the scheme's concepts, as `?s ?p ?o` rows |
| `wrybill-unscheme-concepts` | SELECT | `LIMIT 0001`, `OFFSET 0002` | Every triple about one page of the concepts in no scheme, as `?s ?p ?o` rows |
| `wrybill-ontology` | SELECT | `?ontology` | Every triple in the named graph that declares the ontology, as `?s ?p ?o` rows, in one response |
| `wrybill-resource` | SELECT | `?resource` | The triples about one resource and about the blank nodes it names, two deep, as `?s ?p ?o` rows |
| `wrybill-referrers` | SELECT | `?resource`, `LIMIT 0001`, `OFFSET 0002` | One page of the resources that refer to one resource, and by which property. There is no ORDER BY, so pages rely on the store returning rows in the same order each time. |

A concept belongs to a scheme when it names the scheme with `skos:inScheme` or `skos:topConceptOf`, when the scheme names it with `skos:hasTopConcept`, or when it is reachable from a top concept through `skos:narrower` or `skos:broader`. Pages are ordered by concept IRI, and loading stops at the first page with fewer concepts than the page size: 1,000 for an endpoint or a sqlib server, and 1,000,000 for a store in the page, where one query is faster than many. Blank node labels in a SELECT result hold only within one response, so the app prefixes them per response. The fetched triples then go through the model described in [model.md](model.md).

A concept is in no scheme when it is typed `skos:Concept` or is the subject of `skos:broader`, `skos:narrower` or `skos:related`, names no scheme with `skos:inScheme` or `skos:topConceptOf`, and is named by no scheme with `skos:hasTopConcept`. The app reads these only when a source has no schemes and no ontologies, and draws them under a root called "All concepts".

The count in the scheme list counts only `skos:inScheme`, so a scheme whose concepts are linked only through top concepts can show a smaller number than it draws.

## Requirements on an endpoint

- It must accept a query as an HTML form POST (`query=…`) and return SPARQL Results JSON for SELECT. These are the SPARQL 1.1 Protocol defaults. Only the Lucene queries are CONSTRUCT; for those it must return Turtle or N-Triples.
- In the browser, it must allow cross-origin requests from the page (CORS). A form POST needs no preflight request. The CLI has no such requirement. When a browser cannot reach an endpoint, it cannot tell a CORS refusal from a network failure, so the app reports both the same way.
- Property paths (`+`) must be supported, which SPARQL 1.1 requires.
- An ontology is listed only when an `owl:Ontology` is declared in a named graph, and its closure is that graph.

## Prefixes

SELECT results carry no prefix declarations. wrybill declares well-known ones (`skos`, `rdf`, `rdfs`, `owl`, `xsd`, `dcterms`, `schema`, `prov`, `dcat`) and, when at least half the subjects' IRIs start with the scheme or ontology IRI followed by `/` or `#`, the empty prefix for that namespace, so a concept shows as `:granite`. Turtle in the page adds the prefixes the file declares, read from its `@prefix` and `PREFIX` lines; a namespace the file names keeps the file's prefix. A concept with no notation and no prefixed name shows no second line on its card; its IRI is in the tooltip and the details panel.

## Relation to sqlib

Every query wrybill runs is a [sqlib](https://github.com/recalcitrantsupplant/sqlib) parameterised query, written in wrybill and run with sqlib's execution model; [architecture.md](architecture.md#where-the-query-text-lives) explains where the text lives and who substitutes it. A `VALUES` clause whose only row is all `UNDEF` is a parameter, matched to an argument by its variable names, and `LIMIT 000n` / `OFFSET 000n` are named page parameters. Pages call a query by name with arguments, through the `Runner` interface in [packages/core/src/sparql/client.ts](../packages/core/src/sparql/client.ts). Two runners implement it, in [runners.ts](../packages/core/src/sparql/runners.ts):

| Runner | Applies the arguments | Runs the query on |
| --- | --- | --- |
| `RuntimeRunner` | `@sparql-query-lib/runtime`, from an export bundle | a SPARQL endpoint, with `endpointExecutor`, or an Oxigraph store in the page, made by `storeSource` in [store.ts](../packages/core/src/sparql/store.ts) |
| `SqlibRunner` | a sqlib server, through `POST /execute` | the sqlib backend it is given |

`RuntimeRunner` uses the bundle in `packages/core/src/sparql/bundle.generated.ts`, which `pnpm bundle` builds from queries.ts. A test fails when the two differ. A bundle exported from a sqlib library that holds the same queries under the same names can be passed to `RuntimeRunner` instead.

The app's **SPARQL** tab runs queries with `RuntimeRunner` against the endpoint typed in, labelled **Direct**. When a sqlib server is configured, the tab also offers **sqlib**, which uses `SqlibRunner`:

```sh
VITE_SQLIB_API=https://sqlib.example.org/api VITE_SQLIB_LIBRARY=urn:sqlib:library:wrybill \
  VITE_SQLIB_BACKEND=urn:sqlib:backend:main pnpm dev
```

`SqlibRunner` finds each query's stored IRI by name in its library's export bundle, so the library must hold every query in queries.ts under its name, with the same text. sqlib cannot import a bundle, so the queries are saved into the library one at a time with `POST /queries` and `POST /queries/{id}/versions`, as `saveSqlibQuery` does, and saved again when queries.ts changes. The queries whose text depends on an index configuration, and saved views, go to the server's `POST /sparql` with their arguments. **Save to sqlib** on the Views page stores a view as a query in the library, with `POST /queries` and then `POST /queries/{id}/versions`; saving it again adds a version.

`@sparql-query-lib/runtime` and `@sparql-query-lib/runtime-oxigraph` are not on the npm registry yet. Until they are, `pnpm-workspace.yaml` links them to a sqlib checkout beside this one, at `../sqlib/packages/runtime` and `../sqlib/packages/runtime-oxigraph`, which must be built.

## Lucene search queries

The Jena-Lucene scope of the Search page runs these named queries against a jena-facet (fuseki-lucene-shacl) endpoint. `wrybill-lucene-config` and `wrybill-lucene-stats` are CONSTRUCT queries, parsed with n3, which the app loads with that scope. Every value a property function such as `luc:query` takes is a variable bound by its own `VALUES` parameter. The property functions reject an unbound argument, so a caller must give every parameter. Strings are plain literals and numbers are `xsd:integer`.

| Query | Type | Parameters | Returns |
| --- | --- | --- | --- |
| `wrybill-lucene-config` | CONSTRUCT | `?selector` | One index's configuration, from `luc:config` |
| `wrybill-lucene-stats` | CONSTRUCT | `?selector` | Figures about one index's contents, from `luc:stats` |
| `wrybill-lucene-hits` | SELECT | `?index`, `?fields`, `?text`, `?filter`, `?sort`, `?limit`, `?offset` | One page of hits, with each entity's types |
| `wrybill-lucene-hits-matches` | SELECT | as `wrybill-lucene-hits` | The same, with the fields the query string matched, from `luc:match` |
| `wrybill-lucene-facets` | SELECT | `?index`, `?fields`, `?text`, `?facets`, `?filter`, `?maxValues` | Value and range counts, from `luc:facet` |
| `wrybill-lucene-entities` | SELECT | `?index`, `?text`, `?filter`, `?limit` | Matching entities of an index, for term lists and lookups that read the reference index |
| `wrybill-lucene-coverage` | SELECT | `?index`, `?sample` | How many of a sample of entities have a value for each predicate |
| `wrybill-entity-values` | SELECT | `?entity`, `?p` | The values of some predicates for some entities, for result cards |
| `wrybill-scheme-members` | SELECT | `?scheme`, `LIMIT 0001` | The concepts of some schemes, for term lists |

The hits and the facet counts are separate requests. `luc:facet` does not reuse the search `luc:query` ran, even in the same query, and most facet groups use a different filter from the hits.

Two queries depend on the index configuration and have no fixed text. The bounds of a histogram (`boundsQuery`) and the suggestions for a prefix field (`suggestQuery`) read a field's values through its property paths, which come from the index's SHACL shapes. SPARQL cannot take a property path as a parameter, so the paths are written into the text, and every other value is a parameter. The text is fixed for a given index configuration.

A term list whose source is a query the user wrote runs that query as written.

None of these queries reads labels. The page asks the label cache for the label of each IRI it shows, as described in [packages/app/src/labels.ts](../packages/app/src/labels.ts).

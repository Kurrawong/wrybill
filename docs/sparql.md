# Reading vocabularies and ontologies with SPARQL

wrybill reads everything it shows with the named SPARQL queries in [packages/core/src/sparql/queries.ts](../packages/core/src/sparql/queries.ts), whatever the source: an endpoint, a sqlib server, or Turtle loaded into a store in the page. [architecture.md](architecture.md) explains how a source is chosen and how its queries run.

## Discover and closure queries

| Query | Type | Parameters | Returns |
| --- | --- | --- | --- |
| `wrybill-schemes` | SELECT | none | Each `skos:ConceptScheme`, one row per label (`skos:prefLabel`, `dcterms:title`, `rdfs:label` or `schema:name`), with the number of concepts that name it with `skos:inScheme` |
| `wrybill-ontologies` | SELECT | none | Each `owl:Ontology` declared in a named graph, one row per label, with the number of classes and properties that graph types |
| `wrybill-classes` | SELECT | none | Each class with named instances and how many, leaving out the classes that describe vocabularies themselves (concept schemes, collections, ontologies, OWL and RDFS classes and properties). No labels; the label cache gives them |
| `wrybill-class-members` | SELECT | `?class`, `LIMIT 0001`, `OFFSET 0002` | Every triple about one page of a class's instances, as `?s ?p ?o` rows |
| `wrybill-scheme` | SELECT | `?scheme` | Every triple whose subject is the scheme, as `?s ?p ?o` rows |
| `wrybill-scheme-collections` | SELECT | `?scheme` | Every triple about the scheme's `skos:Collection` and `skos:OrderedCollection` resources, and the nodes of each `skos:memberList`, as `?s ?p ?o` rows, in one response |
| `wrybill-scheme-concepts` | SELECT | `?scheme`, `LIMIT 0001`, `OFFSET 0002` | Every triple about one page of the scheme's concepts, as `?s ?p ?o` rows |
| `wrybill-unscheme-concepts` | SELECT | `LIMIT 0001`, `OFFSET 0002` | Every triple about one page of the concepts in no scheme, as `?s ?p ?o` rows |
| `wrybill-ontology` | SELECT | `?ontology` | Every triple in the named graph that declares the ontology, as `?s ?p ?o` rows, in one response |
| `wrybill-resource` | SELECT | `?resource` | The triples about one resource and about the blank nodes it names, two deep, as `?s ?p ?o` rows. The resource page no longer runs it by default; it runs the default resource design, which is `DESCRIBE` ([Designed resource queries](#designed-resource-queries)). `loadResource` still runs it. |
| `wrybill-referrers` | SELECT | `?resource`, `LIMIT 0001`, `OFFSET 0002` | One page of the resources that refer to one resource, and by which property. There is no ORDER BY, so pages rely on the store returning rows in the same order each time. |

A concept belongs to a scheme when it names the scheme with `skos:inScheme` or `skos:topConceptOf`, when the scheme names it with `skos:hasTopConcept`, or when it is reachable from a top concept through `skos:narrower` or `skos:broader`. Pages are ordered by concept IRI, and loading stops at the first page with fewer concepts than the page size: 1,000 for an endpoint or a sqlib server, and 1,000,000 for a store in the page, where one query is faster than many. Blank node labels in a SELECT result hold only within one response, so the app prefixes them per response. The fetched triples then go through the model described in [model.md](model.md).

A class's members are its named instances, whatever their properties. `wrybill-classes` counts every typed resource in the source, so on a large endpoint it is the slowest discover query; when it fails, the source still lists its schemes and ontologies. `wrybill-class-profile` and `wrybill-class-sample-size` profile a class's instances for the designer, as `wrybill-profile` and `wrybill-sample-size` do for a scheme. The Model page reads a class's sample with `wrybill-class-profile` and `wrybill-class-links`, which gives, for each property whose values are typed nodes, the types and how many instances link to each, and for SKOS concepts a scheme they are in ([model-view.md](model-view.md)).

A concept is in no scheme when it is typed `skos:Concept` or is the subject of `skos:broader`, `skos:narrower` or `skos:related`, names no scheme with `skos:inScheme` or `skos:topConceptOf`, and is named by no scheme with `skos:hasTopConcept`. The app reads these only when a source has no schemes and no ontologies, and draws them under a root called "All concepts".

A collection belongs to a scheme when it names the scheme with `skos:inScheme`, or when one of its members names the scheme or is one of its top concepts. The collections are read with the scheme's own triples, before the concept pages, and are not concepts: `buildVocab` reads them from the triples by type, and `buildTree` draws each one whose members share a parent as an array under that parent ([model.md](model.md)). A scheme loaded through a view reads its collections the same way, beside the view's query.

The count in the scheme list counts only `skos:inScheme`, so a scheme whose concepts are linked only through top concepts can show a smaller number than it draws.

## Designed resource queries

**Design** on a resource page opens a drawer that writes the resource page's query from a few controls, in [packages/core/src/designs/resource.ts](../packages/core/src/designs/resource.ts). The page reads again shortly after each change: 150 ms after it for Turtle in the page, 700 ms for an endpoint or a sqlib server. The generated SPARQL shows below the page and cannot be edited there; the controls are the only way to change it. A designed query runs as text, as a saved view does. A design applies to every resource page of the source it is saved against, and is listed on the Views page with the kind `resource`.

A source with no saved resource design uses the default design, `DEFAULT_RESOURCE_DESIGN`: the **Describe** form with **Inbound references** on. The page then sends `DESCRIBE ?resource` and runs `wrybill-referrers`. The store decides what `DESCRIBE` returns; Apache Jena Fuseki and Oxigraph return the resource's triples and the blank nodes under it. A saved design keeps the form it was saved with, so a source with a saved **Triples** design still selects triples. To read triples for a source without a saved design, choose **Triples** and save the design.

| Control | Effect on the query |
| --- | --- |
| Form | **Triples** selects `?s ?p ?o` rows under the controls below. **Describe** sends `DESCRIBE ?resource`, and the store decides which triples to return; the property and blank node controls are hidden, and only **Inbound references** applies. |
| Properties | **All** reads every property of the resource. **Only** reads the ticked properties, with a `VALUES` block on the predicate. **All except** reads every property but the ticked ones, with `FILTER(?p NOT IN (…))`. The list offers the properties the resource has under the default design, and a field adds any other property IRI. The choice applies to the resource's own properties; a blank node under a kept property keeps all of its own. |
| Blank nodes | How many levels of blank nodes to read under the resource, from 0 to 3. Each level is one more `UNION` branch. |
| Inbound references | Whether the page also runs `wrybill-referrers`, unchanged. |

The resource IRI stays a parameter, `VALUES ?resource { UNDEF }`. The chosen property IRIs and the depth are written into the text, and change only when the design is saved again.

All except uses `NOT IN` rather than `MINUS`. `MINUS` evaluates a second graph pattern and removes the solutions compatible with it. `NOT IN` compares the predicate each row has already bound against the list, which is all the exclusion needs and costs one comparison per row.

A saved design whose text no longer matches its settings, for example one changed in a sqlib library, still runs as written. The designer marks it "edited outside wrybill" and starts its controls from the default instead of rewriting it.

## Requirements on an endpoint

- It must accept a query as an HTML form POST (`query=…`) and return SPARQL Results JSON for SELECT. These are the SPARQL 1.1 Protocol defaults. Only the Lucene queries are CONSTRUCT; for those it must return Turtle or N-Triples.
- In the browser, it must allow cross-origin requests from the page (CORS). A form POST needs no preflight request. The CLI has no such requirement. When a browser cannot reach an endpoint, it cannot tell a CORS refusal from a network failure, so the app reports both the same way. A request that fails without an HTTP status after 20 seconds or more is reported as a timeout instead: some endpoints stop a long query by dropping the connection or cutting off a response they have started, which the browser also reports as a network failure.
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

## Designed search

The SPARQL scope of the Search page runs the named `wrybill-search` queries until a search design is in use. A design is chosen in the **Design** drawer on that scope, and wrybill writes its three queries, hits, count and schemes, with `searchQueries` in [packages/core/src/designs/search.ts](../packages/core/src/designs/search.ts). The drawer shows the queries read only; the controls are the only way to change them. Each change puts the design in use unsaved and runs the search again, after 150 ms for Turtle in the page and 700 ms for an endpoint or a sqlib server. A saved design is stored like a saved view, with kind `search`, under the source's key, and holds the hits query with its settings line.

| Control | Setting | Effect |
| --- | --- | --- |
| Properties | a weight from 0 to 5 per property | The literal values of these properties are matched. A weight of 0 leaves the property out. **Add** takes another property IRI, or a prefixed name with a well-known prefix. |
| Match | a score from 0 to 2 per test | Exact (`=`), Starts with (`STRSTARTS`), Word starts with (`CONTAINS` of the text after a space) and Contains (`CONTAINS`). A score of 0 leaves the test out. |
| Ignore case | on or off | Both the value and the text go through `LCASE`. |
| Concept score | Sum or Best | `SUM` or `MAX` of a concept's matched values, grouped by `?c`. |
| Length | strength b from 0 to 1, typical length L in characters | Divides each value's score by a length factor. |
| Concepts only | on or off | Requires `?c a skos:Concept`. |

A value v of property p scores `weight(p) × (sum of the scores of the tests v passes) / (1 − b + b × len(v) / L)`, and a concept scores the sum, or the maximum, of its values' scores. Values that pass no test are dropped before grouping. A design with no property or no test turned on cannot be written, and the drawer shows that instead of the queries.

The tests are terms of one sum in one `BIND`, one `IF` per test, rather than one `UNION` branch per test. Each branch would match the triple pattern and scan the values again, so four tests would read the labels four times; terms of a sum read each value once.

The length factor is BM25's length normalisation, so a short label that matches scores more than a long definition that matches. Nothing else of BM25 is there: no term frequency and no inverse document frequency, which need an index that a SPARQL source does not offer. With b at 0 the factor is left out of the text.

A hidden label (`skos:hiddenLabel`) can match, and the hits query returns `""` as its `?matched` value instead of the label, so a hidden label is never shown. Hits carry no labels; the page asks the label cache for them. `?q`, `?in`, `LIMIT 0001` and `OFFSET 0002` are parameters, as in `wrybill-search`. The properties, weights and scores are written into the text when the design is saved.

A saved design whose text is not what its settings line generates, because it was edited in a sqlib library for example, still runs as saved. The drawer marks it "edited outside wrybill" and starts its controls from the default, and saving them makes a new design.

## Lucene search queries

The Jena-Lucene scope of the Search page runs these named queries against a jena-facet (fuseki-lucene-shacl) endpoint. `wrybill-lucene-config` and `wrybill-lucene-stats` are CONSTRUCT queries, parsed with n3, which the app loads with that scope. Every value a property function such as `luc:query` takes is a variable bound by its own `VALUES` parameter. The property functions reject an unbound argument, so a caller must give every parameter. Strings are plain literals and numbers are `xsd:integer`.

| Query | Type | Parameters | Returns |
| --- | --- | --- | --- |
| `wrybill-lucene-config` | CONSTRUCT | `?selector` | One index's configuration, from `luc:config` |
| `wrybill-lucene-stats` | CONSTRUCT | `?selector` | Figures about one index's contents, from `luc:stats` |
| `wrybill-lucene-hits` | SELECT | `?index`, `?fields`, `?text`, `?filter`, `?sort`, `?limit`, `?offset` | One page of hits, with each entity's types |
| `wrybill-lucene-hits-matches` | SELECT | as `wrybill-lucene-hits` | The same, with the fields the query string matched, from `luc:match` |
| `wrybill-lucene-hits-after` | SELECT | as `wrybill-lucene-hits`, and `?after` | One page of hits paged by cursor: `?after` is `"*"` to start, or a hit's `?cursor` to continue after it, and `?offset` counts from there |
| `wrybill-lucene-hits-matches-after` | SELECT | as `wrybill-lucene-hits-after` | The same, with the fields the query string matched |
| `wrybill-lucene-facets` | SELECT | `?index`, `?fields`, `?text`, `?facets`, `?filter`, `?maxValues` | Value and range counts, from `luc:facet` |
| `wrybill-lucene-facets-mode` | SELECT | as `wrybill-lucene-facets`, and `?countMode` | The same, with `luc:facet`'s count mode: `"sideways"` counts each field the filter selects on without its own selection, where the endpoint can |
| `wrybill-lucene-entities` | SELECT | `?index`, `?text`, `?filter`, `?limit` | Matching entities of an index, for term lists and lookups that read the reference index |
| `wrybill-lucene-coverage` | SELECT | `?index`, `?sample` | How many of a sample of entities have a value for each predicate |
| `wrybill-entity-values` | SELECT | `?entity`, `?p` | The values of some predicates for some entities, for result cards |
| `wrybill-scheme-members` | SELECT | `?scheme`, `LIMIT 0001` | The concepts of some schemes, for term lists |

The page pages its hits by cursor. Each page keeps the `?cursor` of its last hit, and the next page continues after it; a page further on continues after the nearest page whose cursor is known and skips the pages between with `?offset`. A changed search, filter, sort or page size starts again from `"*"`. When an endpoint refuses the eighth argument of `luc:query` and the same search by offset succeeds, the page pages that endpoint by offset with `wrybill-lucene-hits`.

The hits and the facet counts are separate requests. `luc:facet` does not reuse the search `luc:query` ran, even in the same query. The facet counts are one `wrybill-lucene-facets-mode` call with `"sideways"` under the whole filter, plus one call for each selected list whose field the endpoint does not count sideways: a level of an `idx:facetHierarchy`, as a nested list uses, or a field in an `idx:nested` scope. That call leaves out the list's own clauses. An endpoint whose `luc:facet` refuses the count mode gets `wrybill-lucene-facets` calls instead, one for each selected list and one shared.

Two queries depend on the index configuration and have no fixed text. The bounds of a histogram (`boundsQuery`) and the suggestions for a prefix field (`suggestQuery`) read a field's values through its property paths, which come from the index's SHACL shapes. SPARQL cannot take a property path as a parameter, so the paths are written into the text, and every other value is a parameter. The text is fixed for a given index configuration.

A term list whose source is a query the user wrote runs that query as written.

None of these queries reads labels. The page asks the label cache for the label of each IRI it shows, as described in [packages/app/src/labels.ts](../packages/app/src/labels.ts).

## Search form value sources

In the Jena-Lucene form designer, a term list or lookup takes its values from one of three sources. The designer assumes an instance index, which holds the records searched, beside a reference index, which holds the controlled terms the records use.

| Source | Values | Query |
| --- | --- | --- |
| Instance data | The field's values in the instance index, with their counts. Suited to values too many or too varied to be reference data, such as identifiers typed ahead with an edge-n-gram field | `luc:facet` on the instance index |
| Reference data | Entities of the reference index whose chosen field has the ticked values, such as the terms whose `scheme` is a given scheme. The fields offered are the reference index's KEYWORD fields, read with `luc:config`; each one's tooltip names the SHACL path that feeds it, such as `skos:inScheme` for a scheme field or `rdf:type` for a term type | `wrybill-lucene-entities` on the reference index |
| SPARQL query | The `?value` and `?label` rows of a SELECT written in the designer, run as written on the endpoint. It also covers a setup without a reference index | The text written |

Concept schemes read with `skos:inScheme` over SPARQL were a fourth source. A scheme is reference data, so when a form opens, each list that used it moves to Reference data, on the reference index's KEYWORD field fed by `skos:inScheme`, with the same schemes (`migrateSchemeSources` in core). The two differ only where the reference index does not index every concept of a scheme. A list stays on concept schemes, and keeps working, when the reference index has no such field.

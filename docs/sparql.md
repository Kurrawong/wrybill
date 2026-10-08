# Reading vocabularies from a SPARQL endpoint

wrybill reads a concept scheme from a SPARQL endpoint with three queries, defined in [packages/core/src/sparql/queries.ts](../packages/core/src/sparql/queries.ts). The app's **SPARQL** source and the CLI's `--endpoint` option both use them.

| Query | Type | Parameters | Returns |
| --- | --- | --- | --- |
| `wrybill-schemes` | SELECT | none | Each `skos:ConceptScheme`, one row per label (`skos:prefLabel`, `dcterms:title`, `rdfs:label` or `schema:name`), with the number of concepts that name it with `skos:inScheme` |
| `wrybill-scheme` | CONSTRUCT | `?scheme` | Every triple whose subject is the scheme |
| `wrybill-scheme-concepts` | CONSTRUCT | `?scheme`, `LIMIT 0001`, `OFFSET 0002` | Every triple about one page of the scheme's concepts |

A concept belongs to the scheme when it names the scheme with `skos:inScheme` or `skos:topConceptOf`, when the scheme names it with `skos:hasTopConcept`, or when it is reachable from a top concept through `skos:narrower` or `skos:broader`. Pages are ordered by concept IRI, and loading stops at the first page with fewer concepts than the page size (1,000). The fetched triples then go through the same model as Turtle input, described in [model.md](model.md).

The count in the scheme list counts only `skos:inScheme`, so a scheme whose concepts are linked only through top concepts can show a smaller number than it draws.

## Requirements on the endpoint

- It must accept a query as an HTML form POST (`query=…`) and return SPARQL Results JSON for SELECT and Turtle or N-Triples for CONSTRUCT. These are the SPARQL 1.1 Protocol defaults.
- For the app, it must allow cross-origin requests from the page (CORS). The CLI has no such requirement. When a browser cannot reach an endpoint, it cannot tell a CORS refusal from a network failure, so the app reports both the same way.
- Property paths (`+`) must be supported, which SPARQL 1.1 requires.

## Prefixes

Query results carry no prefix declarations. wrybill declares well-known ones (`skos`, `rdf`, `rdfs`, `owl`, `xsd`, `dcterms`, `schema`, `prov`, `dcat`) and, when at least half the concepts' IRIs start with the scheme IRI followed by `/` or `#`, the empty prefix for that namespace, so a concept shows as `:granite`. A concept with no notation and no prefixed name shows no second line on its card; its IRI is in the tooltip and the details panel.

## Relation to sqlib

The queries use [sqlib](https://github.com/recalcitrantsupplant/sqlib)'s parameter conventions: a `VALUES` clause whose only row is all `UNDEF` is a parameter, matched to an argument by its variable names, and `LIMIT 000n` / `OFFSET 000n` are named page parameters. [packages/core/src/sparql/params.ts](../packages/core/src/sparql/params.ts) applies arguments to the query text the same way, so wrybill needs no sqlib installation. The same text can be stored as queries in a sqlib library, under the names above, and then run through sqlib's API or exported as a static bundle and run with `@sparql-query-lib/runtime`. wrybill's `Runner` interface in [packages/core/src/sparql/client.ts](../packages/core/src/sparql/client.ts) is where a runner for either would go.

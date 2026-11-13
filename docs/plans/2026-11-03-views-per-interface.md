# Plan: views per interface, chosen by class

Proposed 2026-11-03. Nothing in this plan has been built. [docs/views.md](../views.md) describes views as they work now.

## Decision

A view is a set of queries for one interface and one class. wrybill chooses the view from what an interface shows: the class of the items it lists, or the types of the resource it opens. A reader can switch to another view for the same interface and class, and one of them is the default.

Today a view belongs to one source and one scheme. One query feeds Canvas, Browse and List, and its settings line says which properties each of them shows. Resource and search designs apply to a whole source. Nothing is chosen by type.

## Interfaces

An interface is one of the app's pages. Canvas and Browse show the same hierarchy, so a view can name both and they share its queries: switching between them does not fetch again.

| Interface | What it shows | Class it is chosen by |
| --- | --- | --- |
| Canvas, Browse | A hierarchy of items, with bylines | The class of the items: `skos:Concept` for a scheme's members, or the class whose instances are listed |
| List | A table of items, one page at a time | As for Canvas |
| Resource | One resource and what refers to it | The resource's `rdf:type` |
| Search | Hits, facets and suggestions | The class an index targets (jena-facet), or `skos:Concept` for the SPARQL scope |
| Document | Every term of an ontology | `owl:Ontology` |
| Form | One record, entered or edited ([2026-11-06-form-builder.md](2026-11-06-form-builder.md)) | The class the form writes its records as |

## What a view holds

| Field | Contents |
| --- | --- |
| Interfaces | One or more of `canvas`, `browse`, `list`, `resource`, `search`, `document`, `form` |
| Class | A class IRI, or *any* |
| Source | One source key (see [packages/app/src/runner.ts](../../packages/app/src/runner.ts)), or every source |
| Default | Whether it is the default for its interfaces and class on its source |
| Slots | One query per slot. Each is a sqlib parameterised query that carries its own `# wrybill-design:` settings line, as designed queries do now |

The slots an interface fills:

| Interface | Slots |
| --- | --- |
| Canvas, Browse | `container` (the scheme's own triples), `items` (one page of items with their fields and hierarchy links), `collections`, `count` (optional, for progress) |
| List | `rows` (one page with the column values), `count`, `facets` |
| Resource | `triples`, `referrers` |
| Search | `hits`, `facets`, `suggest` |
| Document | `terms` |
| Form | `read` (one record's values), `write` (the SPARQL update a save runs), and one `options` slot per choice whose options are read as the person types |

A slot can be left out when another slot already gives its result; see the jena-facet section below.

## Choosing a view

For an interface showing items of class C on source S, wrybill takes the first of:

1. The view the reader chose on this interface for this class and source, remembered in the address and in the browser.
2. The default view for this interface and C on S.
3. The default view for this interface and C on every source.
4. The built-in view for this interface and C, when there is one.
5. The built-in view for this interface and *any*.

A resource with several types has a view for each type it has a view for. The most specific type wins: a type that is an `rdfs:subClassOf` of another, as the source states, comes before it. When the source states no order among them, the type that sorts first by IRI wins, so the choice is the same on every visit. The view menu lists the other types' views.

## Running a view's queries

The queries of one view run at the same time, and the interface draws each part as its slot returns: List can draw rows before the count arrives, and Search can draw hits before the facets. A view has three or four queries at most, about as many as each page sends now, for example `wrybill-scheme`, `wrybill-scheme-concepts` and `wrybill-scheme-collections` for Canvas.

A sqlib query group could run the same slots on the server, in parallel, and return one result. Two things need checking before relying on it:

- How a group combines its queries' results. If it concatenates the rows, each slot needs a variable naming it, such as `BIND("count" AS ?slot)`, so the browser can split them again.
- Whether a group's result arrives all at once. If it does, the interface cannot draw the first slot to finish before the others.

The plan is to build the browser route first and try a query group against a sqlib server once it works.

## Storage

Views stay in `localStorage` under `wrybill:views`, gaining the interface, class and default fields. On a sqlib server, a view could be a query group, or one query per slot tagged with the view, interface and class. Which of the two follows from the query group check above.

## With jena-facet

jena-facet (fuseki-lucene-shacl) builds one Lucene document per entity for each SHACL shape's `sh:targetClass`, so each index belongs to a class. When the source has an index for the class an interface shows, the built-in view for that interface can use it:

- `luc:query` returns one page of hits and `?totalHits`, so `rows` and `count` are one query. The fields for each hit can be read in the same query by joining `?entity ?p ?o` to the hits.
- `luc:facet` gives the `facets` slot. It does not reuse the search `luc:query` ran, even in the same query, so it stays a separate query (see "Lucene search queries" in [docs/sparql.md](../sparql.md)).
- A List of a large class, such as the 50,621 members of NVS P01, can then page and count from the index without a full scan.

Without an index, the built-in views use plain SPARQL, with `count` as its own `COUNT` query.

## Built-in views

| Interface | Class | Based on |
| --- | --- | --- |
| Canvas, Browse | `skos:Concept` | `wrybill-scheme`, `wrybill-scheme-concepts`, `wrybill-scheme-collections` |
| Canvas, Browse, List | *any* | `wrybill-class-members` |
| List | `skos:Concept` | The scheme's concepts with the definition column, as List shows now |
| Resource | *any* | `wrybill-resource`, `wrybill-referrers` |
| Search | `skos:Concept` | `wrybill-search`, `wrybill-search-count` |
| Search | the class an index targets | `wrybill-lucene-hits`, `wrybill-lucene-facets` |
| Document | `owl:Ontology` | `wrybill-ontology` |

## Saved views and designs

A scheme view saved before this change is read as two views for `skos:Concept` on its source: a Canvas and Browse view with its card and Browse bylines, and a List view with its columns. Its details-panel fields go to a Resource view for `skos:Concept`. A resource design becomes a Resource view for *any*, and a search design a Search view for `skos:Concept`.

A scheme view applies to one scheme today. A view for `skos:Concept` would apply to every scheme on the source unless it keeps a scheme field. Whether to keep it is an open question.

## Open questions

- Whether a view can be limited to one scheme, or to items of a class within one graph.
- How the designers change: one designer per interface, or one designer with a tab per slot.
- Which slots the reader can switch separately, such as a List whose rows come from one view and facets from another.

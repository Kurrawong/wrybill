# Views

A view says which properties of a scheme's concepts to fetch and how to show them. The view builder (**Build view…** under the source's contents, for any source) creates one; a saved view is a single SELECT query. Its settings travel inside the query, so anything that can run SPARQL can run it unchanged. The same query in CONSTRUCT form returns the source triples the view selects, for RDF export.

## Building a view

The builder profiles the scheme first: for up to 1,000 of its concepts, in IRI order, it counts how many concepts use each property, how many values there are, and their types (IRI, a language tag such as `@en`, or a datatype such as `xsd:date`). Each property then gets a role:

| Role | Effect |
| --- | --- |
| Structure | Always fetched. `rdf:type`, `skos:inScheme` and `skos:topConceptOf`, which decide what a concept is and which scheme it belongs to. |
| Label | Used as the label. Labels are taken in the order `skos:prefLabel`, `rdfs:label`, `schema:name`, `dcterms:title`. |
| Hierarchy | `skos:broader` and `skos:narrower`, which place concepts under each other. |
| Link | `skos:related`, drawn as a link between cards. |
| Card | Shown on the card after the notation or prefixed name, up to three values. |
| Details | Shown in the details panel. |
| Search only | Searched by the filter, not shown. |
| Ignore | Not fetched. |

**Required** marks a property every concept should have. A concept without it keeps its place in the canvas and gets a badge with the number of required properties it lacks; the details panel names them. The builder shows how many sampled concepts lack each required property.

## The query

`buildViewQuery` in [packages/core/src/view.ts](../packages/core/src/view.ts) writes the query. It has the same parameters as the default query (see [sparql.md](sparql.md)): `?scheme`, the page size `LIMIT 0001` and the page start `OFFSET 0002`.

An abridged query with one field of each depth:

```sparql
SELECT ?focus ?p1 ?v1 ?n1 ?p2 ?v2 WHERE {
  {
    SELECT DISTINCT ?focus WHERE {
      VALUES ?scheme { UNDEF }
      …
    } ORDER BY ?focus LIMIT 0001 OFFSET 0002
  }
  {
  } UNION {
    VALUES (?role ?required ?p1) {
      ("card" true <http://purl.org/dc/terms/provenance>)
    }
    ?focus ?p1 ?v1 .
  } UNION {
    VALUES (?role ?required ?p1 ?p2) {
      ("details" false <https://schema.org/address> <https://schema.org/streetAddress>)
    }
    ?focus ?p1 ?n1 .
    ?n1 ?p2 ?v2 .
  }
}
```

- `?focus` is the entity a row is about. The inner subquery chooses the focus nodes and pages them, so the page size counts concepts, not rows.
- Rows are in long format, one per value. A one-step field binds `?p1 ?v1`. A two-step field reaches through an intermediate node, `?n1`, such as a blank node holding an address, and binds `?p1 ?n1 ?p2 ?v2`. Rows that share `?focus` and `?n1` belong to the same intermediate node, so two addresses on one concept keep their own street and locality.
- The empty first branch gives every focus node one row with no field, so a concept with no values for any field is still listed and can be marked as missing them.
- The `VALUES (?role ?required ?p1 …)` blocks are the field table, which holds the view's settings. sqlib substitutes only a `VALUES` clause whose only row is all `UNDEF`, so the table is data to it and the query runs unchanged there. The builder reads the table back to open a view for editing; it accepts full IRIs or prefixed names declared in the query, so the rest of the query can be edited by hand. The structure properties are always in the table.
- Missing required fields are found in the browser: a focus node lacks a field when no row has its path.
- Blank node labels in a SELECT result are only stable within one response. The app prefixes them per page so two pages cannot share a node; a blank node cannot be fetched again by a later query.

The app turns the rows into triples and builds the canvas from those. The builder profiles and lists one-step properties only; it keeps the two-step fields a saved query already has, but cannot add them. A two-step field is shown through its first property: the details panel shows the property and value pairs under the intermediate node, and the Turtle snippet includes them.

### RDF export

`viewConstruct` replaces the outer `SELECT … WHERE {` with

```sparql
CONSTRUCT {
  ?focus ?p1 ?v1 .
  ?focus ?p1 ?n1 .
  ?n1 ?p2 ?v2 .
} WHERE {
```

and keeps the rest of the query. The two depths bind different variables, and a template triple is produced only when all its variables are bound, so each row gives back exactly the source triples it came from. A blank node keeps one label throughout one response, so the structure under it holds together.

**Turtle** on the Views page gets the same triples without a CONSTRUCT, so the browser needs no RDF parser: it runs the SELECT a page at a time, turns the rows into triples as the canvas does, and writes them as Turtle, each triple once.

## Storage

Saved views are kept in the browser's `localStorage` under `wrybill:views`, each with its name, source, scheme and query. The source is the key [packages/app/src/runner.ts](../packages/app/src/runner.ts) uses: an endpoint URL, `sqlib:` for the configured sqlib server, `page:` and an example's id for Turtle in the editor, or `url:` and a URL. A view for Turtle typed into the editor applies to whatever the editor holds when it is opened. They do not leave the browser, and clearing the site's data removes them. Storage is separate for each address, including the port, so views saved at `localhost:5178` are not listed at `localhost:5180`. **Export** on the Views page writes them all to `wrybill-views.json`, a file of the form `{"wrybill": "views", "version": 1, "views": [...]}`; **Import…** adds the views in such a file, replacing any saved view with the same id. Because a view is only its query text, it can also be stored as a query in [sqlib](https://github.com/recalcitrantsupplant/sqlib) and run through its API or a static export. When a sqlib server is configured, **Save to sqlib** on the Views page does this (see [sparql.md](sparql.md)).

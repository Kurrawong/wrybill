# Views

A view says which properties of a scheme's concepts to fetch from a SPARQL endpoint and how to show them. The view builder (**Build view…** on the SPARQL source) creates one; a saved view is a single CONSTRUCT query. Its settings travel inside the query, so anything that can run SPARQL can run it unchanged.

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

- The first line is a comment, `# wrybill-view {…}`, holding the settings as JSON. The builder reads it to open a saved view for editing; nothing else depends on it.
- The query fetches the structure properties and every property whose role is not Ignore, using one `VALUES ?p { … }` list.
- The CONSTRUCT template adds triples about `<urn:wrybill:view>` that record the roles, such as `wb:view wb:card <http://purl.org/dc/terms/provenance>`, where `wb:` is `urn:wrybill:`. The app reads the roles from the results, so the query alone defines the view.
- Each required property is checked in its own `OPTIONAL { BIND(<p> AS ?missingN) FILTER NOT EXISTS { ?c <p> ?presentN } }`, which produces `?c wb:missing <p>` for a concept that lacks it. The check has to be inside an OPTIONAL: SPARQL evaluates the pieces of a query from the inside out, and a FILTER in a UNION branch would see `?c` unbound, so it would never report anything. A FILTER inside an OPTIONAL is evaluated against the concept the subquery has already bound, and each OPTIONAL adds at most one row per concept.

The `wb:` triples are removed before the data is shown, so they do not appear as concept properties or in Turtle snippets.

## Storage

Saved views are kept in the browser's `localStorage` under `wrybill:views`, each with its name, endpoint, scheme and query. They do not leave the browser, and clearing the site's data removes them. Storage is separate for each address, including the port, so views saved at `localhost:5178` are not listed at `localhost:5180`. **Export** on the Views page writes them all to `wrybill-views.json`, a file of the form `{"wrybill": "views", "version": 1, "views": [...]}`; **Import…** adds the views in such a file, replacing any saved view with the same id. Because a view is only its query text, it can also be stored as a query in [sqlib](https://github.com/recalcitrantsupplant/sqlib) and run through its API or a static export.

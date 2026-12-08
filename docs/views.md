# Views

A view says which properties of a scheme's concepts to fetch and where to show them. It is made in the scheme view designer, and a saved view is a single SELECT query. Its settings travel inside the query, so anything that can run SPARQL can run it unchanged. The same query in CONSTRUCT form returns the source triples the view selects, for RDF export.

## The designer

**Design** in the toolbar of Canvas, Stepped and List opens the designer for the open SKOS scheme, with any source; it is not offered for an ontology or for concepts in no scheme. **Design view…** on the Open page, **Edit** on the Views page and the old `/build` address open the canvas with the designer open. [packages/app/src/scheme-designer.ts](../packages/app/src/scheme-designer.ts) holds its controls, and [packages/app/src/designer.ts](../packages/app/src/designer.ts) the drawer and query pane it shares with the other designers.

The designer has three parts:

- A drawer at the right with the controls, the view in use, and a name and **Save**.
- The page itself, which stays in view. Every change rewrites the view query and reloads the scheme with it as the unsaved view, 150 ms after the last change for Turtle in the page and 700 ms for an endpoint or sqlib server, on whichever of Canvas, Stepped and List is open. The canvas keeps its focus, open cards and selection across the reload.
- A pane along the bottom showing the generated SPARQL: the view query, and for reference the `wrybill-scheme` query that reads the scheme's own triples. The SPARQL is read only. The controls are the only way to change it, so the two cannot disagree. **Copy** copies a query with its settings line.

The designer profiles the scheme when it opens: for up to 1,000 of its concepts, in IRI order, it counts how many concepts use each property. Each property is a row with a coverage bar, and a checkbox for each place it can be shown:

| Column | Effect |
| --- | --- |
| Canvas | A byline under each card's label on the canvas: the property's values after the notation. In the nested layout a leaf is a one-line row, so the byline follows the label there. |
| Stepped | A byline under each row in Stepped, in both densities. |
| List | A column in List. |
| Details | A row in the details panel. |
| Search | Searched by the filter, not shown. |
| Req. | Required: every concept should have it. A concept without it keeps its place and gets a badge with the number of required properties it lacks; the details panel names them. |

A byline shows up to three values, then "+N": literals in the label language, and IRIs as the label of a concept in the scheme or as a prefixed name. A property with nothing ticked is not fetched.

Some properties have a fixed part in the drawing and get a list in place of the checkboxes:

| Property | Choices |
| --- | --- |
| `skos:prefLabel` | Always the label. |
| `rdfs:label`, `schema:name`, `dcterms:title` | Label, Details or Ignore. Labels are taken in the order `skos:prefLabel`, `rdfs:label`, `schema:name`, `dcterms:title`. |
| `skos:broader`, `skos:narrower` | Hierarchy, which places concepts under each other, or Ignore. |
| `skos:related` | Link, drawn as a link between cards, Details or Ignore. |

`rdf:type`, `skos:inScheme` and `skos:topConceptOf` decide what a concept is and which scheme it belongs to. They are always fetched and are not listed.

The designer starts from the view in use. With no view in use, it starts from the default: every property in the details panel, `skos:definition` also as a List column, and `skos:altLabel` and `skos:hiddenLabel` searched. **Save** stores the design under its name and puts it in use; saving under the name of the view it started from replaces that view. The list at the top of the drawer switches the view in use, and **Delete** removes the one chosen.

### Focus nodes

The top of the drawer chooses the focus nodes, the resources the view is about. **Members** (for a class, **Instances**) is the scheme's concepts or the class's instances, as before. **SPARQL pattern** takes a SPARQL group graph pattern that binds `?focus`, such as `?focus a/rdfs:subClassOf* ?class .` for the instances of a class and its subclasses. The pattern can use the view's parameter, `?scheme` or `?class`, so the view still belongs to the item it was made for. It goes into the subquery that pages the focus nodes, in place of the membership pattern. Prefixed names it uses are declared at the top of the query. A pattern that does not name `?focus`, whose braces do not balance, or that holds an update keyword is refused with the reason, and the page keeps its last good query.

### Path fields

Under the properties, **Paths** lists the view's path fields. A path field reaches its values through other nodes: `^bh:alongBorehole/bh:lithology/skos:prefLabel` goes from a borehole back along the intervals that name it, then to each interval's rock type, then to its label. Each field has a name, which is its column heading and its row in the details panel, the same Canvas, Stepped, List, Details, Search and Req. choices as a property, and a part.

**+ Add path** opens the path builder for a new field; **Edit path** opens it for an existing one:

- Each step is a property, with **⇄** to follow it backwards (inverse, `^`) and a choice of once, 1 or more (`+`), 0 or more (`*`) or optional (`?`). Removing a step removes the steps after it too.
- **First step** and **Next step** list the properties the nodes reached so far have, from a sample of up to 50 focus nodes, most common first. Properties that point at those nodes are offered as inverse steps. A property can also be typed as an IRI or a prefixed name.
- The trace shows, for one focus node chosen from those shown, what each step reaches: up to four values, and how many more.
- The bar beside the name shows how many of the sampled focus nodes the path reaches anything from.

These queries run on samples so that a repeated step stays cheap on a large endpoint ([architecture.md](architecture.md#queries-that-are-not-in-the-library)).

### The query pane

Pointing at a control lights the lines of the query it writes: a property row lights its row in the field table, a path field its whole branch, and the focus section the subquery that chooses the focus nodes. The lit lines scroll into view.

### Edited outside wrybill

A view query starts with a settings line, `# wrybill-design: {...}`, that holds the settings it was written from (see [architecture.md](architecture.md)). The designer opens a view only when its query is pristine: exactly what the designer writes for those settings. Views saved by the earlier view builder, which wrote the same query without the settings line, also open. A query changed by hand, in a sqlib library for example, still runs. When it is the view in use, the designer shows the tag "edited outside wrybill" and starts from the default. Saving then stores a new view, so the edited one is never overwritten.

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
- The `VALUES (?role ?required ?p1 …)` blocks are the field table. sqlib substitutes only a `VALUES` clause whose only row is all `UNDEF`, so the table is data to it and the query runs unchanged there. The property IRIs in it are chosen in the designer and written into the text; `?scheme` and the page are the only values supplied at run time. The structure properties are always in the table.
- The settings line holds what the table cannot: the surfaces each property is shown on. A field shown on the canvas, in Stepped or in List has the role `card`; one shown only in the details panel, `details`; one only searched or only required, `search`. `readViewSettings` reads the settings line, and falls back to the table for a query without one, accepting full IRIs or prefixed names declared in the query.
- Missing required fields are found in the browser: a focus node lacks a field when no row has its path.
- Blank node labels in a SELECT result are only stable within one response. The app prefixes them per page so two pages cannot share a node; a blank node cannot be fetched again by a later query.

The app turns the rows into triples and builds the canvas from those. The designer profiles and lists one-step properties; it keeps the two-step fields a saved query already has, but cannot add them. Longer paths are path fields. A two-step field is shown through its first property: the details panel shows the property and value pairs under the intermediate node, and the Turtle snippet includes them.

### Paths in the query

SPARQL cannot bind a property path to a variable, so a path field is not a row of the field table. Each one is a branch of its own, with the path written into the text:

```sparql
  } UNION {
    VALUES (?role ?required ?p1) {
      ("card" false <urn:wrybill:path:1ht9rlp23on>)
    }
    ?focus ^<https://example.org/boreholes/alongBorehole>/<https://example.org/boreholes/lithology>/<http://www.w3.org/2004/02/skos/core#prefLabel> ?v1 .
  }
```

`?p1` is bound to the field's key, an IRI under `urn:wrybill:path:` made from a 52-bit hash of the path's text (`pathKey` in view.ts), and `?v1` to each value the path reaches. The rest of wrybill therefore reads a path field as one property: its values are the key's values, a byline or column shows them, and a required path field marks a focus node it reaches nothing from. The key's name comes from the settings line, so the field is shown under its name. A path hides the nodes between its steps; a field that must keep values grouped under an intermediate node, such as the street and locality of one address, is still a two-step field.

A view with path fields or a focus pattern is written with settings version 2 (`"v":2` in the settings line). Views without them are still written as version 1, so their text does not change, and both versions open in the designer.

### RDF export

`viewConstruct` replaces the outer `SELECT … WHERE {` with

```sparql
CONSTRUCT {
  ?focus ?p1 ?v1 .
  ?focus ?p1 ?n1 .
  ?n1 ?p2 ?v2 .
} WHERE {
```

and keeps the rest of the query. The two depths bind different variables, and a template triple is produced only when all its variables are bound, so each row gives back exactly the source triples it came from. A path field's rows give one triple from the focus node to each value, with the field's key as its predicate: the path's result, not the triples along it. A blank node keeps one label throughout one response, so the structure under it holds together.

**Turtle** on the Views page gets the same triples without a CONSTRUCT, so the browser needs no RDF parser: it runs the SELECT a page at a time, turns the rows into triples as the canvas does, and writes them as Turtle, each triple once.

## Storage

Saved views are kept in the browser's `localStorage` under `wrybill:views`, each with its name, source, scheme and query. The source is the key [packages/app/src/runner.ts](../packages/app/src/runner.ts) uses: an endpoint URL, `sqlib:` for the configured sqlib server, `page:` and an example's id for Turtle in the editor, or `url:` and a URL. A view for Turtle typed into the editor applies to whatever the editor holds when it is opened. They do not leave the browser, and clearing the site's data removes them. Storage is separate for each address, including the port, so views saved at `localhost:5178` are not listed at `localhost:5180`. **Export** on the Views page writes them all to `wrybill-views.json`, a file of the form `{"wrybill": "views", "version": 1, "views": [...]}`; **Import…** adds the views in such a file, replacing any saved view with the same id. Because a view is only its query text, it can also be stored as a query in [sqlib](https://github.com/recalcitrantsupplant/sqlib) and run through its API or a static export. When a sqlib server is configured, **Save to sqlib** on the Views page does this (see [sparql.md](sparql.md)).

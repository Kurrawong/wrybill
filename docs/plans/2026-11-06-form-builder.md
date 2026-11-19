# Plan: a form builder that writes SPARQL updates

Proposed 2026-11-06. Steps 1 to 4 of [Work](#work) were built on 2026-11-06, and [docs/forms.md](../forms.md) describes the Form page as it works now. [docs/architecture.md](../architecture.md) describes how queries run, and [docs/views.md](../views.md) the designers this plan reuses.

## Decision

A form is one page with two modes. In **Use** mode it is an ordinary data-entry form: a person fills it in and presses **Save**, which runs one SPARQL update. In **Design** mode the same form, in the same layout, gains a handle on each field; selecting a field opens its settings beside it, and fields can be added, removed and reordered. **Done** returns to Use mode with the changes applied. There is no separate preview: the form being designed is the form that is used.

Each field writes its share of one update query, and that query is shown read-only in the SPARQL pane below the form, as the view designer shows its SELECT. Pointing at a field lights the lines it writes. The form's settings are kept in a `# wrybill-design:` line on that update, as for every designed query, so the update is the form's whole definition.

SHACL is not the form model and there is no SHACL form renderer. A field's settings are wrybill's own, written as JSON in the design line. SHACL export is listed under [Not planned](#not-planned).

## What exists to build on

| Need | Existing piece |
| --- | --- |
| Drawer, read-only SPARQL pane, lines lit per control | `openDesigner` and `DesignMark` in [packages/app/src/designer.ts](../../packages/app/src/designer.ts) |
| Settings line, pristine check | [packages/core/src/design.ts](../../packages/core/src/design.ts) |
| Choosing a property or path from what the data holds | the path builder in [scheme-designer.ts](../../packages/app/src/scheme-designer.ts) and `suggestSteps`, `tracePath` in [paths.ts](../../packages/core/src/sparql/paths.ts) |
| Fields seeded from a class: datatypes, ranges, `owl:oneOf` | `ModelClass` in [packages/core/src/model.ts](../../packages/core/src/model.ts), drawn on the Model page |
| Value sources for a picklist: concept schemes, a SELECT, a reference index | `ValueSource` and `Control` in [packages/core/src/facet/form.ts](../../packages/core/src/facet/form.ts), used by the Jena-Lucene search form editor |
| Typeahead over a Lucene edge-n-gram field | `suggestQuery` and `refValuesQuery` in facet/form.ts |
| Client-side search over a list | MiniSearch 7.2, as `ConceptSearch` in [packages/core/src/search.ts](../../packages/core/src/search.ts) |

Nothing in wrybill runs a SPARQL update. `Runner` has `select` and `construct` only, the page store has no write path, and `@sparql-query-lib/runtime`'s `ExportedQueryType` is `SELECT | ASK | CONSTRUCT | DESCRIBE`. The sqlib server does handle updates: its compiler finds `VALUES` parameters in an update's `WHERE` clause, and `POST /execute` runs a stored update by name with arguments. wrybill does not use sqlib's `/patches` routes.

## A form

A form is a view, in the sense of the views-per-interface plan ([2026-11-03-views-per-interface.md](2026-11-03-views-per-interface.md)): its interface is `form`, its class is the class of the records it writes, and its queries fill that interface's slots. Choosing a form for a class, a default form per source, and storage follow that plan. Until that plan is built, forms are kept with the views in `localStorage` under `wrybill:views` with kind `form`.

| Setting | Values |
| --- | --- |
| Class | The class each record is written as, with `rdf:type` |
| Record IRIs | A base IRI; each new record is the base followed by a UUID |
| Graph | Where the records go; see [Graphs](#graphs) |
| Fields | In order; see below |

## A field

| Setting | Values |
| --- | --- |
| Label | Text shown on the form |
| Path | A property, or a sequence of properties; see [Nested values](#nested-values) |
| Kind | text, number, date, IRI, or choice |
| Datatype or language | For a literal: `xsd:string`, `xsd:integer`, `xsd:date` and so on, or a language tag |
| Required | Yes or no |
| Repeats | One value or several |
| Pattern | For text: a regular expression the whole value must match |
| Range | For numbers and dates: a minimum and a maximum |
| Options | For a choice: where the options come from and when they are read; see [Choices](#choices) |
| Control | For a choice: dropdown, radio buttons, or autocomplete |
| Fixed value | A value every save writes, such as the scheme a concept is in; the field is not shown in Use mode |
| Graph | For a group of nested fields: the form's graph, or another; see [Graphs](#graphs) |

A form seeded from a class on the Model page gets one field per attribute and link: the datatype sets the kind, an `owl:oneOf` or a range class with few instances becomes a choice with fixed options, and a range that is a concept scheme becomes a choice read from that scheme.

## The queries a form generates

A form generates two queries from its settings:

- **read**, a SELECT that fetches one record's current values, with the record as `VALUES ?s { UNDEF }`. Use mode runs it to edit an existing record, and an empty form skips it.
- **write**, a `DELETE … INSERT … WHERE` update. Each field adds a `VALUES ?field { UNDEF }` parameter, an `OPTIONAL` that binds the old value, a line in each template, and its guards as `FILTER`s.

For a form with a name and a phone number that writes to a review graph, the write query is:

```sparql
# wrybill-design: {...}
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX schema: <https://schema.org/>
DELETE { GRAPH <https://example.org/graph/review> {
  ?s schema:name ?name_old . ?s schema:telephone ?phone_old .
  ?s dcterms:modified ?modified_old . ?s dcterms:contributor ?contributor_old . } }
INSERT { GRAPH <https://example.org/graph/review> {
  ?s a schema:Person . ?s schema:name ?name . ?s schema:telephone ?phone .
  ?s dcterms:created ?created . ?s dcterms:modified ?now . ?s dcterms:contributor ?authUser .
  ?s dcterms:conformsTo ?form . } }
WHERE {
  VALUES ?s { UNDEF }
  VALUES ?name { UNDEF }
  VALUES ?phone { UNDEF }
  VALUES (?now ?form) { (UNDEF UNDEF) }
  VALUES ?authUser { UNDEF }
  OPTIONAL { GRAPH <https://example.org/graph/review> { ?s schema:name ?name_old } }
  OPTIONAL { GRAPH <https://example.org/graph/review> { ?s schema:telephone ?phone_old } }
  OPTIONAL { GRAPH <https://example.org/graph/review> { ?s dcterms:created ?created_old } }
  OPTIONAL { GRAPH <https://example.org/graph/review> { ?s dcterms:modified ?modified_old } }
  OPTIONAL { GRAPH <https://example.org/graph/review> { ?s dcterms:contributor ?contributor_old } }
  BIND(COALESCE(?created_old, ?now) AS ?created)
  FILTER(BOUND(?name))
  FILTER(!BOUND(?phone) || REGEX(STR(?phone), "^(?:\\+61 ?)?[0-9]{4} ?[0-9]{3} ?[0-9]{3}$"))
}
```

`?created_old` is re-inserted as `?created` rather than deleted, so `dcterms:created` keeps the first save's time.

Everything a person types is an argument. What the designer chose, such as a property, a pattern or a datatype, is written into the text and changes only when the form is saved again. This is the split the view designer already uses.

The record's IRI is minted in the browser, from a base the form names and a UUID, and passed as `?s`. The page then knows the new record's IRI without reading it back. A field left empty is passed as no row, so its variable is unbound: its old value is deleted and nothing is inserted.

A field with several values adds rows to its own `VALUES` table. Two repeating fields in one update would multiply rows across each other in the `WHERE` clause. The templates are sets, so the triples written are the same, but at 20 values per field the solution count grows as their product. Each repeating field therefore gets its own `DELETE … INSERT … WHERE` operation inside the same request, separated by `;`, and the single-valued fields share one.

## Validation

Every check a field has runs twice. The form runs it in the browser as the person types and marks the field. The write query holds the same check as a `FILTER`, so an update sent without the form, through sqlib's API for example, cannot write a value the form would refuse.

| Check | In the browser | In the write query |
| --- | --- | --- |
| Required | non-empty | `FILTER(BOUND(?x))` |
| Pattern | `RegExp` with `^(?:…)$` | `REGEX(STR(?x), "^(?:…)$")` |
| Datatype | lexical form, such as `YYYY-MM-DD` for `xsd:date` | `FILTER(datatype(?x) = xsd:date)` after the argument is typed |
| Range | compare | `FILTER(?x >= … && ?x <= …)` |
| Fixed options | membership in the saved list | `FILTER(?x IN (…))` with the saved list |
| Live options | the value was picked from a result | none; see below |

A pattern is checked in the browser rather than by a separate ASK query, because the browser has the value and the expression, and a round trip adds latency and nothing else. The pattern is the same text in both places, so only expressions both engines read the same way are accepted. SPARQL `REGEX` uses XPath's syntax, and Oxigraph evaluates it with Rust's `regex` crate, which has no lookaround or backreferences; XPath has no `\b`. The designer rejects lookaround, backreferences, named groups and `\b` when a pattern is entered, and anchors the expression itself, because JavaScript's `test` and SPARQL's `REGEX` both match anywhere in the string.

A `FILTER` that fails leaves the `WHERE` clause with no solutions, and the update then succeeds while writing nothing. Use mode must not report that as saved. After the update the page runs the read query, which it runs anyway to show what was stored, and compares the record's `dcterms:modified` with the `?now` it sent. The two are equal only if the update wrote: the `dcterms:modified` triple is in the same template as every other triple, so either all of them were written or none. A refusal with every browser check passing is shown as an error with the update's arguments. This check works the same on every source and needs no extra query.

Options read live from the source written to are checked in the update with `FILTER(EXISTS { … })` on scheme or class membership. Options read from another source, such as a vocabulary endpoint, cannot be checked there, since a `FILTER EXISTS` cannot see another source; checking them in the browser by running the options query with the chosen value is not built.

As built, each check also sets the HTML input's attributes, and the designer refuses pattern syntax that the HTML `pattern` attribute, JavaScript and SPARQL `REGEX` read differently. [docs/forms.md](../forms.md#checks) has the table of what runs where.

## Choices

A choice field names an options query and when it runs.

| When | Options query | Stored in the form | Control |
| --- | --- | --- | --- |
| **Fixed** | Runs when the options are set in Design mode, and again on **Read again** | The rows: IRI and label | Dropdown or radio buttons up to 15 options; autocomplete with MiniSearch beyond that |
| **Live** | Runs as the person types, with the typed text as an argument | The query and its source | Autocomplete |

Fixed suits a list that changes with the vocabulary's releases: Australian states, a code list, a short concept scheme. Live suits a list too long to ship with the page or one that changes daily, such as street names. The designer offers both and preselects Fixed when the options query returns 1,000 rows or fewer when first run. The count and the date of the last run show beside the setting, and **Read again** reruns it.

A Fixed list of IRIs gets its labels from the label cache, `@rdf-label-cache/client`, at save time, and the labels are stored with the rows. A Live query matches on label text, so it reads the label it matched on and returns it as `?match`; the label displayed for a chosen IRI still comes from the label cache.

A Live options query is a sqlib parameterised query like any other, with the typed text as `VALUES ?text { UNDEF }` and the page size as `LIMIT 0001`. The designer offers three kinds and a free-text query:

| Kind | Query | Matching |
| --- | --- | --- |
| Concepts of a scheme | `wrybill-search`, already in queries.ts | Case-insensitive substring of labels and notations |
| Designed search | A saved search design ([docs/sparql.md](../sparql.md#designed-search)) | Exact, prefix and word matches, weighted |
| Lucene | `luc:query` on a jena-facet index, or `suggestQuery` on an edge-n-gram field | See below |
| Your own | A SELECT returning `?value` and `?match`, with `?text` as a parameter | As written |

For Lucene, the designer chooses how typed text becomes a Lucene query: prefix (`term*`), fuzzy (`term~1`), or a phrase with slop (`"a b"~2`). The browser escapes Lucene's special characters in what was typed, adds the operator, and passes the result as `?text`. The query text does not change with the mode.

## Nested values

A path with more than one step, such as `schema:address/schema:addressRegion`, needs an intermediate node to write to. Fields that share a first step form a group in the form, drawn as one fieldset, and the group's node is read with the record or minted when it has none. Groups are one level deep.

Inverse steps can be written, since `^p` from `?s` to `?o` is the triple `?o p ?s`. A path with `+`, `*` or `?` names no single triple, so such a field is read-only on the form: it shows its values and adds nothing to the write query.

## Graphs

The designer chooses where a form's records go:

| Graph | Written as | Use |
| --- | --- | --- |
| Default | No `GRAPH` in the templates | A store or endpoint with one graph |
| Named | `GRAPH <iri>`, with the IRI written into the text | A review graph, or a graph per kind of record such as addresses |
| The record's own | `GRAPH ?s` | One graph per record, so a record can be replaced or dropped as a whole |
| Chosen when saving | `GRAPH ?g`, with `VALUES ?g { UNDEF }` and `FILTER(?g IN (…))` listing the graphs the designer allowed | The person saving picks the graph, such as review or published |

With **Chosen when saving**, Use mode shows the allowed graphs as a dropdown beside **Save**, preselected with the graph the record was read from, or the first in the list for a new record. The read query looks in every allowed graph. The `DELETE` template removes the record's old values from whichever allowed graph holds them, so saving to another graph moves the record rather than copying it. The `IN` list is written into the text, so a caller of the stored query cannot write to a graph the designer did not list.

A group of nested fields can name a different graph from the form, so a person record can go to a people graph and its address node to an addresses graph. The read query reads from the same graphs, so a form edits what it wrote and not copies of the same properties in other graphs. The `OPTIONAL` patterns that bind old values carry the same `GRAPH`, so a save deletes only from the graph it writes to.

The store in the page queries the union of its named graphs as its default graph (see [docs/architecture.md](../architecture.md#the-store-in-the-page)), so in the page **Default** writes to a graph wrybill names, `urn:wrybill:edits`, and the edits can be exported as Turtle apart from the loaded files. Whether a record in a named graph also shows on the other pages depends on the source: it does in the page, and on an endpoint only if its default graph is the union of its named graphs.

## Record metadata

Every save writes four properties of the record, in the record's graph:

| Property | Value |
| --- | --- |
| `dcterms:created` | The time of the first save, kept on later saves |
| `dcterms:modified` | The time of this save, replacing the last |
| `dcterms:contributor` | The person who saved, as their sqlib principal IRI, replacing the last; only when the form records who saved |
| `dcterms:conformsTo` | The form's IRI: the id of its stored query on a sqlib server, or `urn:wrybill:form:` and its local id |

The time and the form are parameters, `VALUES (?now ?form)`, filled in by the page. The person is not a parameter. The write query declares `VALUES ?authUser { UNDEF }`, a slot sqlib reserves and fills from the caller's sign-in with their principal IRI, as `GET /auth/me` returns it in `subject`. An argument that names `authUser` is refused with a 400, so a caller cannot save under someone else's name. The slot must be declared on its own, not inside another `VALUES` tuple. sqlib's `docs/guides/publishing-tools.md`, "The caller", gives the rules.

A run of a query that declares the slot with no one signed in is refused by the sqlib server (401 or 403). The runtime in the page has no sign-in: wrybill passes it `caller: null`, which gives the slot zero rows, and the `WHERE` clause then has no solutions, so nothing is written. **Record who saved** is therefore a form setting. When it is on, the write query declares the slot and the form saves only through a sqlib source with someone signed in; Use mode on any other source shows **Save** disabled with the reason in its tooltip. When it is off, the query has no slot and no `dcterms:contributor`, and the form saves on every source. The designer turns it on by default when the form is designed on a sqlib source.

The metadata keeps the last contributor only. A full history, one `prov:Activity` per save, is listed under [Not planned](#not-planned).

## Where a form writes

| Source | Runs updates by | Work |
| --- | --- | --- |
| In page (Oxigraph) | `store.update` on the page's store | A write path in [store.ts](../../packages/core/src/sparql/store.ts). The changes stay in the browser until exported as Turtle. |
| sqlib | `POST /sparql` with the write query's text and the arguments; `POST /execute` once the write query is stored in the library | `SqlibRunner.updateText` |
| Direct | An update endpoint, such as Fuseki's `/update` | A second URL per source, credentials, and CORS on that URL. Planned last. |

sqlib's runtime already has an optional `update` method on its executors, and its Oxigraph adapter offers it when the store has one, so no change to sqlib was needed. A form's write query runs as text, as a saved view does; it does not need to be in the bundle.

## Work

### 1. Core: model and generators

`packages/core/src/forms/`: the `FormField` and `Form` types, `readQuery` and `writeQuery` with `withDesign`, the graph and metadata patterns, the browser validators, and the pattern check. Tests compare generated text with fixtures, run each write query against an Oxigraph store, and check that a value the browser refuses is also not written by the update.

### 2. Updates through `Runner`

Add `update(call, params)` to `Runner`, with the store and sqlib implementations above and the runtime change in sqlib. `Direct` throws until step 6.

### 3. The form page

`/form?id=…` with **Use** and **Design**. In Design mode a field's handle opens its settings in a popover beside the field, the form's own settings (class, record IRIs, graph) sit above the first field, and the SPARQL pane below shows the write query, with **Read** as a second tab. The page reuses `designer.ts` for the pane and the line lighting, and the path builder for a field's path. Forms are listed on the Views page with **Save to sqlib**. After a save, Use mode shows the record's IRI and links to its Resource page.

### 4. Choices

Fixed lists, with the dropdown, radio and MiniSearch autocomplete controls, then Live lists with the four query kinds.

### 5. Seeding from the Model page

**New form** on a class in the Model page's details. A new form made on the Form page is already seeded from the class's instances.

### 6. Direct endpoints

An update URL and credentials per source on the Open page.

## Open questions

- Whether a project wants a person IRI from its own data as the contributor rather than the sqlib principal IRI. The two can be the same IRI. When they differ, the write query would look the person up from `?authUser`, as sqlib's approve example does with `?actor ex:signsInAs ?authUser`.
- Whether a form fits the views-per-interface abstraction once that plan is built. This plan assumes it does; the slots `read`, `write` and one `options` slot per Live choice are the form interface's.

## Checked

sqlib fills `?authUser` in a form's write query. On 2026-11-06 a write query generated by wrybill ran in sqlib's API test harness (`packages/api/test/integration/caller-slots.test.ts`, with a temporary test beside it) against an in-memory Oxigraph backend: with no sign-in, `POST /sparql` answered 403; signed in, the record got `dcterms:contributor` with the caller's principal IRI; an argument naming `authUser` was refused with a 400; the same text stored as a query and run with `POST /execute` by a second person replaced the contributor and kept `dcterms:created`; and a save with a required field empty wrote nothing.

## Not planned

- Fixed options read at build time and embedded in a static page. Dropped on 2026-11-06.
- A SHACL shape as the form's definition, or a renderer for DASH or other SHACL form vocabularies. A form could export an `sh:NodeShape` with `sh:pattern`, `sh:in` and `sh:datatype` later, since every check above has a SHACL counterpart, but nothing reads it back.
- Conditional fields, which show or hide on another field's value.
- Groups more than one level deep.
- A history of saves, one `prov:Activity` per save with its time and person. The metadata above keeps the first and last save only.
- sqlib's `/patches` routes.

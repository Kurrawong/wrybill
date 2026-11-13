# Forms

A form enters or edits one record, and saving it runs one SPARQL update. The form is designed in place: **Design** opens the designer drawer beside the same form, the form redraws as its settings change, and saving the design returns the form to use. The update and the query that reads a record back are shown read only below the form while designing. [docs/plans/2026-11-06-form-builder.md](plans/2026-11-06-form-builder.md) records why it works this way and what is still to do.

## The Form page

**Forms** in the top bar opens `/form`, which lists the forms saved for the current source and makes a new one for a class the source has instances of, or for any class IRI under **Other class…**. A new form starts with a field for each property that at least half of up to 200 sampled instances have, at most twelve, with a kind guessed from the values: IRIs give an IRI field, numeric datatypes a number field, `xsd:date` a date field, and language-tagged text a text field in that language. Labels come from the label cache.

`/form?id=…` shows a form in use. `&record=<iri>` opens a record to edit; **Records** lists the records the form has written, newest first, and **New record** clears the form. **Save** checks every field, runs the update, and reads the record back. The record's IRI is the form's **Record IRIs** base followed by a UUID.

## Designing a form

**Design** opens the drawer. With nothing selected it shows the form's settings and an outline of its fields. Clicking a field's or a group's label in the form selects it and shows its settings. **+ Field** and **+ Group** in the form add one. Pointing at a field lights the lines of the queries it writes. The name at the foot of the drawer is the form's title, and **Save** stores the form in this browser, with the views, and closes the drawer. Closing the drawer with unsaved changes asks whether to discard them.

Form settings:

| Setting | Effect |
| --- | --- |
| Class | Every record is written as an instance of it, with `rdf:type`. |
| Record IRIs | The base of new records' IRIs. `urn:uuid:` by default. |
| Graph | Where records go: **Default** (no `GRAPH`), **Named** (one graph IRI), **Own** (a graph per record, named by the record's IRI) or **On save** (one of a list, chosen beside **Save**; saving to another graph in the list moves the record). |
| Record who saved | Writes `dcterms:contributor` from the sqlib sign-in. |

Field settings:

| Setting | Effect |
| --- | --- |
| Label | Shown on the form. |
| Property | An IRI or a prefixed name; the list offers the properties the class's instances have. A property the form already writes on the same node selects that field instead of adding a second. |
| Inverse | Writes `?value property ?record`. |
| Kind | Text, Number, Date, IRI or Choice. |
| Language, Datatype | For text. A language replaces the datatype. Number fields are `xsd:integer`, `xsd:decimal` or `xsd:double`. |
| Fixed value | A value every save writes, such as the concept scheme a concept is in. The field is not shown in use. |
| Required, Repeats | A repeating field takes any number of values. |
| Pattern | For text: a regular expression the whole value must match. **Try a value** tests it. |
| Min, Max | For numbers and dates. |
| Options | For a choice: see below. |
| Group | The group whose node the field describes. |
| Name | The field's variable in the queries. |

A group is a node the record links to, such as an address: its property, an optional class for the node, and optionally a graph of its own. Its fields are drawn as one fieldset. The node is minted on the first save as the record's IRI with `#` and the group's name, and kept on later saves.

## Choices

A choice's options come from a list typed in the drawer (`value | label`, one per line), a concept scheme's concepts, a class's instances, or a SPARQL SELECT that returns `?value` and optionally `?label`. They can be read from another endpoint, named in the box under the query. Setting a scheme or class reads its options and chooses Fixed for 1,000 or fewer, Live for more.

A Fixed list is materialised: its rows, each an IRI or literal with its label, are kept in the form's design, so they travel in the write query's settings line and the page needs no query to show them. Labels for IRIs come from the label cache when the list is read. The same rows become the update's `IN` list.

| | Fixed | Live |
| --- | --- | --- |
| Read | When the options are set, and on **Read again**; up to 1,000 kept | As the person types, ten at a time, 80 ms after the last key for Turtle in the page and 250 ms otherwise |
| Kept | In the form's design | Not kept |
| In the browser | A `<select>` up to 15 options, or buttons when chosen; beyond that an autocomplete that searches the kept rows with MiniSearch (prefix, and fuzzy for words of five letters or more) | An autocomplete over the query's answers |
| In the update | `FILTER(?x IN (…))` with the kept rows | For a scheme or class read from the source written to, `FILTER(EXISTS { … })` on membership, read from the default graph and every named graph. Options from another endpoint, or from a SPARQL query, have no check in the update. |

Live options for a scheme use `wrybill-search`; for a class, `wrybill-form-class-search`, which matches labels, names and notations; a SPARQL query reads the typed text as `VALUES ?q { UNDEF }`. An HTML `<datalist>` is not used for options, because it shows and returns the same string and cannot pair a label with an IRI.

## Checks

Every check is defined once per field, in [packages/core/src/designs/form.ts](../packages/core/src/designs/form.ts), and runs in three places:

1. The HTML input, from `inputAttrs`: `type`, `inputmode`, `pattern`, `required`, `min`, `max` and `lang`. The browser uses them for the keyboard it offers, its date picker, `:invalid` and what a screen reader announces. The form has `novalidate`, so the browser does not show its own messages or block **Save**.
2. The page, with `toTerm` and `checkTerm`: when a field is left, on every keystroke after that, and on **Save**. Nothing is sent while a field is refused.
3. The update, as `FILTER`s. A save that reaches the update by another route, such as the stored query called through sqlib's API, is checked the same way. This is the only place that holds the checks for a caller that is not the page.

| Check | HTML input | Page | Update |
| --- | --- | --- | --- |
| Required | `required` | not empty | `FILTER(BOUND(?x))` |
| Pattern | `pattern` | `RegExp` with `^(?:…)$`, `v` flag | `REGEX(STR(?x), "^(?:…)$")` |
| Datatype | `type="date"`, or `pattern` with the datatype's lexical form | the lexical form; for `xsd:date`, also the calendar | `DATATYPE(?x) = …` and `REGEX` with the lexical form, or `LANGMATCHES` for a language |
| Min, Max | `min`, `max` on dates | comparison | `?x >= …`, `?x <= …` |
| IRI | `type="url"` | an absolute IRI | `isIRI(?x)` |
| Options | the control offers only them | one of the kept rows | see [Choices](#choices) |

The lexical forms are in `LEXICAL`, for `xsd:integer`, `nonNegativeInteger`, `positiveInteger`, `decimal`, `double`, `float`, `boolean`, `date`, `dateTime`, `time` and `gYear`. A number field is a text input with `inputmode` and the lexical pattern, rather than `type="number"`, so that what the person types is what is checked and sent. The lexical forms check the shape of a value only: `2026-02-30` matches `xsd:date`, which the page refuses and the update does not.

A pattern, the designer's or a lexical form, is the same text in all three places, so it must mean the same to an HTML `pattern` attribute (which anchors it and compiles it with the `v` flag), to JavaScript, and to SPARQL's `REGEX`, which uses XPath's syntax and which Oxigraph evaluates with Rust's `regex` crate. The designer refuses:

- lookahead and lookbehind, backreferences, named groups and inline flags, which SPARQL `REGEX` does not have;
- `\b`, which XPath does not have;
- `\d`, `\w` and `\s`, which JavaScript reads as ASCII and XPath and Rust as Unicode classes, so the update would take digits of other scripts that the page refuses; `[0-9]` and `[A-Za-z0-9_]` mean the same everywhere;
- a pattern the `v` flag refuses, such as `[+-]`, which needs `[+\-]`.

A test in [test/forms.test.ts](../test/forms.test.ts) runs sample values through each lexical form in JavaScript and in Oxigraph's `REGEX` and checks that they agree.

When a check in the update fails, the update succeeds and writes nothing. After every save the page reads the record back and compares its `dcterms:modified` with the time it sent; if they differ, it reports that the update refused a value.

Two limits: Required is not checked in the update for a repeating field, and a repeating field's values are checked one by one, so a refused value is left out while the others are written. The page refuses both before sending.

## The queries

A form's design is kept as the `# wrybill-design:` line of its write query, as for other designed queries ([docs/architecture.md](architecture.md#designed-queries)). Everything a person types is a sqlib parameter: the record `VALUES ?s { UNDEF }`, one `VALUES ?field { UNDEF }` per field, `VALUES (?now ?form) { (UNDEF UNDEF) }`, `VALUES ?g { UNDEF }` for a graph chosen on save, and one `VALUES ?group_new { UNDEF }` per group. What the designer chose (properties, datatypes, patterns, bounds, fixed options and values, graphs) is written into the text.

The write query is `DELETE … INSERT … WHERE`. Each single-valued field binds its stored value with an `OPTIONAL` and deletes it, so an empty field deletes the stored value. Each repeating field is its own operation in the same request, so two repeating fields do not multiply each other's rows. An empty field is passed as one row with the variable unbound; no rows would leave the `WHERE` clause with no solutions and nothing would be written.

The read query returns one row per stored value, with `?field` naming the field and `?graph` the graph it was read from.

Every save also writes `dcterms:created` (kept from the first save), `dcterms:modified`, `dcterms:conformsTo` with the form's IRI, `urn:wrybill:form:` and its id, and, when the form records who saved, `dcterms:contributor`.

## Sources

| Source | Saving |
| --- | --- |
| In page | Updates run on the page's Oxigraph store. Queries there read the union of the named graphs, which leaves out the real default graph, so writes to the default graph are kept in the graph `urn:wrybill:edits`. The store is rebuilt when the page reloads, so records saved in the page are lost then. |
| sqlib | `POST /sparql` with the write query and its arguments. A form that records who saved declares `VALUES ?authUser { UNDEF }`, which sqlib fills with the caller's principal IRI; with no sign-in sqlib refuses the update, and an argument naming `authUser` is refused. |
| Direct | Not supported: **Save** is disabled, because an endpoint opened as Direct has no update URL. |

A form that records who saved can be saved only through sqlib, since the page has no sign-in.

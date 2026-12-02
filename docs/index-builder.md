# Index builder

The Index page (`/index-builder`) builds a SHACL-mode index definition for the Kurrawong/jena fork (`text:TextIndexShacl` with `text:shapes`) from the data in the current source, and writes it with the Fuseki configuration around it as one `config.ttl`. This page is the reference for how wrybill does that. The design and its open questions are in jena-lucene-demo's `docs/index-builder.md`.

| Part | File |
| --- | --- |
| Profiling queries | [packages/core/src/sparql/queries.ts](../packages/core/src/sparql/queries.ts) |
| Profiles and field suggestions | [packages/core/src/indexconfig/profile.ts](../packages/core/src/indexconfig/profile.ts) |
| The definition store | [packages/core/src/indexconfig/definition-store.ts](../packages/core/src/indexconfig/definition-store.ts), run in a Web Worker by [definition-worker.ts](../packages/core/src/indexconfig/definition-worker.ts) through [definition-client.ts](../packages/core/src/indexconfig/definition-client.ts) |
| Import and export | [packages/core/src/indexconfig/roundtrip.ts](../packages/core/src/indexconfig/roundtrip.ts) |
| Edits | [packages/app/src/index-builder-model.ts](../packages/app/src/index-builder-model.ts) |
| The page | [packages/app/src/index-builder.ts](../packages/app/src/index-builder.ts) |
| The field editor, shared with the index-config form | [packages/app/src/index-editors.ts](../packages/app/src/index-editors.ts) |
| Tests | [test/index-builder.test.ts](../test/index-builder.test.ts) |

## Setting it up

The page needs the index-config library as a sqlib export bundle that carries the library's updates, named in `wrybill.json`:

```json
{ "indexBuilder": { "bundle": "index-config.bundle.json" } }
```

jena-lucene-demo builds that bundle with `just -f index-config/justfile bundle`. Exporting updates, and running them with `@sparql-query-lib/runtime`, needs sqlib at or after [recalcitrantsupplant/sqlib#232](https://github.com/recalcitrantsupplant/sqlib/pull/232); the sqlib checkout that `pnpm-workspace.yaml` links (`../sqlib`) must have its runtime packages built. Without the setting, the page shows "No index library".

`indexBuilder.config`, also relative to `wrybill.json`, names a Fuseki `config.ttl` for the page to start from:

```json
{ "indexBuilder": { "bundle": "index-config.bundle.json", "config": "birds-config.ttl" } }
```

A browser that has no definition of its own imports it on first open, as **Upload** would, and keeps the visitor's edits from then on. **Reset**, beside **New index**, imports it again. Nothing is written to the server either way: the definition lives in the page's store and in this browser's local storage.

## Profiling

The page profiles the current source with wrybill's named queries. Each value is a sqlib parameter.

| Query | Parameters | Rows |
| --- | --- | --- |
| `wrybill-profile-classes` | `LIMIT 0001` (200) | `?class ?instances ?example` |
| `wrybill-profile-properties` | `?class`, `LIMIT 0001` (1,000 instances) | One per property: `?subjects ?values ?distinct ?iris ?literals ?blanks ?totalLength ?maxLength ?withSpaces ?withDigits ?datatypes ?terms ?sample1 ?sample2 ?sample3`. `?terms` counts values that are `skos:Concept` or have `skos:inScheme`. |
| `wrybill-profile-next` | `?class`, `?property`, `LIMIT 0001` | The same columns, for the resources reached through `?property` |
| `wrybill-profile-next2` | `?class`, `?property1`, `?property2`, `LIMIT 0001` | The same, for the third step |
| `wrybill-profile-inverse` | `?class`, `LIMIT 0001` | The properties that point at the sampled instances: `?subjects` instances reached, `?values` resources pointing |
| `wrybill-profile-inverse-next` | `?class`, `?property`, `LIMIT 0001` | The profile columns, for the resources that point at the instances through `?property` |
| `wrybill-profile-schemes` | `?class`, `?property`, `LIMIT 0001` | The concept schemes of the terms a property reaches, with how many |

The instances sampled are the first ones the source returns. A property's share is `?subjects` over the instances sampled; for a second step it is over the resources reached. Labels for classes, properties and sample IRIs come from the label cache. A class's properties are profiled when its card is first expanded, and kept for as long as the source is open.

`suggestField` reads a profile and suggests a field type. The first rule that matches wins:

| Values | Suggestion |
| --- | --- |
| More IRIs and blank nodes than literals | Keyword, facetable |
| All `geo:wktLiteral` | LatLon |
| All dates (`xsd:date`, `xsd:dateTime`, `xsd:gYear` …) | Temporal, sortable, with literal metadata |
| All integers | Long, sortable |
| Integers and decimals | Double, sortable |
| At most 30 distinct values, some repeated | Keyword, facetable |
| No spaces in at least four in five, a digit in at least half, mean length 30 or less, nearly all distinct | Text with `text:EdgeNGramAnalyzer` |
| Mean length over 40 | Text, default search |
| Anything else | Text, default search |

A property with more values than resources is also multi-valued, and so is a path with such a step before its last one, such as an inverse step: without `idx:multiValued` the fork indexes only the first value. A field another shape already feeds from the same path is suggested instead of a new one.

## The page

Two panels, each with a colour used wherever its index appears (its panel edge, its field chips, its blocks in `config.ttl`): the instance index on the left, in the accent colour, and the reference index on the right, in `--wb-b3`. **Swap panels** exchanges them (`swap=1`). `config.ttl` is shown as it is built, beside the panels on a window 1,400 px wide or more and below them otherwise, with **Download**; **Hide config.ttl** closes it (`ttl=0`).

A property row shows its label, linked to its IRI, a share bar and one line of share, kind (term, IRI, blank node, text, number, date, geometry) and distinct count; the details are on hover, and **Examples** shows sample values on every row (`ex=1`). The field column is one of three: empty (the class is not indexed), a suggestion, drawn as a dashed "Suggested:" chip whose rule ("Rule: IRI values, 12 distinct → Keyword") shows on hover and focus, or the bound field as a solid chip in the index's colour. The instance panel's header has a key, a dashed chip "Suggested" by a **rule**, which opens the list of rules (`SUGGESTION_RULES` in profile.ts). Ticking takes the suggestion; **Change** opens the field editor first.

Paths come from the data only. A property whose values are blank nodes lists their properties at once. **Next ›** on an IRI-valued row lists the properties of what it reaches, up to the third step; **Linked from ‹** on a class lists the properties that point at its instances, for an inverse first step, and **Next ›** there reaches one more step. A list longer than eight rows has a filter box.

**Instance index** and **Reference index** switch the page between the two indexes (`idx=ref`). Both are `text:TextIndexShacl` indexes with shapes, fields and paths, and the page shows and edits them the same way: the data's classes on the left, with Index or Skip, Edit, the compact rows, selection, filtering and lines; the index's fields on the right. Index on a class in the reference view adds a shape for it to the reference index. With no reference index, it first makes one (`ensureReferenceIndex`, after the instance index, whose dataset it joins).

The store tells the two apart by their shapes: with one index, it is the reference index when every shape targets `skos:Concept`; with more, an index whose shapes all target `skos:Concept` is the reference index when another is not. Once the reference index targets other classes too, or none, they are told apart by their order in the dataset's `text:indexes`: the instance index first (`indexesOf`).

A bound row whose values are controlled terms offers **Index these terms for lookup?** in the instance view when there is no reference index, and shows the schemes the reference index covers when there is. Accepting makes the reference index when there is none. In the reference view, the `skos:Concept` card has **Used by**: each scheme whose terms it holds, with the instance fields whose values are in it, worked out from the data. A shape in the fork selects its documents by `sh:targetClass` alone, and value constraints and `sh:node` filters act on an occurrence's values, so the index holds every `skos:Concept`, whatever its scheme. A class the reference index targets is shown in the instance view as "In the reference index". The reference index `ensureReferenceIndex` makes has one shape for `skos:Concept` with a searched label, a typeahead label (edge n-grams), an exact label and a scheme facet, fed from the label properties the concepts in the source have: `skos:prefLabel`, `rdfs:label` and `skos:altLabel`, in that order. It is added to the dataset's `text:indexes` with the library's `add-dataset-index`.

The two indexes need no link in the configuration: a search looks a term up in the reference index and queries the instance index by its IRI. The bar shows a warning, not a check, when a bound instance field's sampled values are terms of a scheme that no reference index covers: `wrybill-profile-schemes` counts, per scheme, the terms that are instances of a class the reference index's shapes target. The warning names the field and the scheme, and does not change "Checks pass".

## Prefixes

Compact names come from a prefix registry kept in this browser (`wrybill.prefixes`, [packages/core/src/prefixes.ts](../packages/core/src/prefixes.ts) and [packages/app/src/prefix-registry.ts](../packages/app/src/prefix-registry.ts)), on the pattern of sqlib's Prefix Manager: built-in mappings, mappings declared in loaded Turtle and uploaded configurations, and mappings added in **Prefixes**, each with a switch and its source, and an **Abbreviate** switch (`wrybill.prefixes.abbreviate`). When two mappings share a prefix, the longer namespace has it; when a namespace has two prefixes, the built-in one, else the first added. An IRI no mapping fits is shown whole. Every compact name links to its IRI, which shows on hover.

## The definition store

`DefinitionStore` holds the configuration in an Oxigraph store and runs the bundle with the runtime against it. In the page it runs in a Web Worker, so the store's updates and the check queries do not hold up the main thread; `DefinitionClient` forwards each call to it, and the page falls back to a store on the main thread where a worker cannot start. After each change the page reads the store once and draws every view from that snapshot, so switching views or expanding a card does not query the store. While a change runs the page shows Working… and takes no other edit. The page calls these names:

| Action | Library call |
| --- | --- |
| New index | `put-index`, then `export-assembler`, whose result is added to the store once |
| Index a class | `add-shape`, with the shape IRI `<index>:shape:<class local name>` |
| Skip a class | `remove-shape` |
| Bind a property or path | `put-field` for a new field, then `bind-field` |
| Unbind | `unbind-field`, then `remove-field` when no shape uses the field |
| Index terms for lookup | `put-index`, `add-shape`, `put-field` and `bind-field` for the reference index, then `add-dataset-index` |
| Change a field | **Edit** in the field view opens the field editor that the index-config form uses; **Save field** runs `put-field` with the flags that differ from the fork's defaults |
| Checks | every query whose name starts `check-`, except `check-definition`, with no arguments |

The runtime returns nothing from an update, so `update` compares the store before and after: an update the library refused leaves it unchanged, and the page shows "Not applied". After each change the store is saved in local storage as N-Triples (`wrybill.index-builder`), with the imported file's prefixes.

## Import and export

**Upload** replaces the store with a configuration file. Every triple is kept.

- Blank nodes that are an index, a shape or a field get IRIs under `urn:wrybill:bnode:`, since a sqlib argument cannot be a blank node. Occurrences, paths, list cells and analyzers stay blank, because `unbind-field` and `remove-shape` find them with `isBlank`.
- Relative IRIs are read against `urn:wrybill:config` and written relative again, so `<#index>` stays `<#index>`.
- `notEditable` lists what is said about the index, a shape, an occurrence or a field that the page does not edit, such as `idx:nested`, `text:maxFacetHits` or an analyzer's settings. The card or field shows "not editable here", with the predicates in its tooltip, and a field marked so cannot be changed on the page, since `put-field` would replace its analyzer without the settings.
- The server, service and dataset are not shown; they are written back as read.

**Download config.ttl** writes the store with `configTurtle`: the `urn:wrybill:bnode:` IRIs become blank nodes again, a blank node used once is written in place as `[ … ]`, and a list as `( … )`. A test imports a configuration written from the examples in the fork's `docs/03-configuration.md` and checks that the export is isomorphic to it.

## Limits

- Two indexes per configuration: the first that is not a reference index, and the first whose shapes all target `skos:Concept`. Others in an uploaded file are kept but not shown.
- A path has one to three steps, the limit of `bind-field`; an inverse step can only be the first, and an inverse path has two steps at most.
- The service name, TDB2 location and Lucene directory are set when the index is created.
- Unbinding a field from a shape removes every occurrence of that field on the shape.

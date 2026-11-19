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

jena-lucene-demo builds that bundle with `just -f index-config/justfile bundle`. Exporting updates, and running them with `@sparql-query-lib/runtime`, needs [recalcitrantsupplant/sqlib#232](https://github.com/recalcitrantsupplant/sqlib/pull/232). Until it merges, the sqlib checkout that `pnpm-workspace.yaml` links (`../sqlib`) must be on that branch with its runtime packages built. Without the setting, the page shows "No index library".

## Profiling

The page profiles the current source with three of wrybill's named queries. Each value is a sqlib parameter.

| Query | Parameters | Rows |
| --- | --- | --- |
| `wrybill-profile-classes` | `LIMIT 0001` (200) | `?class ?instances ?example` |
| `wrybill-profile-properties` | `?class`, `LIMIT 0001` (1,000 instances) | One per property: `?subjects ?values ?distinct ?iris ?literals ?blanks ?totalLength ?maxLength ?withSpaces ?withDigits ?datatypes ?sample1 ?sample2 ?sample3` |
| `wrybill-profile-next` | `?class`, `?property`, `LIMIT 0001` | The same columns, for the resources reached through `?property` |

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

A property with more values than resources is also multi-valued; without `idx:multiValued` the fork indexes only the first value. The type picker marks the suggestion with ★, and its tooltip gives the reason. A field another shape already feeds from the same path is offered as the default instead of a new one.

## The definition store

`DefinitionStore` holds the configuration in an Oxigraph store and runs the bundle with the runtime against it. In the page it runs in a Web Worker, so the store's updates and the check queries do not hold up the main thread; `DefinitionClient` forwards each call to it, and the page falls back to a store on the main thread where a worker cannot start. After each change the page reads the store once and draws every view from that snapshot, so switching views or expanding a card does not query the store. While a change runs the page shows Working… and takes no other edit. The page calls these names:

| Action | Library call |
| --- | --- |
| New index | `put-index`, then `export-assembler`, whose result is added to the store once |
| Index a class | `add-shape`, with the shape IRI `<index>:shape:<class local name>` |
| Skip a class | `remove-shape` |
| Bind a property or path | `put-field` for a new field, then `bind-field` |
| Unbind | `unbind-field`, then `remove-field` when no shape uses the field |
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

- One index per configuration. A second `text:TextIndexShacl` in an uploaded file is kept but not shown.
- A path has one to three steps, the limit of `bind-field`. **Next** offers the second step from the profile; a third is typed.
- The service name, TDB2 location and Lucene directory are set when the index is created.
- Unbinding a field from a shape removes every occurrence of that field on the shape.

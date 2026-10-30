# How wrybill turns SKOS into a tree

Every view draws a tree, so wrybill has to reduce a scheme's broader/narrower graph to one parent per concept. This page describes the rules in [packages/core/src/parse.ts](../packages/core/src/parse.ts) and [packages/core/src/tree.ts](../packages/core/src/tree.ts).

## Reading the RDF

The app and the CLI read a scheme through its closure query, `wrybill-scheme-concepts` (see [sparql.md](sparql.md)), for every source, Turtle in the page included. The concepts are the resources that query returns; a resource that only appears as the object of a link, such as a broader concept outside the scheme, is not one. A resource is treated as a scheme if it is typed `skos:ConceptScheme` or is named by `skos:inScheme`, `skos:topConceptOf` or `skos:hasTopConcept`.

`parseTurtle` in [packages/core/src/n3.ts](../packages/core/src/n3.ts) reads a whole document instead. The `src` attribute of `<wrybill-canvas>` uses it. There, a resource is treated as a concept if it is typed `skos:Concept`, or if it is the subject or object of `skos:broader`, `skos:narrower` or `skos:related`, or the subject of `skos:inScheme` or `skos:topConceptOf`.

`skos:broader` and `skos:narrower` are read as inverses: stating either one gives both. `skos:related` is read as symmetric. Links to resources that are not concepts are ignored.

Each label is chosen in this order: `skos:prefLabel` in the selected language, then a regional variant of that language (`en-AU` for `en`), then an untagged literal, then any literal. If there is no `skos:prefLabel`, `rdfs:label` and then `schema:name` are tried. A resource with none of these is shown by its full IRI, in a monospace style that marks it as unlabelled. wrybill never derives a label from part of an IRI. When there are several candidates, the alphabetically first is used, so the result does not depend on triple order.

## Choosing the concepts in a scheme

Through the closure query, a scheme's members are:

1. its top concepts (`skos:hasTopConcept`, `skos:topConceptOf`), and
2. concepts that name it with `skos:inScheme`, and
3. every concept reachable from a top concept through `skos:narrower` or `skos:broader`, including one that names only other schemes.

A source with no schemes and no ontologies shows its concepts in no scheme, from `wrybill-unscheme-concepts`, under a placeholder root called "All concepts".

`parseTurtle` reads a whole document, so `buildTree` chooses the members from it: the top concepts, the concepts that name the scheme with `skos:inScheme`, and every concept reachable from those through `skos:narrower`, unless that concept names only other schemes. If no member is found this way, or the document has no scheme, every concept is drawn under "All concepts". The two rules give the same members for a document with one scheme; with several schemes, a narrower concept that names only another scheme is a member through the closure query and not through `parseTurtle`. [test/sources.test.ts](../test/sources.test.ts) has an example.

## Top concepts

The top concepts are the declared ones plus any member that has no broader concept among the members. wrybill infers them because many published vocabularies leave out `skos:hasTopConcept`. The land-cover example has no declarations and is drawn from inferred top concepts.

## Choosing one broader concept

wrybill runs a breadth-first search from the top concepts. Siblings are visited in notation order, or in label order when a sibling has no notation. Each concept goes under the first concept that reaches it at the shallowest depth. Its other broader links become secondary links, which the views draw as dashed lines.

In the rock-types example, Tuff has two broader concepts: Pyroclastic rock (depth 3) and Clastic sedimentary rock (depth 2). It is placed under Clastic, with a dashed line to Pyroclastic. Limestone's two broader concepts are both at depth 2, so it goes under Biogenic sedimentary rock, which sorts before Chemical sedimentary rock.

The source document's triple order has no effect, because RDF does not define one. A `skos:broader` cycle cannot produce a loop: the search never revisits a concept. A concept that can only be reached through a cycle becomes a top concept.

## Links to collapsed concepts

When a concept is collapsed, its descendants are hidden. A secondary-broader or related link whose end is hidden is drawn to the nearest visible ancestor of that end. The link is dropped when both ends land on the same card, or on a container and one of its own descendants.

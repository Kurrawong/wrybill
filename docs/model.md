# How wrybill turns RDF into a tree

Every view draws a tree, so wrybill has to reduce a graph of parent links to one parent per resource. This page describes the rules in [packages/core/src/parse.ts](../packages/core/src/parse.ts) and [packages/core/src/tree.ts](../packages/core/src/tree.ts). It says "concept" for a resource in the tree because SKOS is the default reading, but the resources can be the instances of any class.

## Read roles

Which properties give a resource its label, alternative and hidden labels, notation, definition, parent, children and links is a set of read roles, [packages/core/src/roles.ts](../packages/core/src/roles.ts):

| Part | SKOS default | Meaning |
| --- | --- | --- |
| label | `skos:prefLabel`, `rdfs:label`, `schema:name`, `dcterms:title` | The card's label, tried in this order |
| alt | `skos:altLabel` | Searched, and shown as "also called" |
| hidden | `skos:hiddenLabel` | Searched, never shown |
| notation | `skos:notation` | A card's second line, and the sibling order |
| definition | `skos:definition` | Text under the label |
| parent | `skos:broader` | Links a resource to the one above it |
| child | `skos:narrower` | Links a resource to the ones below it |
| link | `skos:related` | A link between cards, read both ways |

A view can give any property a part, in the designer's Part column; a part the view gives no property keeps its SKOS default. Instances of a class with `schema:containedInPlace` as their parent and a code as their notation are drawn as a tree the same way a scheme is. [examples/sites.ttl](../examples/sites.ttl) is such data.

## Reading the RDF

The app and the CLI read a scheme through its closure query, `wrybill-scheme-concepts` (see [sparql.md](sparql.md)), for every source, Turtle in the page included. The concepts are the resources that query returns; a resource that only appears as the object of a link, such as a broader concept outside the scheme, is not one. A resource is treated as a scheme if it is typed `skos:ConceptScheme` or is named by `skos:inScheme`, `skos:topConceptOf` or `skos:hasTopConcept`.

`parseTurtle` in [packages/core/src/n3.ts](../packages/core/src/n3.ts) reads a whole document instead. The `src` attribute of `<wrybill-canvas>` uses it. There, a resource is treated as a concept if it is typed `skos:Concept`, or if it is the subject or object of `skos:broader`, `skos:narrower` or `skos:related`, or the subject of `skos:inScheme` or `skos:topConceptOf`.

The parent and child properties are read as inverses: stating either one gives both. The link properties are read as symmetric. Links to resources that are not concepts are ignored.

A resource typed `skos:Collection` or `skos:OrderedCollection` is a collection, not a concept, even when it names the scheme with `skos:inScheme`. Its members are the `skos:member` values and the items of its `skos:memberList` that are concepts; an ordered collection's members keep the list's order. Collections are read by `readCollections` in [packages/core/src/parse.ts](../packages/core/src/parse.ts).

Each label is chosen in this order: `skos:prefLabel` in the selected language, then a regional variant of that language (`en-AU` for `en`), then an untagged literal, then any literal. If there is no `skos:prefLabel`, `rdfs:label` and then `schema:name` are tried. A resource with none of these is shown by its full IRI, in a monospace style that marks it as unlabelled. wrybill never derives a label from part of an IRI. When there are several candidates, the alphabetically first is used, so the result does not depend on triple order. The language tag of the chosen label is kept, so the details can mark it when several languages are loaded.

`skos:altLabel` values in the chosen language are alternative labels: searched, and shown as "also called". `skos:hiddenLabel` values are hidden labels: searched, and never shown. `skos:definition`, `skos:scopeNote` and `skos:example` are read in the chosen language. The mapping properties `skos:exactMatch`, `skos:closeMatch`, `skos:broadMatch`, `skos:narrowMatch` and `skos:relatedMatch` are kept as mappings. `owl:deprecated true` marks a concept or term as deprecated. A term of an ontology whose IRI lies outside the ontology's namespace, and that `rdfs:isDefinedBy` does not claim, is external, and carries the prefix of its own namespace.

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

wrybill runs a breadth-first search from the top concepts. Siblings are visited in the chosen order: by notation when both have one and else by label, or by label alone. The order is one setting, chosen in Canvas, Stepped or List, and remembered per scheme in the browser. Each concept goes under the first concept that reaches it at the shallowest depth. Its other broader links become secondary links, which the views draw as dashed lines.

In the rock-types example, Tuff has two broader concepts: Pyroclastic rock (depth 3) and Clastic sedimentary rock (depth 2). It is placed under Clastic, with a dashed line to Pyroclastic. Limestone's two broader concepts are both at depth 2, so it goes under Biogenic sedimentary rock, which sorts before Chemical sedimentary rock.

The source document's triple order has no effect, because RDF does not define one. A `skos:broader` cycle cannot produce a loop: the search never revisits a concept. A concept that can only be reached through a cycle becomes a top concept.

The canvas keeps this one position for each concept. Stepped lists a concept under every broader concept, marking the copies under its other broader concepts as ghost rows that lead to the canonical position. The details show every broader path.

## Arrays

A collection whose members all have the same primary parent becomes an array node under that parent, in the place its first member sorted, with the members as its kids. Members of an ordered collection keep the list's order; the rest follow the sibling order. A concept in several such collections goes into the first by label. An array node has a label and no concept: it is drawn as a group frame on the canvas and a group header in Stepped, is not searched, not selected and not counted, and its members sit at the same level as the parent's other narrower concepts. A collection whose members have different parents is not drawn; the details still list it. `conceptParent`, `ancestorsOf` and `narrowerOf` in [packages/core/src/tree.ts](../packages/core/src/tree.ts) walk the tree as if the arrays were not there.

## Links to collapsed concepts

When a concept is collapsed, its descendants are hidden. A secondary-broader or related link whose end is hidden is drawn to the nearest visible ancestor of that end. The link is dropped when both ends land on the same card, or on a container and one of its own descendants.

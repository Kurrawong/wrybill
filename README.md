# wrybill

wrybill draws a SKOS concept scheme as nested or tree-shaped cards instead of a force-directed graph. It reads Turtle and shows the scheme as an interactive canvas in the browser, or writes it to a static SVG file from the command line.

## Requirements

- Node.js 26 or later. The version is pinned in `.nvmrc`, so `nvm use` selects it.
- pnpm 10

## Run the app

```bash
nvm use
```

```bash
pnpm install
```

```bash
pnpm dev
```

Open http://localhost:5178. The first visit lands on **Open data** (`/open`). Paste Turtle, open a `.ttl` file, load one from a URL such as a raw file on GitHub, or connect a SPARQL endpoint. The endpoint must allow requests from the page's origin (CORS). https://api.idnau.org//sparql is one that does, and is offered as a suggestion. When a sqlib server is configured, it is a fifth source. The page then lists what the source holds, concept schemes and ontologies, opens the first, and says what it found: SKOS or OWL, how many concepts, the depth and the languages. Choose another item from the list to open it instead. **Open** goes to the canvas. The bundled examples are one click away, and what was opened in this browser before is listed under **Recent**.

The button at the top right names what is open and how its queries run, and returns to the Open page. Queries run in one of three ways. **In page** is Turtle held in a SPARQL store in the browser. **Direct** sends queries from the browser to the endpoint. **sqlib** runs them on a sqlib server. [docs/architecture.md](docs/architecture.md) explains the three, and [docs/sparql.md](docs/sparql.md) how to configure a sqlib server. On the canvas, the `</>` button in the left rail opens the source drawer, which holds the same sources as tabs, the source's contents and the label language. Turtle can be edited there in place, and the canvas redraws as you type. The toolbar switches between three layouts:

| Layout | Arrangement |
| --- | --- |
| Nested | Narrower concepts are drawn inside their broader concept. Leaves are listed as rows. |
| Compact | A tree. Leaves under one parent are stacked in a column, and branches are spread in a row. |
| Layered | ELK's layered layout, the kind Mermaid flowcharts use. It is wide when a scheme has many leaves. |

Click a card to see the concept's labels, links and source triples in the right-hand panel. Use the count button on a card to collapse or expand it. Type in **Filter** to highlight matching concepts without moving anything. Labels, altLabels and notations are searched, and definitions are too when **Definitions** is ticked. A collapsed concept with matches inside it shows their count. Enter steps through the matches, and **Show matches** collapses everything except the paths to them. **Export** downloads the current layout as an SVG image, or the hierarchy as a Markdown outline. Compact and layered start two levels deep, since the whole tree fitted to the window is unreadable; **Expand all** shows it all. The right-hand button in the rail hides and shows the details panel.

An ontology, declared with `owl:Ontology`, is listed with the source's contents as an ontology. A Turtle file is its own graph. From an endpoint, the ontology must be declared in a named graph, which is what is read. Opened, it has two trees on the canvas. **Classes**, the default, shows classes only, each under its first superclass. Each class card lists the properties whose domain is the class or a union that includes it, then its anonymous superclasses in Manchester syntax (`at site some Site`), then its individuals. Properties with no domain among the classes go on a card named **No domain**. Rows are drawn in the nested layout only. **Related** draws a link for each object property between its domain and range classes. **All terms** shows every class, property and individual under a card for its type. In both trees the details panel shows the selected term as a LODE-style entry: superclasses, equivalent and disjoint classes, subclasses, own and inherited properties, the properties it is the range of, and individuals; for a property, its characteristics, domain, range, inverse and super- and subproperties. [examples/boreholes.ttl](examples/boreholes.ttl) is a small ontology that uses each of these.

**Build view…** under the source's contents opens the view builder for the selected scheme, with any source. It lists the properties the scheme's concepts use, with how many concepts have each, and lets you choose which to fetch, which to show on cards or in the details panel, and which every concept should have. A saved view is a single SPARQL query, kept in this browser for now; choose it from the list under the schemes to load the scheme with it. [docs/views.md](docs/views.md) describes the query a view produces.

The bar at the top switches between pages, all drawn from the scheme currently loaded:

| Page | Path | Contents |
| --- | --- | --- |
| Open data | `/open` | Where data comes in: paste, file, URL, endpoint or sqlib server; what the source holds and what was found in the item opened; the bundled examples; what this browser opened recently. `/?at=<iri>` opens the canvas on a concept. |
| Canvas | `/` | The canvas, the details panel, and the source drawer behind the `</>` button in the rail |
| Browse | `/browse?at=…` | The hierarchy as columns that fill the window. Selecting a concept highlights it, fades its siblings, opens its narrower concepts as the next column and shows its details in the last column. The bar above shows the path and a **Jump to a concept** box that finds any concept by label. Each column can filter its own list (the funnel button). Arrow keys move within and between columns. |
| List | `/list` | The scheme's concepts as a table of 50 per page, with a filter and a choice of order. With a view, its card properties and missing properties are columns. |
| Document | `/ontology` | For an ontology only: every term as a LODE-style entry on one page, classes first in the order of the class tree, then object, datatype and annotation properties, then individuals. The contents on the left show the class hierarchy. **Filter** hides the entries that don't match, in the contents too, where the classes on the path to each match stay in a muted colour. It searches labels, and also definitions and the terms each entry names when **Definitions** and **Fields** are ticked. **Open in document** in the details panel goes to a term's entry. |
| Resource | `/resource?iri=…` | Any resource in the current source: its triples and the blank nodes under it, two deep, plus what refers to it. Properties are grouped into labels, relations and other properties, with labels for predicates and other IRIs looked up as described below. A concept in the loaded scheme also shows where it sits in the hierarchy as a small canvas. IRIs link to their own resource pages. **Open page** in the details panel goes here. |
| Search | `/search?q=…&scope=…` | One page with three scopes. **Browser** (the default): search or filter the loaded scheme, one or the other. With text, concepts that match are hits ordered by score (labels count more than altLabels, altLabels more than definitions), with matched words highlighted; facets narrow the hits. With facets alone it is a filter: no score, ordered by label, notation or hierarchy. Facets: the top concept a concept is under, its level, whether it has narrower concepts, and missing properties under a view. Each hit has **Browse** and **Canvas** links. **SPARQL** (`scope=sparql`): concepts in the current source whose labels, altLabels or notations contain the text, matched and ranked by SPARQL queries, with the scheme as a facet. It works with every source, Turtle in the page included. **Jena-Lucene** (`scope=lucene`): search with facets over the Lucene indexes of a jena-facet endpoint, whose index names are set on the scope; it needs a SPARQL source. [docs/sparql.md](docs/sparql.md) lists its queries. |
| Styles | `/styles` | Every token and component of `@wrybill/style` in both themes, from the help menu |
| Views | `/views` | Every view saved in this browser, for any source and scheme, with **Canvas**, **List**, **Edit**, **Turtle** and **Delete**, **Save to sqlib** when a sqlib server is configured, and **Export** and **Import…** to move views between browsers as a JSON file |

These paths are handled in the page; a static host must serve `index.html` for them.

Labels for predicates, types and other IRIs follow the pattern of [RDF Label Cache](https://github.com/recalcitrantsupplant/rdf-label-cache), using its client, [@rdf-label-cache/client](https://www.npmjs.com/package/@rdf-label-cache/client): one request per IRI, at most six at a time, with its label-property order and language fallback. Each request is answered, in order, from the browser's Cache API; from the current source, by one SPARQL query for that IRI's `skos:prefLabel`, `rdfs:label`, `dcterms:title` and `schema:name`, so labels in the data come first; and from a deployed label cache, which holds labels for common vocabularies such as SKOS, DCTERMS, DCAT and schema.org ([packages/app/src/labels.ts](packages/app/src/labels.ts); the demo deployment at https://label-cache-demo.dhabgood.workers.dev by default). Answers are kept for seven days, and IRIs with no label for one day, so each IRI is looked up once per browser.

## Write an SVG from the command line

```bash
node packages/cli/src/cli.ts examples/rock-types.ttl --layout nested --related -o rock-types.svg
```

`--format md` writes Markdown instead: the scheme's heading, an optional image (`--image`), and the concepts as nested `<details>` elements that expand and collapse on github.com and GitHub Pages without scripts. [docs/examples/rock-types.md](docs/examples/rock-types.md) is an example.

```bash
node packages/cli/src/cli.ts examples/rock-types.ttl --format md --image rock-types.svg -o rock-types.md
```

Node 26 runs the TypeScript source directly. `pnpm build` compiles the CLI to `packages/cli/dist/cli.js`, which the `wrybill` command uses; Node does not strip types from files under `node_modules`. The CLI reads a file with the same SPARQL queries as the app, in an Oxigraph store. Without `--scheme` it draws the first scheme by label, else the first ontology. `--list` lists a file's or an endpoint's schemes and ontologies. To read from a SPARQL endpoint instead of a file, list its schemes, then draw one:

```bash
node packages/cli/src/cli.ts --endpoint https://api.idnau.org//sparql --list
```

```bash
node packages/cli/src/cli.ts --endpoint https://api.idnau.org//sparql --scheme https://data.idnau.org/pid/vocab/idn-th -o idn-themes.svg
```

`node packages/cli/src/cli.ts --help` lists the options: layout, scheme, label language, target aspect ratio, related links and dark colours. The CLI expands every concept.

## Limitations

- From a SPARQL endpoint, a whole scheme is loaded before it is drawn, 1,000 concepts per request. [docs/sparql.md](docs/sparql.md) describes the queries and how they relate to sqlib.
- Turtle in the page is read by Oxigraph, a SPARQL store in the browser, which downloads about 1.5 MB compressed the first time. It runs on the page's main thread, so the page does not respond while a file loads: about a quarter of a second at 5,000 concepts and a second at 20,000. [docs/architecture.md](docs/architecture.md) has the measurements.
- From an endpoint, an ontology is listed only when its `owl:Ontology` is declared in a named graph.

- Input is Turtle (or N-Triples, which is valid Turtle). RDF/XML and JSON-LD are not read.
- Each concept appears once, under one broader concept. Other broader links are drawn as dashed lines. [docs/model.md](docs/model.md) explains how the broader concept is chosen and how scheme membership and top concepts are worked out.
- `skos:Collection`, `skos:broaderTransitive` and mapping properties such as `skos:exactMatch` are not drawn.
- The CLI has no font metrics, so it shortens labels using an estimated text width. A shortened label in a CLI-made SVG can end slightly early or late. SVGs exported from the app use the browser's font metrics.
- A scheme with more than 250 concepts opens with only its top concepts and their children shown. Performance with large schemes has not been measured.

## Development

```bash
pnpm test
```

```bash
pnpm typecheck
```

The repository is a pnpm workspace:

| Package | Contents |
| --- | --- |
| `packages/core` | Parsing, tree building, layouts, edge geometry, search and SPARQL access. No DOM, so it runs in Node and browsers. |
| `packages/render` | Static SVG and Markdown output. No DOM. |
| `packages/canvas` | The `<wrybill-canvas>` web component. |
| `packages/style` | Design tokens and shared CSS. [docs/design.md](docs/design.md) describes them. |
| `packages/cli` | The command-line tool. |
| `packages/app` | The web app. |

Packages import each other's TypeScript source, so only the CLI and the app have a build step.

[docs/architecture.md](docs/architecture.md) records the decisions on where data comes from and how queries run, and which parts of that design are built.

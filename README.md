# wrybill

wrybill is a library for rendering and editing RDF on the web. It is a set of TypeScript packages and a web app built from them. The app reads Turtle in the page, a SPARQL endpoint or a sqlib server, and shows:

- SKOS concept schemes as nested or tree-shaped cards on a canvas, as columns in Stepped, one level at a time, and as lists
- OWL ontologies as documents, and the classes in a source as a model diagram
- a page for any resource
- search over the source, over SPARQL, and over Jena-Lucene text indexes with facets
- forms that write RDF, and designers for views, search cards and forms
- a builder for Jena-Lucene index definitions

Every query is fixed SPARQL text with parameters, called by name, in the [sqlib](https://github.com/recalcitrantsupplant/sqlib) model. The command-line tool writes a scheme to a static SVG or a Markdown outline.

## Requirements

- Node.js 26 or later. The version is pinned in `.nvmrc`, so `nvm use` selects it.
- pnpm 10
- A [sqlib](https://github.com/recalcitrantsupplant/sqlib) checkout beside this one, at `../sqlib`, built with `pnpm --filter @sparql-query-lib/runtime --filter @sparql-query-lib/runtime-oxigraph build`. `pnpm-workspace.yaml` links the two runtime packages to it until they are on the npm registry.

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

Open http://localhost:5178. The first visit lands on **Open data** (`/open`). Paste Turtle, open a `.ttl` file, load one from a URL such as a raw file on GitHub, or connect a SPARQL endpoint. The endpoint must allow requests from the page's origin (CORS). The [Birds dataset](https://jena-lucene-demo-fuseki.wonderfuldesert-623c4343.australiaeast.azurecontainerapps.io/birds/sparql) endpoint is one that does. When a sqlib server is configured, it is a fifth source. The page then lists what the source holds, concept schemes and ontologies, opens the first, and says what it found: SKOS or OWL, how many concepts, the depth and the languages. Choose another item from the list to open it instead. **Open** goes to the canvas. The bundled examples are one click away, and what was opened in this browser before is listed under **Recent**.

The **Data** button at the top right returns to this page at any time. Pasted Turtle can be edited there and read again, and the label language and, for a scheme, the view are chosen under what was detected. Queries run in one of three ways. **In page** is Turtle held in a SPARQL store in the browser. **Direct** sends queries from the browser to the endpoint. **sqlib** runs them on a sqlib server. The Open page names the one in use under what was detected. [docs/architecture.md](docs/architecture.md) explains the three, and [docs/sparql.md](docs/sparql.md) how to configure a sqlib server. The toolbar switches between three layouts:

| Layout | Arrangement |
| --- | --- |
| Nested | Narrower concepts are drawn inside their broader concept. Leaves are listed as rows. |
| Compact | A tree. Leaves under one parent are stacked in a column, and branches are spread in a row. |
| Layered | ELK's layered layout, the kind Mermaid flowcharts use. It is wide when a scheme has many leaves. |

Click a card to see the concept's record in the right-hand panel: notation, definition, scope note, example, the alternative labels as "also called", broader, narrower and related concepts, mappings such as `skos:exactMatch` with the target scheme's prefix, every broader path when there is more than one, the collections it is in, its other properties, and its Turtle. Pointing at a card lights its broader, narrower and related cards and fades the rest. Double-click a card, or use its focus button, to make its subtree the whole canvas; the path above the canvas, or Escape, returns. Use the count button on a card to collapse or expand it. A `skos:Collection` whose members share a parent is drawn as a dashed array inside that parent, under its node label; it is not a concept. A card with a second broader concept carries a "+1 broader" pill, and a deprecated concept is struck through. Type in **Filter** to highlight matching concepts without moving anything. Labels, altLabels, hidden labels and notations are searched, and definitions are too when **Definitions** is ticked. A collapsed concept with matches inside it shows their count. Enter steps through the matches, and **Show matches** collapses everything except the paths to them. The **Canvas** menu holds the sibling order (by notation, or by label), which Stepped and List share, **Expand all**, **Collapse all** and **Copy link**, a link that records the layout, the focus and the open cards. **Export** downloads the current layout as an SVG image, or the hierarchy as a Markdown outline. Compact and layered start two levels deep, since the whole tree fitted to the window is unreadable; a scheme over 250 concepts opens on its top concepts alone. A canvas with more than 150 cards shows a minimap. The layout, order and open cards are remembered per scheme in this browser. The last toolbar button hides and shows the details panel.

An ontology, declared with `owl:Ontology`, is listed with the source's contents as an ontology. A Turtle file is its own graph. From an endpoint, the ontology must be declared in a named graph, which is what is read. Opened, it has two trees on the canvas. **Classes**, the default, shows classes only, each under its first superclass. Each class card lists the properties whose domain is the class or a union that includes it, then its anonymous superclasses in Manchester syntax (`at site some Site`), then its individuals. Properties with no domain among the classes go on a card named **No domain**. Rows are drawn in the nested layout only. **Related** draws a link for each object property between its domain and range classes. **All terms** shows every class, property and individual under a card for its type. In both trees the details panel shows the selected term as a LODE-style entry: superclasses, equivalent and disjoint classes, subclasses, own and inherited properties, the properties it is the range of, and individuals; for a property, its characteristics, domain, range, inverse and super- and subproperties. [examples/boreholes.ttl](examples/boreholes.ttl) is a small ontology that uses each of these.

**Design**, in the toolbar of Canvas, Stepped and List when a SKOS scheme is open, opens the scheme view designer beside the page; **Design view…** on the Open page and `/build` open it on the canvas. It lists the properties the scheme's concepts use, with how many concepts have each, and for each one where it is shown: as a byline under each card on the canvas, as a byline under each row in Stepped, as a column in List, in the details panel, or only searched by the filter. A property marked required gets a badge on concepts that lack it. Each change reloads the scheme with the new query, and the generated SPARQL is shown read-only below the page. The designer also chooses the focus nodes, the scheme's concepts or a class's instances, or any SPARQL pattern that binds `?focus`, and adds **path fields**: values reached through other nodes, such as the rock types logged along a borehole (`^bh:alongBorehole/bh:lithology/skos:prefLabel`). A path is built step by step from the properties the data really has; each step can be inverse, repeated or optional, and a trace shows what each step reaches from one focus node. Pointing at a control lights the lines of the query it writes. A saved view is a single SPARQL query, kept in this browser for now; choose it in the designer or from the **View** list on the Open page. [docs/views.md](docs/views.md) describes the designer and the query a view produces.

The bar at the top switches between pages, all drawn from the scheme currently loaded:

| Page | Path | Contents |
| --- | --- | --- |
| Open data | `/open` | Where data comes in: paste, file, URL, endpoint or sqlib server; what the source holds and what was found in the item opened (languages, concepts with more than one broader concept, collections, notation); the bundled examples; what this browser opened recently. A scheme over 250 concepts also offers **Open in Stepped**. `/?at=<iri>` opens the canvas on a concept, `/?focus=<iri>` on a subtree, and `?layout=` chooses the layout. |
| Canvas | `/` | The canvas and the details panel |
| Stepped | `/browse?at=…` | The hierarchy as columns of equal width, with the details in the last one. When more than three columns are open and the window has no room, the leftmost fold to spines; a click unfolds one. Selecting a concept highlights it, fades its siblings, opens its narrower concepts as the next column and shows its details. Arrays appear as group headers over their members. A concept with a second broader concept is also listed under it as a ghost row, which leads to its canonical place. The bar above shows the path, the sibling order, a density switch (**Comfortable** adds the first line of each definition) and a **Jump to a concept** box. Each column can filter its own list (the funnel button). Arrow keys, Home and End move within and between columns, and typing a letter jumps to the next row that starts with it. On a phone each column has a back button. |
| List | `/list` | The scheme's concepts as a table of 50 per page, with a filter; the column headers sort by label or notation, and a second click returns to hierarchy order. With a view, its card properties and missing properties are columns. |
| Ontology | `/ontology` | For an ontology only: every term as a LODE-style entry on one page, classes first in the order of the class tree, then object, datatype and annotation properties, then individuals, each with an **Export** menu (Turtle, JSON-LD). The contents on the left show the class hierarchy. **Filter** hides the entries that don't match, in the contents too, where the classes on the path to each match stay in a muted colour. It searches labels, and also definitions and the terms each entry names when **Definitions** and **Fields** are ticked. **Ontology** in the details panel goes to a term's entry. |
| Model | `/model` | For a source with an ontology or typed resources: an entity diagram of the classes, their attributes with datatypes, and the links between them, without cardinality. **Declared** reads the ontology (domains and ranges, restrictions, `owl:oneOf`, SHACL shapes); **In the data** samples each class's instances; **Both** draws the ontology with what the data adds marked +, what it never uses struck out and classes with no instances faded. Click a class for its attributes, links and coverage, and **Table** for its instances. **Export** writes SVG or a Mermaid `classDiagram`. [docs/model-view.md](docs/model-view.md) |
| Resource | `/resource?iri=…` | Any resource in the current source: its triples and the blank nodes under it, two deep, plus what refers to it. Properties are grouped into labels, relations and other properties, with labels for predicates and other IRIs looked up as described below. A concept in the loaded scheme also shows where it sits in the hierarchy as a small canvas. IRIs link to their own resource pages. **Open page** in the details panel goes here. **Design** chooses what the page reads, with the generated SPARQL beside it ([docs/sparql.md](docs/sparql.md#designed-resource-queries)). |
| Search | `/search?q=…&scope=…` | One page with three scopes; the results header names the scope in use. **Browser** (the default): search or filter the loaded scheme, one or the other. The box suggests up to eight concepts as you type, and the last searches when it is empty. With text, concepts that match are hits ordered by score (labels count more than altLabels and hidden labels, those more than definitions), with matched words highlighted and the alternative label that matched shown as "also: …"; facets narrow the hits, and the applied ones sit above the hits as removable chips. No hits gives a sentence naming the query and the scheme, and a way out: the nearest label, cleared filters, the top concepts or the SPARQL scope. With facets alone it is a filter: no score, ordered by label, notation or hierarchy. Facets: the top concept a concept is under, its level, whether it has narrower concepts, its collections, and missing properties under a view. Each hit has **Stepped** and **Canvas** links. `&under=<iri>` searches one branch, which the details panel's **Search here** box does. The query, order and facets are kept in the address. **SPARQL** (`scope=sparql`): concepts in the current source whose labels, altLabels or notations contain the text, matched and ranked by SPARQL queries, with the scheme as a facet. It works with every source, Turtle in the page included. **Design** opens a drawer that sets which properties are searched and with what weight, which match tests score, and how a concept's score is formed; the hits change as the settings do, and the generated queries show read only below. A design can be saved per source and chosen again ([docs/sparql.md](docs/sparql.md#designed-search)). **Jena-Lucene** (`scope=lucene`): search with facets over the Lucene indexes of a jena-facet endpoint, whose index names are set on the scope; it needs a SPARQL source. [docs/sparql.md](docs/sparql.md) lists its queries. |
| Form | `/form?id=…` | A form for entering or editing one record of a class, whose **Save** runs one SPARQL update. **Design** opens the designer beside the same form: fields map to properties, with checks (required, pattern, bounds, datatype) that run in the browser and again as `FILTER`s in the update, choices read from a list, a concept scheme, a class or a SPARQL query, fixed in the form or looked up as the person types, and the graph the records go to. The update is shown below the form. Saving needs Turtle in the page or a sqlib server. [docs/forms.md](docs/forms.md) |
| Index configuration | `/index-builder` | A Jena text index definition (`text:TextIndexShacl` with `text:shapes`) built from the data: the source's classes as cards with their instance counts and one instance each; expanding a card profiles its properties over the first 1,000 instances, with each property's share, kind, distinct values and samples, and a suggested field type. **Index** makes a class a shape, and ticking a property, or a path walked through the data with **Next** and **Linked from**, feeds a field; a suggested field is marked as a rule's suggestion. Values that are controlled terms can be indexed for lookup in a second, reference index, shown in its own colour. `config.ttl` is shown as it is built. An indexed class lists its facet **Hierarchies** (Add, Remove) and its **Nested records**: **Nest** on a property whose values are resources makes them child records, whose properties are ticked as fields of the block. Alternative paths (`sh:alternativePath`) show with their predicates. **Prefixes** opens the prefix registry that compact names come from. **Fields** lists the fields with the shapes and paths that feed them. The definition and the Fuseki configuration around it are held in this browser and edited by the index-config library's updates, run in the page; the checks run after each change, and **Download config.ttl** writes the whole file. **Upload** reads a configuration and keeps what the page does not edit. Needs `indexBuilder` in `wrybill.json` and a sqlib runtime that runs exported updates (sqlib after [recalcitrantsupplant/sqlib#232](https://github.com/recalcitrantsupplant/sqlib/pull/232)). [docs/index-builder.md](docs/index-builder.md) |
| Styles | `/styles` | Every token and component of `@wrybill/style` in both themes, from the help menu |
| Views | `/views` | The **Views** button beside **Data**. Every view saved in this browser, with the pages it draws and its queries, each query linked to sqlib once saved there, and **Canvas**, **List**, **Edit**, **Turtle** and **Delete**, **Save to sqlib** when a sqlib server is configured, and **Export** and **Import…** to move views between browsers as a JSON file |

These paths are handled in the page; a static host must serve `index.html` for them.

Labels for predicates, types and other IRIs follow the pattern of [RDF Label Cache](https://github.com/recalcitrantsupplant/rdf-label-cache), using its client, [@rdf-label-cache/client](https://www.npmjs.com/package/@rdf-label-cache/client): one request per IRI, at most six at a time, with its label-property order and language fallback. Each request is answered, in order, from the browser's Cache API; from the current source, by one SPARQL query for that IRI's `skos:prefLabel`, `rdfs:label`, `dcterms:title` and `schema:name`, so labels in the data come first; and from a deployed label cache, which holds labels for common vocabularies such as SKOS, DCTERMS, DCAT and schema.org ([packages/app/src/labels.ts](packages/app/src/labels.ts); the demo deployment at https://label-cache-demo.dhabgood.workers.dev by default). Answers are kept for seven days, and IRIs with no label for one day, so each IRI is looked up once per browser.

## Deploy a build

`pnpm --filter @wrybill/app exec vite build` writes the app to `packages/app/dist/`. The pages are paths handled in the page, so the host must answer every path under the app with its `index.html`.

To serve the app under a path rather than at the root of a host, pass that path as Vite's base: `vite build --base /wrybill/`. The pages then live at `/wrybill/search`, `/wrybill/open` and so on ([packages/app/src/base.ts](packages/app/src/base.ts)).

A deployment can ship defaults in a `wrybill.json` file beside `index.html`. The app reads it at startup; without it the app starts as described above.

```json
{
  "endpoint": "../mining/query",
  "start": "/search?scope=lucene",
  "lucene": { "instance": "instance", "reference": "reference", "form": "search-form.jsonld" }
}
```

| Setting | Effect |
| --- | --- |
| `endpoint` | The SPARQL endpoint a first visit connects to, Direct. A relative URL is resolved against `wrybill.json`. |
| `data` | Turtle files a first visit reads into the store in the page, each into a named graph of its own URL: a URL or a list, relative to `wrybill.json`. Not used with `endpoint`. |
| `demo` | `{ label }`: names `data` as a demo. The Data page lists it first under Browser, with a star, and reads it again when chosen. `lucene` then applies to that data only: other data in the browser has no Jena-Lucene search, and its JavaScript and SPARQL search are the built-in ones. |
| `start` | The page a first visit opens instead of the Open page, as a path within the app. |
| `labelCache` | The label cache asked for IRIs the source has no label for, instead of the default; `""` asks the source only. |
| `lucene.endpoint` | Optional. The SPARQL endpoint the Jena-Lucene scope searches when the source is not an endpoint, such as Turtle in the page. The other `lucene` settings are for it. |
| `lucene.instance`, `lucene.reference` | The Jena-Lucene scope's index names for that endpoint, until the visitor sets their own. |
| `lucene.form` | The Jena-Lucene search form for that endpoint's instance index, until the visitor saves their own: the JSON-LD that **Download** in the form's designer writes, as a URL relative to `wrybill.json` or written into the file. |
| `lucene.config` | A jena-text configuration in Turtle, such as a Fuseki configuration file, as a URL relative to `wrybill.json`. The search page reads its fields from it when `lucene.javascript` or `lucene.sparql` answers the search in the page. |
| `lucene.javascript` | An ES module, as a URL relative to `wrybill.json`, whose `documents(index, graph)` gives the search page's documents from the triples loaded in the page. With it, the JavaScript scope of the Search page is the Jena-Lucene page, answered by `InPageLucene` in `@wrybill/core`. demo/birds/search/birds.js is an example. |
| `lucene.sparql` | JSON, as a URL relative to `wrybill.json`, of fixed SPARQL queries for each index and the parameter each field's filter sets. With it, the SPARQL scope of the Search page is the Jena-Lucene page, answered by `SparqlLucene` in `@wrybill/core` on the store in the page. demo/birds/search/queries.mjs writes an example. |
| `lucene.pageSize` | The hits per page, 5, 10, 15 or 20, until the visitor chooses another size or **Fit**, which fits the window. |
| `lucene.fixed` | `true` makes the Search page that scope on those indexes only: no Browser or SPARQL scope, and no controls that change the indexes. Names saved in the browser are not used. |
| `lucene.designer` | `true` opens the Search page with the search form's designer shown. `design=0` or `design=1` in the address overrides it, and **Hide designer** / **Show designer** set it. |
| `brand.logo` | The top bar's mark: an image URL relative to `wrybill.json`, or `false` for none, so the bar shows the name alone. |
| `indexBuilder.bundle` | The index-config library as a sqlib export bundle with its updates, as a URL relative to `wrybill.json`, for the Index page. |
| `indexBuilder.config` | Optional. A Fuseki `config.ttl`, as a URL relative to `wrybill.json`. A browser with no index definition of its own starts from it, and the page's **Reset** returns to it. |
| `tours` | Optional. A walkthrough per app path, such as `"/search"`: a list of steps, each with `title` and `text`, and optionally `target` (a CSS selector of the element to point at; absent, the card is centred), `side` (`left`, `right`, `top` or `bottom`) and `doc` (a link, relative to `wrybill.json`). A tour starts on the first visit to its page and again from **Tour of this page** in the help menu; Skip or Done marks it seen in this browser until its steps change. A step whose element is not on the page is passed over. |
| `nav` | The pages the top bar links to, by route: `canvas`, `browse`, `list`, `resource`, `ontology`, `model`, `search`, `form`, `index-builder`, `views`, and `open` for the Data button. The other pages stay reachable by address. |
| `sqlib` | A sqlib server's API, relative to `wrybill.json`, for the site's query and tool pages. |
| `site` | Makes the app one site: its title and links in the top bar, its own HTML pages, a page for each query of the named sqlib libraries, and pages for libraries whose tools edit something. [docs/site.md](docs/site.md) |
| `docs` | A documentation URL for each control by key, shown as a link icon beside the control. [docs/site.md](docs/site.md#doc-links) |

A server that serves `dev/requirements.json` beside `index.html` puts the app in dev mode: requirement marks on each screen and a `/dev/requirements` page ([docs/site.md](docs/site.md#dev-mode)).

Each setting applies only where the visitor's browser has nothing of its own, so a returning visitor keeps their source, index names and form. A file with an unknown setting or a value of the wrong kind is reported in the browser console and not used ([packages/app/src/deployment.ts](packages/app/src/deployment.ts)).

## Write an SVG from the command line

```bash
node packages/cli/src/cli.ts examples/rock-types.ttl --layout nested --related -o rock-types.svg
```

`--format md` writes Markdown instead: the scheme's heading, an optional image (`--image`), and the concepts as nested `<details>` elements that expand and collapse on github.com and GitHub Pages without scripts. [docs/examples/rock-types.md](docs/examples/rock-types.md) is an example.

```bash
node packages/cli/src/cli.ts examples/rock-types.ttl --format md --image rock-types.svg -o rock-types.md
```

Node 26 runs the TypeScript source directly. `pnpm build` compiles the CLI to `packages/cli/dist/cli.js`, which the `wrybill` command uses; Node does not strip types from files under `node_modules`. The CLI reads a file with the same SPARQL queries as the app, in an Oxigraph store. Without `--scheme` it draws the first scheme by label, else the first ontology. `--list` lists a file's or an endpoint's schemes and ontologies. To read from a SPARQL endpoint instead of a file, list its schemes, then draw one. These commands read the [Birds dataset](https://jena-lucene-demo-fuseki.wonderfuldesert-623c4343.australiaeast.azurecontainerapps.io/birds/sparql) endpoint, set in `ENDPOINT`:

```bash
ENDPOINT=https://jena-lucene-demo-fuseki.wonderfuldesert-623c4343.australiaeast.azurecontainerapps.io/birds/sparql
```

```bash
node packages/cli/src/cli.ts --endpoint "$ENDPOINT" --list
```

```bash
node packages/cli/src/cli.ts --endpoint "$ENDPOINT" --scheme https://example.org/birds/vocab/region -o regions.svg
```

`node packages/cli/src/cli.ts --help` lists the options: layout, scheme, label language, target aspect ratio, related links and dark colours. The CLI expands every concept.

## Limitations

- From a SPARQL endpoint, a whole scheme is loaded before it is drawn, 1,000 concepts per request. [docs/sparql.md](docs/sparql.md) describes the queries and how they relate to sqlib.
- Turtle in the page is read by Oxigraph, a SPARQL store in the browser, which downloads about 1.5 MB compressed the first time. It runs on the page's main thread, so the page does not respond while a file loads: about a quarter of a second at 5,000 concepts and a second at 20,000. [docs/architecture.md](docs/architecture.md) has the measurements.
- From an endpoint, an ontology is listed only when its `owl:Ontology` is declared in a named graph.

- Input is Turtle (or N-Triples, which is valid Turtle). RDF/XML and JSON-LD are not read.
- Each concept appears once, under one broader concept. Other broader links are drawn as dashed lines. [docs/model.md](docs/model.md) explains how the broader concept is chosen and how scheme membership and top concepts are worked out.
- A `skos:Collection` is drawn only when its members share one parent; otherwise it is listed in the details alone. `skos:broaderTransitive` is not read. Mapping properties are listed, not drawn.
- The CLI has no font metrics, so it shortens labels using an estimated text width. A shortened label in a CLI-made SVG can end slightly early or late. SVGs exported from the app use the browser's font metrics.
- A scheme with more than 250 concepts opens with only its top concepts shown. Performance with large schemes has not been measured.

## Development

```bash
pnpm test
```

```bash
pnpm typecheck
```

`pnpm usability` runs the scripted usability round in [docs/usability.md](docs/usability.md) with Playwright. [docs/principles.md](docs/principles.md) lists the design principles the surfaces are tested against.

The repository is a pnpm workspace:

| Package | Contents |
| --- | --- |
| `packages/core` | Parsing, tree building, layouts, edge geometry, search and SPARQL access. No DOM, so it runs in Node and browsers. |
| `packages/render` | Static SVG and Markdown output. No DOM. |
| `packages/canvas` | The `<wrybill-canvas>` web component. |
| `packages/style` | Design tokens and shared CSS. [docs/design.md](docs/design.md) describes them. |
| `packages/cli` | The command-line tool. |
| `packages/compare` | Views that compare observations across dimensions, such as benchmark timings. [docs/compare.md](docs/compare.md) describes them. |
| `packages/app` | The web app. |

Packages import each other's TypeScript source, so only the CLI and the app have a build step.

[docs/architecture.md](docs/architecture.md) records the decisions on where data comes from and how queries run, and which parts of that design are built.

`just mcp` starts a sqlib server with MCP, loaded with wrybill's queries and the birds data, so an MCP client can write and check queries. [docs/mcp.md](docs/mcp.md) describes it.

## License

MIT. See [LICENSE](LICENSE).

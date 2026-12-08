# The app as one site

A deployment can make wrybill one website of its own: the deployment's title and links in the top bar, its own pages beside the app's, pages for the queries of a sqlib server's libraries, and a page for a library whose tools edit something. The `site` setting in `wrybill.json` turns this on; without it the app is unchanged. [packages/app/src/site.ts](../packages/app/src/site.ts) draws it.

## Settings

```json
{
  "endpoint": "/mining/query",
  "sqlib": "/sqlib",
  "site": {
    "title": "Jena SHACL search",
    "nav": [
      { "label": "Home", "href": "/" },
      { "label": "Search", "href": "/search?scope=lucene" },
      { "label": "Index configuration", "href": "/index-config", "library": "index-config" },
      { "label": "Example queries", "href": "/queries" },
      { "label": "sqlib", "href": "/sqlib-ui/queries?library={library:luc-raw}" }
    ],
    "pages": { "/": "home.html", "/docs": "docs.html" },
    "libraries": [{ "slug": "luc-raw", "label": "Raw" }, { "slug": "luc", "label": "Parameterised" }],
    "tools": [{ "path": "/index-config", "title": "Index configuration", "library": "index-config", "form": "text-index", "file": "index-definition.ttl" }]
  },
  "nav": ["search", "browse", "resource"],
  "docs": { "lucene.match": "https://example.org/docs/api.md#lucmatch" }
}
```

| Setting | Effect |
| --- | --- |
| `sqlib` | The sqlib server's API, relative to `wrybill.json`. The query and tool pages read libraries and queries from it and run queries by name through its tool routes, `/tools/{slug}/{name}` |
| `site.title` | The name in the top bar and the window title |
| `site.nav` | The top bar's links, in order. A link with `library` shows only when the sqlib server has a library with that slug. The links fold into a **Pages** menu when they do not fit beside the brand and the buttons |
| `nav` | With a site, the app's own pages the site keeps, by route (`search`, `browse`, `resource` and the others in the README). Any other app page goes to Home, and links to it, such as Stepped's **Canvas** and the help menu's **Styles and tokens**, are hidden. Without `nav`, the site keeps every app page |
| `site.pages` | An app path for each HTML file, relative to `wrybill.json`. The file is a fragment, drawn as the page at that path. `/` is the home page, and the canvas moves to `/canvas` |
| `site.libraries` | The sqlib libraries that `/queries` lists: each a slug, or `{ "slug", "label" }` with a short label to show in place of the library's name |
| `site.sqlibUi` | The path of sqlib's own web UI. Each query page then links to its query there, at `<sqlibUi>/queries/<query IRI>` |
| `site.tools` | A page for a library whose tools edit something, described below |
| `docs` | A URL for each documented control, by key, described below |

A link in a page fragment to a path the app draws navigates in place; any other link loads its page. A link in the nav or a fragment can name a sqlib library by slug, `{library:<slug>}`, where the address needs the library's id, which differs between servers; the site fills it in, and leaves that query parameter out until it knows the id or when the server has no such library. An element with `data-library="<slug>"` in a fragment is hidden unless the sqlib server has that library. A fragment is trusted as the build is, so it must come from the deployment.

Every path that is neither a site page nor one of the app's own pages shows **Not found**. The app's own pages keep their paths: `/search`, `/browse`, `/resource` and the others in the README.

## Query pages

`/queries` lists the queries of each library in `site.libraries`, under the library's name, with the first sentence of each query's description.

`/queries/<slug>/<name>` shows one query: its library, a title made from its name (`26-facet-flat` reads "Facet flat", with the name beneath), a **View / run in sqlib** link when `site.sqlibUi` is set, its description as paragraphs split at blank lines, its SPARQL as stored in sqlib, with each property function's arguments on lines of their own and JSON arguments laid out, and a form for its parameters. On a wide window the SPARQL keeps its lines whole and scrolls sideways where one is longer than the panel; the results take the page's full width. The form's fields come from the query's tool definition (`tool.params`: kind, required, list, description, enum), and start with the query's browser-default argument set in sqlib, when it has one. **Run** runs the query by name through `GET /tools/{slug}/{name}`, or `POST` for an update, and shows SELECT rows as a table, with labels for IRIs from the label cache, and CONSTRUCT or DESCRIBE results as Turtle. The arguments and `run=1` are written into the address, so back, reload and a copied link show the same run.

## Tool pages

A `site.tools` entry makes a page at its `path` for one library. With `"form": "text-index"`, the page is the index-definition form described below; otherwise it has a form for each tool:

| Key | Use |
| --- | --- |
| `title` | The page heading and nav label |
| `library` | The library, by slug. Without it on the server, the page says **Not on this server** |
| `groups` | Sections of tool forms, each with a `label` and the tools in it, by name. The first tool of each section starts open |
| `check` | A tool whose rows are faults. Its rows are shown after each change; no rows reads **Passes** |
| `export` | A tool that returns Turtle. Its result is shown after each change, and **Download** saves it as `file` |
| `key` | A parameter that names what is edited, such as `index`. It is one field at the top, kept in the address, and passed to every tool that takes it |

Each form runs its tool through the tool route. A refused update shows the refusal messages the library's tool defines; a successful one reads the check and the export again.

### The index-definition form

`"form": "text-index"` makes the page a form for a SHACL-mode Jena text index definition (`text:TextIndexShacl` with `text:shapes`), for a library with index-config's tools ([packages/app/src/index-form.ts](../packages/app/src/index-form.ts) lists them and their parameters; `actions` renames a tool). It reads top to bottom:

| Section | Holds | Buttons |
| --- | --- | --- |
| Index | Directory, index ID, store values | **Create**, or **Save** once it exists |
| Shapes | Each shape with its target classes; a target class and shape IRI for a new one | **Add shape**, **Add class**, **Remove** |
| Fields | Each field with its type and the flags that differ from the fork's defaults; a field's name, type, flags, and under **More** its IRI and analyzers | **Add field**, **Edit** then **Save field**, **Remove** |
| Bindings | Each field occurrence on a shape with its path, written as `ex:author / ex:name`; a shape, a field, up to three path steps, each forward or inverse, or the entity itself | **Add binding**, **Remove** |

Beside the form, **Check** lists what `check-definition` reports, or **Passes**, and **Fuseki configuration** shows what `export-assembler` returns: a whole configuration file to run with `fuseki-server --config`, with a service, a `text:TextDataset` over a TDB2 database or an in-memory dataset, and the definition. Its settings are the service name, the TDB2 directory (empty for in memory), a data file for an in-memory dataset, and whether to build the index at start; they are kept in the address. The Turtle has prefixes, `[ ]`, `( )` and plain booleans, as the fork's configuration guide writes it, and **Download** saves the same text. A library without `export-assembler` shows the definition alone. A field sends only the flags that differ from the fork's defaults. Prefixed names such as `rdfs:label` are read for the usual prefixes. The index IRI is in the address (`?index=`). Each button's tooltip names the tool it runs.

## Dev mode

Dev mode shows which parts of each screen serve which requirement. The server is in dev mode when it serves `dev/requirements.json` beside `index.html`, and answers 404 for it, and for every `/dev/` path, otherwise. [packages/app/src/dev.ts](../packages/app/src/dev.ts) describes the file, which a deployment writes from its project record.

In dev mode the top bar has a **Marks** toggle. With it on, each part of a screen with a `data-req` attribute is outlined, and a chip with each requirement's title sits above it; the chips are in a layer over the page, so they move nothing. A chip opens the requirement's entry on `/dev/requirements`, which has a Back link to the screen, the requirement's "Met when", and a link to each page that carries its mark. That link, `<path>#req=<slug>&part=<part>`, scrolls to the marked part and outlines it.

The app's components carry `data-part` names, such as `query-page`, `tool-check` and `search-results`; the file's `marks` give each name its requirement slugs. A deployment's own pages carry `data-req` directly.

## Doc links

`docs` maps a control's key to a documentation URL. Each mapped control has a small link icon beside it that opens the URL in a new tab; a control with no URL has none ([packages/app/src/docs-links.ts](../packages/app/src/docs-links.ts)).

| Key | Control |
| --- | --- |
| `lucene.match` | **Matches** on each Jena-Lucene hit, and in the card designer |
| `lucene.defaultFields` | The search box's field choice, on the page and in the designer |
| `lucene.facet.flat` | A list of terms with counts |
| `lucene.facet.range` | A range with a histogram |
| `lucene.facet.hierarchy` | A list of terms under their parents |
| `lucene.sort` | The sort menu |
| `lucene.paging` | The pager |
| `lucene.source.distinct`, `lucene.source.ref`, `lucene.source.query`, `lucene.source.schemes` | The **?** beside the designer's value source for a list, by kind. Without a URL here, the app's own link |
| `lucene.refField` | The **?** beside the designer's reference-index field. Without a URL here, the app's own link |
| `lucene.typeahead` | The **?** beside the designer's typeahead field for a lookup. Without a URL here, the app's own link |

A key mapped to `""` has no link, the app's own included.

The designer's search box section names the index's `idx:defaultSearch` fields as **Index defaults**, and the alternative, **Chosen at query time**, which sends the chosen fields with each query in place of the index defaults.

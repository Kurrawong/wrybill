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
      { "label": "sqlib", "href": "/sqlib-ui/" }
    ],
    "pages": { "/": "home.html", "/docs": "docs.html" },
    "libraries": ["luc-raw", "luc"],
    "tools": [{
      "path": "/index-config", "title": "Index configuration", "library": "index-config",
      "groups": [{ "label": "Index", "tools": ["put-index"] }, { "label": "Shapes", "tools": ["add-shape"] }],
      "check": "check-definition", "export": "export-definition", "file": "index-definition.ttl", "key": "index"
    }]
  }
}
```

| Setting | Effect |
| --- | --- |
| `sqlib` | The sqlib server's API, relative to `wrybill.json`. The query and tool pages read libraries and queries from it and run queries by name through its tool routes, `/tools/{slug}/{name}` |
| `site.title` | The name in the top bar and the window title |
| `site.nav` | The top bar's links, in order. A link with `library` shows only when the sqlib server has a library with that slug. The links fold into a **Pages** menu when they do not fit beside the brand and the buttons |
| `site.pages` | An app path for each HTML file, relative to `wrybill.json`. The file is a fragment, drawn as the page at that path. `/` is the home page, and the canvas moves to `/canvas` |
| `site.libraries` | The sqlib libraries, by slug, that `/queries` lists |
| `site.tools` | A page for a library whose tools edit something, described below |

A link in a page fragment to a path the app draws navigates in place; any other link loads its page. An element with `data-library="<slug>"` in a fragment is hidden unless the sqlib server has that library. A fragment is trusted as the build is, so it must come from the deployment.

Every path that is neither a site page nor one of the app's own pages shows **Not found**. The app's own pages keep their paths: `/search`, `/browse`, `/resource` and the others in the README.

## Query pages

`/queries` lists the queries of each library in `site.libraries`, under the library's name, with the first sentence of each query's description.

`/queries/<slug>/<name>` shows one query: its library, its name, its description, its SPARQL as stored in sqlib, and a form for its parameters. The form's fields come from the query's tool definition (`tool.params`: kind, required, list, description, enum), and start with the query's browser-default argument set in sqlib, when it has one. **Run** runs the query by name through `GET /tools/{slug}/{name}`, or `POST` for an update, and shows SELECT rows as a table, with labels for IRIs from the label cache, and CONSTRUCT or DESCRIBE results as Turtle. The arguments and `run=1` are written into the address, so back, reload and a copied link show the same run.

## Tool pages

A `site.tools` entry makes a page at its `path` for one library:

| Key | Use |
| --- | --- |
| `title` | The page heading and nav label |
| `library` | The library, by slug. Without it on the server, the page says **Not on this server** |
| `groups` | Sections of tool forms, each with a `label` and the tools in it, by name. The first tool of each section starts open |
| `check` | A tool whose rows are faults. Its rows are shown after each change; no rows reads **Passes** |
| `export` | A tool that returns Turtle. Its result is shown after each change, and **Download** saves it as `file` |
| `key` | A parameter that names what is edited, such as `index`. It is one field at the top, kept in the address, and passed to every tool that takes it |

Each form runs its tool through the tool route. A refused update shows the refusal messages the library's tool defines; a successful one reads the check and the export again.

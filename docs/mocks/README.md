# Interface mocks

Static mock pages for the redesign of the app before the first public release. Open any of them in a browser from a checkout; no build is needed.

| Page | Shows |
| --- | --- |
| [start.html](start.html) | A first screen: paste Turtle, open a file, load a URL, or connect an endpoint; bundled examples; recent vocabularies |
| [canvas.html](canvas.html) | The canvas page with the source pane as a drawer on an icon rail, a one-row toolbar, a scheme switcher and a details panel with a path and actions |
| [browse.html](browse.html) | Browse with columns that fill the width and the details as the last column |
| [search.html](search.html) | One search page with the scope (loaded scheme, endpoint, full text) as a segmented control |

The pages load `packages/style/tokens.css`, `base.css` and `primitives.css` unchanged. `mock.css` holds the chrome rules that would move into `packages/app/src/app.css`. The canvas itself is a screenshot of the real `<wrybill-canvas>` component, because the cards do not change.

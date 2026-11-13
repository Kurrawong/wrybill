# Comparison views (`@wrybill/compare`)

`packages/compare` draws observations compared across dimensions: benchmark timings by task and system, test scores by suite and version, or any other numbers placed by a few categories. It holds no data access. A page reads its data however it likes, for example with sqlib stored queries, and passes a `Comparison` to the views.

## The model

A `Comparison` (`packages/compare/src/model.ts`) has the parts of an RDF Data Cube data set:

| Field | Holds |
| --- | --- |
| `dimensions` | Each a `key`, a `label` and its `values` (`value`, `label`, optional `href`, `order` and `colour`) |
| `measures` | Each a `key`, a `label`, an optional `unit`, `digits`, and `better` (`lower` or `higher`) when one direction is better |
| `observations` | Each `at` (dimension key to value), `values` (measure key to number, or `null` for a failure) and an optional `href` |

`select`, `groupBy`, `ordered`, `dimension` and `measure` read it.

## Statistics

`statistic(values, s)` (`packages/compare/src/stats.ts`) gives `median`, `p90`, `p95`, `p99`, `mean`, `min`, `max`, `count` or `failures`. Quantiles are by nearest rank. `null` values count as failures and are left out of the other statistics.

## Views

All views return lit-html templates and use the classes in `packages/compare/compare.css`, which read `@wrybill/style` tokens.

| Function | Draws |
| --- | --- |
| `matrix(c, { rows, cols, measure, statistic, where?, cellHref?, cellNote?, extra? })` | A table of one dimension against another, one statistic per cell. When the measure has `better`, the best cell in each row is marked and the others show their ratio to it; `heat` tints cells by that ratio. `matrixData` returns the same numbers without HTML |
| `distribution(c, { group, series?, measure, where?, log? })` | A box and dot plot per group, coloured by series |
| `bars(c, { group, series, measure, statistic, where?, log? })` | Horizontal bars per group and series |
| `sideBySide(columns, { renderText? })` | Text blocks in columns, such as the queries each system needs for the same task. `renderText` draws an item's text, for example as a read-only code editor; without it the text is a plain `pre` block |
| `filters(c, keys, state, onChange)` | One select per dimension; `readState` and `writeState` keep the state in URL parameters |

A dimension value's `colour` is used wherever it is drawn as a series or a column; values without one take the `--wb-b0` to `--wb-b7` tokens by position (`seriesColour(i)`).


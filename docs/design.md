# Design system

wrybill's look comes from one small package, `@wrybill/style`: design tokens, element defaults and a handful of named components. It is plain CSS with no build step and no framework. The app, the `<wrybill-canvas>` component, the list and resource pages, and the static SVG all use it. `/styles` in the app shows every token and component in the light and dark themes.

## Tokens

[packages/style/src/tokens.ts](../packages/style/src/tokens.ts) is the source. `pnpm tokens` writes [packages/style/tokens.css](../packages/style/tokens.css) from it, as `--wb-*` custom properties; a test fails if the two disagree. The SVG renderer imports the colours from `tokens.ts` directly, because an exported SVG needs colour values rather than variables.

| Group | Properties |
| --- | --- |
| Ground | `--wb-bg`, `--wb-canvas`, `--wb-grid`, `--wb-surface`, `--wb-surface-hover` |
| Text and lines | `--wb-fg`, `--wb-muted`, `--wb-border`, `--wb-border-strong`, `--wb-edge` |
| Accent | `--wb-accent`, `--wb-accent-hover`, `--wb-accent-soft`, `--wb-on-accent` |
| Status | `--wb-danger`, `--wb-danger-bg`, `--wb-warn`, `--wb-warn-bg` |
| Branches | `--wb-b0` to `--wb-b7`, one per top concept: rust, violet, ochre, teal, sea, magenta, olive, umber. No blue: blue is the accent. |
| Type | `--wb-sans` (IBM Plex Sans), `--wb-serif` (Source Serif 4), `--wb-mono` (IBM Plex Mono); sizes `--wb-text-2xs` (10.5px) to `--wb-text-3xl` (34px); weights `--wb-weight-regular`, `-medium`, `-bold` |
| Space | `--wb-space-0-5` (2px) to `--wb-space-12` (48px), on a 4px grid |
| Corners | `--wb-radius-xs` (3px), `-sm` (6px), `-md` (8px), `-lg` (10px), `-xl` (14px), `-pill` |
| Elevation | `--wb-shadow-sm` (controls, tables), `--wb-shadow` (canvas cards), `--wb-shadow-lg` (anything floating) |
| Motion | `--wb-dur-fast` (120ms), `--wb-dur-base` (200ms), `--wb-dur-slow` (380ms), `--wb-ease` |
| Controls | `--wb-control-h` (30px), `--wb-control-h-sm` (26px) |

`--wb-fg` and `--wb-muted` hold 4.5:1 on `bg`, `canvas`, `surface` and `accent-soft` in both themes; `--wb-edge` holds 3:1 on `surface` and on `canvas`, where tree edges are drawn (WCAG 1.4.11). Put `--wb-on-accent` on an accent fill, never the surface colour: the dark accent is light.

Light values apply by default. Dark values apply when the operating system prefers dark, unless the page root has `data-theme="light"`; and always inside an element with `data-theme="dark"`, or on `<wrybill-canvas theme="dark">`. Any element can set `data-theme` to fix the theme of its subtree.

Stylesheets contain no colour values of their own; a test checks this. Derive shades with `color-mix()` from tokens.

## Type

Sans for the interface. Serif for the names and definitions people read: `h1` and `h2`, the concept in the details panel, `skos:definition`, search hits and `.empty`. Mono for identifiers and numbers: IRIs, CURIEs, notations, counts, eyebrows and field labels. CURIEs are never uppercased. The app loads the three from Google Fonts in `index.html`.

## Layers

The CSS uses cascade layers, in the order `wb.tokens`, `wb.base`, `wb.primitives`, then `wb.app` for the app's own layout. A rule outside any layer wins over all of them, so a page embedding wrybill can override anything without matching selector specificity.

| File | Layer | Contents |
| --- | --- | --- |
| `tokens.css` | `wb.tokens` | The custom properties |
| `base.css` | `wb.base` | Element defaults: body type, serif headings, links, form controls with a focus halo, selects with a drawn chevron, `pre`, `kbd`, `details`, scrollbars, focus rings, reduced motion |
| `primitives.css` | `wb.primitives` | The components below |

## Components

| Class | Use |
| --- | --- |
| `.btn`, `.btn.primary`, `.btn.ghost`, `.btn.sm`, `.btn.icon` | Buttons. One `.primary` per screen. `.ghost` for dense toolbars, `.sm` inside rows. |
| `.link`, `.link.danger` | A button that reads as a link, for row actions |
| `.seg` | Segmented control: one of a few choices, such as the layout |
| `.tabs`, `.nav` | Tabs and page navigation; the current item has an accent underline |
| `.chip`, `.chips` | A concept or resource; `--branch` colours its dot |
| `.pill`, `.pill.accent`, `.pill.warn`, `.pill.branch` | Counts and flags: matches, missing properties, "+N" |
| `.tag` | A value type, language or datatype |
| `.card`, `.card.flat` | A bordered surface |
| `.table` | A data table with rounded corners and row hover |
| `.eyebrow`, `.meta`, `.empty`, `.muted`, `.mono`, `.serif` | Small text roles. `.empty` takes an `.actions` row for the way out |
| `.prose` | Text read at length: definitions and notes, capped at 65 characters a line |
| `.field-stack` | A label above its control |
| `.suggest`, `.suggest-dim` | An autocomplete list under a search box, and the page behind it |
| `.chip.removable` | An applied filter: the facet, the value and a cross that removes it |
| `.row.ghost`, `.item.ghost` | A concept listed under a broader concept that is not its canonical place |
| `.spine` | A column folded to a narrow strip: its name read top to bottom and its count |
| `.group` | A frame for an array of concepts under a node label: dashed, italic, no dot, not selectable |
| `.minimap` | An overview of a large canvas with the window as a rectangle |
| `.lit`, `.dim` | Neighbour highlight: the card in focus and the ones linked to it, and everything else at 40% |

Dot shapes say what kind of term a chip or row names in an ontology, so colour is never the only cue: a class is a square, an object property (`.dot.k-property`) a circle, a datatype property (`.dot.k-datatype`) a diamond and an individual (`.dot.k-individual`) a triangle. `.deprecated` strikes a label through.

## States

Hover: `--wb-surface-hover` ground, `--wb-edge` border. Press: `--wb-canvas` ground, no shadow. Focus: a 2px accent outline, or for text fields an accent border with a 3px accent halo. Selected: `--wb-accent-soft` ground with an inset accent bar, or a 2px accent outline on canvas cards. Disabled: 45% opacity.

## Theming an embedded canvas

Set custom properties on the element:

```css
wrybill-canvas {
  --wb-accent: #0a7d5a;
  --wb-b0: #7a3e9d;
}
```

## Principles

[principles.md](principles.md) lists the ten principles the surfaces are tested against: one structure with several views, finding in the tree and understanding on the canvas, readable or hidden, scent on every row, search and browse as one flow, the widest scope by default, no dead ends, two levels of disclosure, meaning never on colour alone, and the keyboard as a first-class path.

## Words

| Term | Means |
| --- | --- |
| canvas | The card presentation of a scheme: nested, compact or layered |
| layout | Nested, compact or layered |
| view | A saved view: one query choosing which properties to fetch and how to show them |
| map | A spatial, geographic display only |
| array | A collection of concepts drawn under a node label, such as "milk by source animal". Not a concept |
| focus | The canvas showing one concept's subtree as the whole drawing |

## Interface copy

- Labels are short. Longer explanation goes in a tooltip (`title`).
- Screens carry no explanatory sentences, including empty states and status messages: "No saved views", "Name required", "Saved".
- No marketing language.
- A label is never derived from part of an IRI. A resource without a label shows its full IRI in the monospace style.

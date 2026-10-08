# Design system

wrybill's look comes from one small package, `@wrybill/style`: design tokens, element defaults and a handful of named components. The app, the `<wrybill-canvas>` component, the list and resource pages, and the static SVG all use it. `/styles` in the app shows every token and component in the light and dark themes.

## Tokens

[packages/style/src/tokens.ts](../packages/style/src/tokens.ts) is the source. `pnpm tokens` writes [packages/style/tokens.css](../packages/style/tokens.css) from it, as `--wb-*` custom properties; a test fails if the two disagree. The SVG renderer imports the colours from `tokens.ts` directly, because an exported SVG needs colour values rather than variables.

| Group | Properties |
| --- | --- |
| Colour | `--wb-bg`, `--wb-canvas`, `--wb-grid`, `--wb-surface`, `--wb-fg`, `--wb-muted`, `--wb-border`, `--wb-edge`, `--wb-accent`, `--wb-danger`, `--wb-warn`, `--wb-warn-bg`, and `--wb-b0` to `--wb-b7` for top-concept branches |
| Type | `--wb-sans`, `--wb-mono`; sizes `--wb-text-2xs` (10.5px) to `--wb-text-2xl` (26px); weights `--wb-weight-regular`, `-medium`, `-bold` |
| Space | `--wb-space-0-5` (2px) to `--wb-space-12` (48px), on a 4px grid |
| Corners | `--wb-radius-xs` (3px), `-sm` (6px), `-md` (8px), `-lg` (10px), `-pill` |
| Other | `--wb-shadow`, `--wb-control-h` (30px) |

Light values apply by default. Dark values apply when the operating system prefers dark, unless the page root has `data-theme="light"`; and always inside an element with `data-theme="dark"`, or on `<wrybill-canvas theme="dark">`. Any element can set `data-theme` to fix the theme of its subtree.

Stylesheets contain no colour values of their own; a test checks this.

## Layers

The CSS uses cascade layers, in the order `wb.tokens`, `wb.base`, `wb.primitives`, then `wb.app` for the app's own layout. A rule outside any layer wins over all of them, so a page embedding wrybill can override anything without matching selector specificity.

| File | Layer | Contents |
| --- | --- | --- |
| `tokens.css` | `wb.tokens` | The custom properties |
| `base.css` | `wb.base` | Element defaults: body type, headings, form controls, `pre`, focus rings, reduced motion |
| `primitives.css` | `wb.primitives` | The components below |

## Components

| Class | Use |
| --- | --- |
| `.btn`, `.btn.primary`, `.btn.icon` | Buttons. One `.primary` per screen. |
| `.link`, `.link.danger` | A button that reads as a link, for row actions |
| `.seg` | Segmented control: one of a few choices, such as the layout |
| `.tabs`, `.nav` | Tabs and page navigation; the current item is underlined |
| `.chip`, `.chips` | A concept or resource; `--branch` colours its dot |
| `.pill`, `.pill.accent`, `.pill.warn`, `.pill.branch` | Counts and flags: matches, missing properties, "+N" |
| `.tag` | A value type, language or datatype |
| `.card` | A bordered surface |
| `.table` | A data table |
| `.eyebrow`, `.meta`, `.empty`, `.muted`, `.mono` | Small text roles |
| `.field-stack` | A label above its control |

## Theming an embedded canvas

Set custom properties on the element:

```css
wrybill-canvas {
  --wb-accent: #0a7d5a;
  --wb-b0: #7a3e9d;
}
```

## Words

| Term | Means |
| --- | --- |
| canvas | The card presentation of a scheme: nested, compact or layered |
| layout | Nested, compact or layered |
| view | A saved view: one query choosing which properties to fetch and how to show them |
| map | A spatial, geographic display only |

## Interface copy

- Labels are short. Longer explanation goes in a tooltip (`title`).
- Screens carry no explanatory sentences, including empty states and status messages: "No saved views", "Name required", "Saved".
- No marketing language.
- A label is never derived from part of an IRI. A resource without a label shows its full IRI in the monospace style.

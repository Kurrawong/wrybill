import { GH, H, LH, RB, RH, buildEdges, edgePath, exprText, rowAnchorWidth, type Box, type CardRow, type Layout, type Tree } from '@wrybill/core';
import { FONT, TEXT as T } from '@wrybill/style';
import { DARK, LIGHT, branchColor, mix, tint, type Palette } from './theme.ts';

/** Returns the rendered width in px of `text` at `size` px and the given font weight. */
export type Measure = (text: string, size: number, weight: number, mono: boolean) => number;

/**
 * Width estimate for environments without font metrics (Node). IBM Plex Sans averages about 0.55em
 * per character in mixed-case text; IBM Plex Mono is 0.6em. Labels are truncated against this
 * estimate, so a long label may be cut slightly early or late.
 */
export const estimate: Measure = (text, size, weight, mono) =>
  text.length * size * (mono ? .6 : weight >= 600 ? .58 : .55);

export interface SvgOptions {
  theme?: 'light' | 'dark';
  /** Colours to draw with, such as a palette's; else the default palette's for `theme`. */
  colors?: Palette;
  /** Draw every skos:related link. Defaults to false. */
  showRelated?: boolean;
  measure?: Measure;
  margin?: number;
}

const SANS = FONT.sans.replace(/"/g, "'");
const SERIF = FONT.serif.replace(/"/g, "'");
const MONO = FONT.mono.replace(/"/g, "'");

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function fit(text: string, max: number, size: number, weight: number, mono: boolean, measure: Measure): string {
  if (measure(text, size, weight, mono) <= max) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(text.slice(0, mid) + '…', size, weight, mono) <= max) lo = mid; else hi = mid - 1;
  }
  return text.slice(0, lo).trimEnd() + '…';
}

/** A card's rows under its header, as in the canvas: the property or individual, then the rest in the muted colour. */
function rowsSVG(rows: CardRow[], b: Box, c: string, p: Palette, measure: Measure): string {
  const out: string[] = [];
  const x = b.x + 12, inner = b.w - 22;
  let y = b.y + H;
  rows.forEach((r, i) => {
    if (i > 0 && r.kind !== rows[i - 1].kind) {
      y += RB;
      out.push(`<line x1="${b.x + 12}" x2="${b.x + b.w - 10}" y1="${y - 3}" y2="${y - 3}" stroke="${p.border}" stroke-dasharray="3 2"/>`);
    }
    const cy = y + RH / 2 + 4;
    let hx = x;
    if (r.kind === 'individual') {
      out.push(`<rect x="${x + 1}" y="${cy - 6}" width="5" height="5" fill="${c}" transform="rotate(45 ${x + 3.5} ${cy - 3.5})"/>`);
      hx += 13;
    }
    const mono = r.kind === 'more' || !!r.head.unlabelled;
    const size = mono ? T['2xs'] : T.xs;
    const head = fit(r.head.text, inner * .58 - (hx - x), size, r.kind === 'more' ? 600 : 400, mono, measure);
    out.push(`<text x="${hx}" y="${cy}" font-size="${size}"${mono ? ` font-family="${MONO}"` : ''} fill="${r.kind === 'restriction' || r.kind === 'more' ? p.muted : p.fg}">${xml(head)}</text>`);
    const tail = r.kind === 'property' && r.tail.length ? `→ ${exprText(r.tail)}` : exprText(r.tail);
    if (tail) {
      const tx = hx + measure(head, size, 400, mono) + 6;
      out.push(`<text x="${tx}" y="${cy}" font-size="${T.xs}" fill="${p.muted}">${xml(fit(tail, x + inner - tx, T.xs, 400, false, measure))}</text>`);
    }
    y += RH;
  });
  return out.join('');
}

/** A standalone SVG document for a layout: no scripts, colours as attributes, fonts with fallbacks. */
export function renderSVG(tree: Tree, layout: Layout, opts: SvgOptions = {}): string {
  const p: Palette = opts.colors ?? (opts.theme === 'dark' ? DARK : LIGHT);
  const measure = opts.measure ?? estimate;
  const m = opts.margin ?? 24;
  const { boxes, visible } = layout;

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of visible) {
    const b = boxes.get(id)!;
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  const vw = x1 - x0 + 2 * m, vh = y1 - y0 + 2 * m;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(vw)}" height="${Math.ceil(vh)}" viewBox="${x0 - m} ${y0 - m} ${vw} ${vh}" font-family="${SANS}">`);
  out.push(`<title>${xml(tree.nodes.get(tree.root)!.label)}</title>`);
  out.push(`<rect x="${x0 - m}" y="${y0 - m}" width="${vw}" height="${vh}" fill="${p.canvas}"/>`);

  const edges = buildEdges(tree, layout);
  // Links attach where a row's label ends; layout.boxes keeps the full slot for drawing.
  const anchors = new Map(boxes);
  for (const [id, b] of boxes) if (b.shape === 'row') {
    const n = tree.nodes.get(id)!;
    const w = n.unlabelled ? measure(n.label, T['2xs'], 400, true) : measure(n.label, T.sm, 400, false);
    anchors.set(id, { ...b, w: rowAnchorWidth(tree, layout, id, w) });
  }
  const edgeAttrs = {
    tree: `stroke="${p.edge}" stroke-width="1.25"`,
    poly: `stroke="${p.muted}" stroke-width="1.4" stroke-dasharray="6 4"`,
    rel: `stroke="${p.accent}" stroke-width="1.7" stroke-dasharray="0.5 4.5" stroke-linecap="round" opacity="0.8"`,
  };
  const path = (e: (typeof edges)[number]) =>
    `<path d="${edgePath(e, anchors, layout.view, layout.kinds)}" fill="none" ${edgeAttrs[e.type]}/>`;

  out.push('<g>');
  for (const e of edges) if (e.type === 'tree') out.push(path(e));
  out.push('</g>');

  // Depth counts from the root drawn, so a focused subtree is styled like a whole scheme.
  const d0 = tree.nodes.get(tree.root)!.depth;
  for (const id of tree.order) {
    if (!visible.has(id)) continue;
    const n = tree.nodes.get(id)!, b = boxes.get(id)!;
    const isRoot = id === tree.root, depth = n.depth - d0;
    const c = branchColor(p, n.branch);
    const collapsed = n.kids.length > 0 && !visible.has(n.kids[0]);
    const g: string[] = [];

    // An array of concepts under a node label: a dashed frame in the nested view, a dashed card
    // elsewhere; the label in italic serif, no dot, no notation.
    if (n.collection) {
      const h = b.shape === 'group' ? b.h : H, ly = b.shape === 'group' ? GH / 2 + 4 : H / 2 + 4;
      out.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${h}" rx="8" fill="none" stroke="${p.edge}" stroke-dasharray="4 3"/>`);
      out.push(`<text x="${b.x + 12}" y="${b.y + ly}" font-size="${T.sm}" font-family="${SERIF}" font-style="italic" fill="${p.muted}">${xml(fit(n.label, b.w - 22, T.sm, 400, false, measure))}</text>`);
      continue;
    }

    if (b.shape === 'row') {
      const cy = b.y + LH / 2;
      g.push(`<rect x="${b.x + 8}" y="${cy - 3}" width="6" height="6" rx="1.5" fill="${c}"/>`);
      const right = collapsed ? 30 : 8;
      g.push(n.unlabelled
        ? `<text x="${b.x + 21}" y="${cy + 3.8}" font-size="${T['2xs']}" font-family="${MONO}" fill="${p.muted}">${xml(fit(n.label, b.w - 21 - right, T['2xs'], 400, true, measure))}</text>`
        : `<text x="${b.x + 21}" y="${cy + 4.3}" font-size="${T.sm}" fill="${p.fg}">${xml(fit(n.label, b.w - 21 - right, T.sm, 400, false, measure))}</text>`);
      if (collapsed) g.push(`<text x="${b.x + b.w - 8}" y="${cy + 3.8}" font-size="${T['2xs']}" font-weight="600" font-family="${MONO}" fill="${mix(c, p.fg, .8)}" text-anchor="end">+${n.kids.length}</text>`);
      out.push(`<g>${g.join('')}</g>`);
      continue;
    }

    // Rows are laid out by the nested view only.
    const rows = layout.view === 'nested' && n.rows?.length ? n.rows : undefined;
    const dark = isRoot && b.shape === 'card' && !n.rows;
    if (b.shape === 'box') {
      out.push(isRoot
        ? `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="${p.canvas}" stroke="${p.edge}" stroke-dasharray="4 3"/>`
        : `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="${mix(c, p.surface, tint(depth))}" stroke="${mix(c, p.border, .26)}"/>`);
    } else {
      const stroke = dark ? p.fg : depth === 1 ? mix(c, p.border, .45) : p.border;
      // A collapsed card is drawn as a stack of three, as in the interactive canvas.
      const h = layout.view === 'nested' && n.rows ? b.h : H;
      if (collapsed) for (const d of [6, 3])
        out.push(`<rect x="${b.x + d}" y="${b.y + d}" width="${b.w}" height="${h}" rx="8" fill="${p.surface}" stroke="${p.border}"/>`);
      out.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${h}" rx="8" fill="${dark ? p.fg : p.surface}" stroke="${stroke}"/>`);
    }
    if (rows) g.push(rowsSVG(rows, b, c, p, measure));
    const fg = dark ? p.surface : p.fg, muted = dark ? mix(p.surface, p.fg, .7) : p.muted;
    const weight = depth <= 1 ? 600 : 500;
    const chip = collapsed ? 44 : 10;
    g.push(isRoot
      ? `<circle cx="${b.x + 16}" cy="${b.y + H / 2}" r="4" fill="${dark ? p.surface : p.fg}"/>`
      : `<rect x="${b.x + 12}" y="${b.y + H / 2 - 4}" width="8" height="8" rx="2" fill="${c}"/>`);
    const sub = [n.sub, n.note].filter(Boolean).join(' · ');
    if (n.unlabelled) {
      // No label in the source: the full IRI in monospace, over two lines when there is no notation.
      const max = b.w - 29 - chip, per = Math.max(1, Math.floor(max / (T['2xs'] * .6)));
      const lines = sub ? [fit(n.label, max, T['2xs'], 400, true, measure)] : [n.label.slice(0, per), n.label.slice(per)].filter(Boolean);
      if (lines[1]) lines[1] = fit(lines[1], max, T['2xs'], 400, true, measure);
      const y0 = sub ? 22 : lines.length > 1 ? 21 : 29;
      lines.forEach((l, i) => g.push(`<text x="${b.x + 29}" y="${b.y + y0 + i * 13}" font-size="${T['2xs']}" font-family="${MONO}" fill="${muted}">${xml(l)}</text>`));
    } else {
      g.push(`<text x="${b.x + 29}" y="${b.y + 22}" font-size="${T.md}" font-weight="${weight}" fill="${fg}">${xml(fit(n.label, b.w - 29 - chip, T.md, weight, false, measure))}</text>`);
    }
    g.push(`<text x="${b.x + 29}" y="${b.y + 37}" font-size="${T['2xs']}" font-family="${MONO}" fill="${muted}">${xml(fit(sub, b.w - 29 - chip, T['2xs'], 400, true, measure))}</text>`);
    if (collapsed) {
      const label = `+${n.kids.length}`, w = label.length * 6.6 + 14, x = b.x + b.w - 8 - w;
      g.push(`<rect x="${x}" y="${b.y + H / 2 - 11}" width="${w}" height="22" rx="11" fill="${mix(c, p.surface, .14)}"/>`);
      g.push(`<text x="${x + w / 2}" y="${b.y + H / 2 + 4}" font-size="${T.xs}" font-weight="600" font-family="${MONO}" fill="${mix(c, p.fg, .8)}" text-anchor="middle">${label}</text>`);
    }
    out.push(`<g>${g.join('')}</g>`);
  }

  out.push('<g>');
  for (const e of edges) if (!e.indirect && (e.type === 'poly' || (e.type === 'rel' && opts.showRelated))) out.push(path(e));
  out.push('</g></svg>');
  return out.join('\n');
}

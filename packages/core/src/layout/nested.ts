import type { Box, Tree } from '../types.ts';
import { GH, H, LG, LH, NG, PAD, W, WR, rowsHeight, visKids, type Expanded } from './common.ts';

interface Item { w: number; h: number; k?: string; cells?: { k: string; dx: number; dy: number }[]; fixed?: boolean }
interface Placed extends Item { dx: number; dy: number }
interface Packing { out: Placed[]; w: number; h: number }

/**
 * Bottom-left skyline packing at a fixed maximum width. Each item goes at the lowest point of the
 * skyline where it fits, leftmost on ties.
 */
function skyline(items: Item[], maxW: number): Packing {
  let sky = [{ x: 0, w: maxW, y: 0 }];
  const out: Placed[] = [];
  for (const it of items) {
    const w = it.w + NG, h = it.h + NG;
    let best: { x: number; y: number } | null = null;
    for (let i = 0; i < sky.length; i++) {
      const x = sky[i].x;
      if (x + w > maxW + .01) break;
      let y = 0, cov = 0;
      for (let j = i; j < sky.length && cov < w - .01; j++) { y = Math.max(y, sky[j].y); cov += sky[j].w; }
      if (!best || y < best.y - .01) best = { x, y };
    }
    out.push({ ...it, dx: best!.x, dy: best!.y });
    const nx = best!.x, ne = nx + w, next: typeof sky = [];
    for (const s of sky) {
      const se = s.x + s.w;
      if (se <= nx || s.x >= ne) { next.push(s); continue; }
      if (s.x < nx) next.push({ x: s.x, w: nx - s.x, y: s.y });
      if (se > ne) next.push({ x: ne, w: se - ne, y: s.y });
    }
    next.push({ x: nx, w, y: best!.y + h });
    next.sort((a, b) => a.x - b.x);
    sky = [];
    for (const s of next) {
      const l = sky[sky.length - 1];
      if (l && Math.abs(l.y - s.y) < .01) l.w += s.w; else sky.push({ ...s });
    }
  }
  return { out, w: Math.max(...out.map(o => o.dx + o.w)), h: Math.max(...out.map(o => o.dy + o.h)) };
}

/**
 * Tries 31 widths and two orders (as given, and tallest first) and keeps the packing with the
 * smallest area, penalised by how far its width:height ratio is from `aspect`. The given order
 * (the siblings' order) is kept unless tallest-first packs at least 25% tighter, so opening or
 * closing one card seldom reorders its siblings.
 */
function pack(items: Item[], aspect: number): Packing {
  if (items.length === 1) return { out: [{ ...items[0], dx: 0, dy: 0 }], w: items[0].w, h: items[0].h };
  const lo = Math.max(...items.map(i => i.w)) + NG, hi = items.reduce((a, i) => a + i.w + NG, 0);
  const orders = [items, [...items].sort((a, b) => b.h - a.h || b.w - a.w)];
  let best: (Packing & { score: number }) | null = null;
  orders.forEach((ord, sorted) => {
    for (let s = 0; s <= 30; s++) {
      const r = skyline(ord, lo + (hi - lo) * s / 30);
      const a = r.w / r.h, pen = Math.max(a / aspect, aspect / a);
      const score = r.w * r.h * Math.pow(pen, .6) * (sorted ? 1.25 : 1);
      if (!best || score < best.score) best = { ...r, score };
    }
  });
  return best!;
}

/**
 * Grows each child container right and down into free space, so leftover room sits inside a box.
 * Leaf cards keep their size, so every class card of a kind looks the same.
 */
function stretch(out: Placed[], cw: number, ch: number) {
  for (const o of out) {
    if (o.cells || o.fixed) continue;
    let right = cw, bottom = ch;
    for (const j of out)
      if (j !== o && j.dy < o.dy + o.h && j.dy + j.h > o.dy && j.dx >= o.dx + o.w) right = Math.min(right, j.dx - NG);
    o.w = Math.max(o.w, right - o.dx);
    for (const j of out)
      if (j !== o && j.dx < o.dx + o.w && j.dx + j.w > o.dx && j.dy >= o.dy + o.h) bottom = Math.min(bottom, j.dy - NG);
    o.h = Math.max(o.h, bottom - o.dy);
  }
}

/** Leaves as one list block, filled column by column, with roughly a 1.6 width:height ratio. */
function leafBlock(ls: string[]): Item {
  const n = ls.length;
  const cols = Math.max(1, Math.round(Math.sqrt(n * (LH + LG) * 1.6 / (W + NG))));
  const rows = Math.ceil(n / cols);
  return {
    cells: ls.map((k, i) => ({ k, dx: Math.floor(i / rows) * (W + NG), dy: (i % rows) * (LH + LG) })),
    w: cols * W + (cols - 1) * NG,
    h: rows * (LH + LG) - LG,
  };
}

export interface NestedOptions {
  /** Target width:height ratio of the whole drawing, usually the viewport's. */
  aspect?: number;
}

/**
 * Nested view. A concept with visible narrower concepts is a container. Its leaf children form one
 * list block; that block and the child containers are packed inside it. Containers below the
 * scheme aim for a 1.6 ratio.
 *
 * A node with `rows` (an ontology's class) is a card, never a list row: a leaf is packed as a card
 * as tall as its rows, and a container keeps its rows under its header, above its children.
 *
 * An array node is a group frame: a shorter label line, with its members packed inside it.
 */
export function nestedLayout(tree: Tree, expanded: Expanded, opts: NestedOptions = {}) {
  const aspect = Math.max(.6, Math.min(3, opts.aspect ?? 1.6));
  const boxes = new Map<string, Box>();
  const size = new Map<string, { w: number; h: number }>();
  const plan = new Map<string, Placed[]>();
  const kids = (id: string) => visKids(tree, expanded, id);
  const rows = (id: string) => tree.nodes.get(id)!.rows;
  const carded = (id: string) => !!kids(id).length || rows(id) !== undefined;
  const width = (id: string) => (rows(id) !== undefined ? WR : W);
  const group = (id: string) => !!tree.nodes.get(id)!.collection;
  /** The header above a container's children: a card and its rows, or an array's label line. */
  const head = (id: string) => (group(id) ? GH : H + rowsHeight(rows(id)));

  function measure(id: string) {
    const ks = kids(id);
    if (!ks.length) {
      const s = group(id) ? { w: W, h: GH } : id === tree.root || rows(id) ? { w: width(id), h: head(id) } : { w: W, h: LH };
      size.set(id, s);
      return s;
    }
    const items: Item[] = ks.filter(carded).map(k => ({ k, ...measure(k), fixed: !kids(k).length }));
    const leaves = ks.filter(k => !carded(k));
    if (leaves.length) items.unshift(leafBlock(leaves));
    const p = pack(items, id === tree.root ? aspect : 1.6);
    stretch(p.out, p.w, p.h);
    plan.set(id, p.out);
    const s = { w: Math.max(width(id), p.w + 2 * PAD), h: head(id) + p.h + PAD };
    size.set(id, s);
    return s;
  }

  function place(id: string, x: number, y: number, w?: number, h?: number) {
    const s = size.get(id)!;
    const shape = group(id) ? 'group' : kids(id).length ? 'box' : id === tree.root || rows(id) !== undefined ? 'card' : 'row';
    boxes.set(id, { x, y, w: w ?? s.w, h: h ?? s.h, shape });
    const top = y + head(id);
    for (const o of plan.get(id) ?? []) {
      const ox = x + PAD + o.dx, oy = top + o.dy;
      if (o.cells) o.cells.forEach(c => boxes.set(c.k, { x: ox + c.dx, y: oy + c.dy, w: W, h: LH, shape: 'row' }));
      else place(o.k!, ox, oy, o.w, o.h);
    }
  }

  measure(tree.root);
  place(tree.root, 0, 0);
  return { boxes, kinds: new Map() };
}

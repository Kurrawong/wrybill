import { GY, H, IND, LAYER, W, isAncestor, rep } from './layout/common.ts';
import type { Box, Edge, EdgeKind, Layout, Tree, View } from './types.ts';

/**
 * Edges to draw for a layout. Tree edges are omitted in the nested view, where containment shows
 * the hierarchy. A poly or related link whose end is collapsed is drawn to the nearest visible
 * ancestor, and dropped when both ends land on the same node or on an ancestor and its descendant.
 */
export function buildEdges(tree: Tree, layout: Pick<Layout, 'view' | 'visible'>): Edge[] {
  const { view, visible } = layout;
  const list: Edge[] = [];
  if (view !== 'nested')
    for (const id of tree.order) {
      const p = tree.nodes.get(id)!.parent;
      if (p && visible.has(id)) list.push({ key: `t ${id}`, a: p, b: id, type: 'tree', src: [p, id] });
    }
  const links = new Map<string, Edge>();
  const add = (x: string, y: string, type: 'poly' | 'rel') => {
    const A = rep(tree, visible, x), B = rep(tree, visible, y);
    if (A === B || isAncestor(tree, A, B) || isAncestor(tree, B, A)) return;
    const key = `${type} ${type === 'rel' ? [A, B].sort().join(' ') : `${A} ${B}`}`;
    const indirect = A !== x || B !== y;
    const prev = links.get(key);
    // Several links can land on the same two cards; a direct one wins over indirect ones.
    if (prev && (indirect || !prev.indirect)) return;
    const e: Edge = { key, a: A, b: B, type, src: [x, y], indirect };
    if (prev) list[list.indexOf(prev)] = e; else list.push(e);
    links.set(key, e);
  };
  for (const [b, n] of tree.poly) add(b, n, 'poly');
  for (const [x, y] of tree.related) add(x, y, 'rel');
  return list;
}

/** Left edge of a list row's label: padding, bullet and gap. */
export const ROW_TEXT_X = 21;

/**
 * Width a list row's links attach to: where its label ends, plus a small gap, so a link starts
 * next to the text instead of at the edge of the row's slot. `labelWidth` is the rendered width
 * of the label. A collapsed row keeps its full width, because its "+N" control sits at the right.
 */
export function rowAnchorWidth(tree: Tree, layout: Layout, id: string, labelWidth: number): number {
  const b = layout.boxes.get(id)!;
  const n = tree.nodes.get(id)!;
  if (b.shape !== 'row' || (n.kids.length && !layout.visible.has(n.kids[0]))) return b.w;
  return Math.min(b.w, ROW_TEXT_X + labelWidth + 4);
}

/** Orthogonal polyline through `pts` with rounded corners. */
export function orth(pts: [number, number][], r = 7): string {
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    const l1 = Math.hypot(x1 - x0, y1 - y0), l2 = Math.hypot(x2 - x1, y2 - y1);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    if (rr < .5) { d += `L${f(x1)},${f(y1)}`; continue; }
    d += `L${f(x1 - (x1 - x0) / l1 * rr)},${f(y1 - (y1 - y0) / l1 * rr)}` +
      `Q${f(x1)},${f(y1)} ${f(x1 + (x2 - x1) / l2 * rr)},${f(y1 + (y2 - y1) / l2 * rr)}`;
  }
  const l = pts[pts.length - 1];
  return d + `L${f(l[0])},${f(l[1])}`;
}

/** Curve between the nearest sides of two boxes. A container is anchored on its header. */
export function curve(A: Box, B: Box): string {
  const f = (n: number) => Math.round(n * 10) / 10;
  const ha = Math.min(A.h, H), hb = Math.min(B.h, H);
  const ax = A.x + A.w / 2, ay = A.y + ha / 2, bx = B.x + B.w / 2, by = B.y + hb / 2;
  const dx = bx - ax, dy = by - ay;
  if (Math.abs(dx) > Math.abs(dy)) {
    const s = Math.sign(dx);
    const sx = s > 0 ? A.x + A.w : A.x, ex = s > 0 ? B.x : B.x + B.w;
    const c = Math.max(30, Math.abs(ex - sx) / 2) * s;
    return `M${f(sx)},${f(ay)}C${f(sx + c)},${f(ay)} ${f(ex - c)},${f(by)} ${f(ex)},${f(by)}`;
  }
  const s = Math.sign(dy) || 1;
  const sy = s > 0 ? A.y + ha : A.y, ey = s > 0 ? B.y : B.y + hb;
  const c = Math.max(30, Math.abs(ey - sy) / 2) * s;
  return `M${f(ax)},${f(sy)}C${f(ax)},${f(sy + c)} ${f(bx)},${f(ey - c)} ${f(bx)},${f(ey)}`;
}

/** SVG path data for an edge, given the current boxes (which may be mid-animation). */
export function edgePath(e: Edge, boxes: Map<string, Box>, view: View, kinds: Map<string, EdgeKind>): string {
  const A = boxes.get(e.a)!, B = boxes.get(e.b)!;
  const orthogonal = e.type === 'tree' || (e.type === 'poly' && view === 'layered');
  if (!orthogonal) return curve(A, B);
  const kind = e.type === 'poly' ? 'layer' : (kinds.get(e.b) ?? 'layer');
  const pcx = A.x + W / 2, pb = A.y + H, ccx = B.x + W / 2, cm = B.y + H / 2;
  const bus = pb + GY / 2, spine = B.x - IND / 2;
  if (kind === 'sub') return orth([[pcx, pb], [pcx, bus], [ccx, bus], [ccx, B.y]]);
  if (kind === 'col') return orth([[pcx, pb], [pcx, bus], [spine, bus], [spine, cm], [B.x, cm]]);
  if (kind === 'stack') return orth([[spine, pb], [spine, cm], [B.x, cm]]);
  const my = B.y - LAYER / 2;
  return orth([[pcx, pb], [pcx, my], [ccx, my], [ccx, B.y]]);
}

import type { Box, EdgeKind, Tree } from '../types.ts';
import { GX, GY, H, IND, SG, W, visKids, type Expanded } from './common.ts';

/**
 * Compact view. A node whose visible children are all leaves stacks them in an indented column.
 * Otherwise its branch children spread in a row below it, and any leaf siblings share one column
 * at the left of that row.
 */
export function compactLayout(tree: Tree, expanded: Expanded) {
  const boxes = new Map<string, Box>(), kinds = new Map<string, EdgeKind>();
  const size = new Map<string, { w: number; h: number }>();
  const kids = (id: string) => visKids(tree, expanded, id);
  const split = (id: string) => {
    const ks = kids(id);
    return { ks, subs: ks.filter(k => kids(k).length), leaves: ks.filter(k => !kids(k).length) };
  };
  const rowWidth = (subs: string[], leaves: string[]) => {
    const ws = subs.map(k => size.get(k)!.w);
    if (leaves.length) ws.unshift(IND + W);
    return ws.reduce((a, b) => a + b, 0) + GX * (ws.length - 1);
  };
  const card = (x: number, y: number): Box => ({ x, y, w: W, h: H, shape: 'card' });

  function measure(id: string) {
    const { ks, subs, leaves } = split(id);
    let s;
    if (!ks.length) s = { w: W, h: H };
    else if (!subs.length) s = { w: IND + W, h: H + ks.length * (H + SG) };
    else {
      subs.forEach(measure);
      const hs = subs.map(k => size.get(k)!.h);
      if (leaves.length) hs.push(leaves.length * (H + SG) - SG);
      s = { w: Math.max(W, rowWidth(subs, leaves)), h: H + GY + Math.max(...hs) };
    }
    size.set(id, s);
  }

  function place(id: string, x: number, y: number) {
    const { ks, subs, leaves } = split(id);
    const s = size.get(id)!;
    if (!ks.length) { boxes.set(id, card(x, y)); return; }
    if (!subs.length) {
      boxes.set(id, card(x, y));
      let cy = y + H + SG;
      for (const k of leaves) { boxes.set(k, card(x + IND, cy)); kinds.set(k, 'stack'); cy += H + SG; }
      return;
    }
    const rowW = rowWidth(subs, leaves);
    boxes.set(id, card(x + (s.w - W) / 2, y));
    let cx = x + (s.w - rowW) / 2;
    const cy = y + H + GY;
    if (leaves.length) {
      let ly = cy;
      for (const k of leaves) { boxes.set(k, card(cx + IND, ly)); kinds.set(k, 'col'); ly += H + SG; }
      cx += IND + W + GX;
    }
    for (const k of subs) { place(k, cx, cy); kinds.set(k, 'sub'); cx += size.get(k)!.w + GX; }
  }

  measure(tree.root);
  place(tree.root, 0, 0);
  return { boxes, kinds };
}

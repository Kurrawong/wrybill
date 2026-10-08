import type ELKType from 'elkjs/lib/elk.bundled.js';
import type { Box, EdgeKind, Tree } from '../types.ts';
import { H, LAYER, W } from './common.ts';

let elk: InstanceType<typeof ELKType> | undefined;

/**
 * Layered view: ELK's Sugiyama-style layout over primary and secondary broader links.
 * ELK is about 1.4 MB, so it is imported the first time this view is used.
 */
export async function layeredLayout(tree: Tree, visible: ReadonlySet<string>) {
  if (!elk) {
    const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
    elk = new ELK();
  }
  const ids = tree.order.filter(id => visible.has(id));
  const edges = [];
  for (const id of ids) {
    const p = tree.nodes.get(id)!.parent;
    if (p) edges.push({ id: `p ${id}`, sources: [p], targets: [id] });
  }
  for (const [b, n] of tree.poly)
    if (visible.has(b) && visible.has(n)) edges.push({ id: `s ${b} ${n}`, sources: [b], targets: [n] });
  const g = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.layered.spacing.nodeNodeBetweenLayers': String(LAYER),
      'elk.spacing.nodeNode': '14',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
    children: ids.map(id => ({ id, width: W, height: H })),
    edges,
  });
  const boxes = new Map<string, Box>(), kinds = new Map<string, EdgeKind>();
  for (const n of g.children ?? []) {
    boxes.set(n.id, { x: n.x ?? 0, y: n.y ?? 0, w: W, h: H, shape: 'card' });
    kinds.set(n.id, 'layer');
  }
  return { boxes, kinds };
}

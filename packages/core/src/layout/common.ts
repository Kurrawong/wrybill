import type { Tree } from '../types.ts';

/** Card size. */
export const W = 188, H = 50;
/** Compact view: gap between subtrees in a row, gap between a parent and its row of children. */
export const GX = 20, GY = 40;
/** Compact view: indent and vertical gap of a stacked column of leaves. */
export const IND = 22, SG = 8;
/** Nested view: container padding, gap between packed items, list row height and gap. */
export const PAD = 10, NG = 10, LH = 26, LG = 2;
/** Layered view: spacing between layers. */
export const LAYER = 44;

export type Expanded = ReadonlySet<string>;

export const visKids = (tree: Tree, expanded: Expanded, id: string): string[] =>
  expanded.has(id) ? tree.nodes.get(id)!.kids : [];

export function visibleSet(tree: Tree, expanded: Expanded): Set<string> {
  const s = new Set<string>();
  const walk = (id: string) => { s.add(id); visKids(tree, expanded, id).forEach(walk); };
  walk(tree.root);
  return s;
}

/** The nearest visible node at or above `id`. */
export function rep(tree: Tree, visible: ReadonlySet<string>, id: string): string {
  while (!visible.has(id)) id = tree.nodes.get(id)!.parent!;
  return id;
}

export function isAncestor(tree: Tree, a: string, b: string): boolean {
  for (let p = tree.nodes.get(b)!.parent; p; p = tree.nodes.get(p)!.parent) if (p === a) return true;
  return false;
}

/** Every node with children: the state that shows the whole tree. */
export const expandAll = (tree: Tree): Set<string> =>
  new Set(tree.order.filter(id => tree.nodes.get(id)!.kids.length));

/** Nodes with children down to `depth` (the scheme is depth 0). */
export const expandToDepth = (tree: Tree, depth: number): Set<string> =>
  new Set(tree.order.filter(id => { const n = tree.nodes.get(id)!; return n.kids.length && n.depth < depth; }));

/** Expand everything for schemes of up to `limit` concepts; for larger ones, show top concepts and their children. */
export const defaultExpanded = (tree: Tree, limit = 250): Set<string> =>
  tree.order.length - 1 <= limit ? expandAll(tree) : expandToDepth(tree, 2);

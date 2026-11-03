import type { CardRow, Tree } from '../types.ts';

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
/** Nested view, cards with rows: card width, row height, gap where the kind of row changes, padding below the last row. */
export const WR = 248, RH = 20, RB = 6, RPAD = 8;
/** Nested view: height of an array's node label line, above its member concepts. */
export const GH = 30;

/** Height of a card's rows, below its 50px header. */
export function rowsHeight(rows: CardRow[] | undefined): number {
  if (!rows?.length) return 0;
  const breaks = rows.filter((r, i) => i > 0 && r.kind !== rows[i - 1].kind).length;
  return rows.length * RH + breaks * RB + RPAD;
}

export type Expanded = ReadonlySet<string>;

/** An array node is never collapsed: its members show whenever it does. */
export const visKids = (tree: Tree, expanded: Expanded, id: string): string[] =>
  expanded.has(id) || tree.nodes.get(id)!.collection ? tree.nodes.get(id)!.kids : [];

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

/**
 * Nodes with children down to `depth` levels below the root (the root is depth 0, so in a focused
 * subtree depth counts from the focused concept). An array node opens with its parent.
 */
export const expandToDepth = (tree: Tree, depth: number): Set<string> => {
  const d0 = tree.nodes.get(tree.root)!.depth;
  return new Set(tree.order.filter(id => { const n = tree.nodes.get(id)!; const d = n.depth - d0; return n.kids.length && (n.collection ? d <= depth : d < depth); }));
};

/**
 * Expand everything for schemes of up to `limit` concepts. A larger scheme opens on its top
 * concepts alone, each a stack with its count, readable at any size; the reader focuses on one
 * to go further (see `subtree`).
 */
export const defaultExpanded = (tree: Tree, limit = 250): Set<string> =>
  tree.order.length - 1 <= limit ? expandAll(tree) : expandToDepth(tree, 1);

/** The largest scheme that opens fully expanded. */
export const EXPAND_LIMIT = 250;

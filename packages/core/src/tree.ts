import { compact } from './parse.ts';
import type { Collection, Concept, Scheme, SiblingOrder, Tree, TreeNode, Vocab } from './types.ts';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Sort key for siblings: notation when both have one, otherwise label. */
export function compareConcepts(a: Concept, b: Concept): number {
  if (a.notation && b.notation) return collator.compare(a.notation, b.notation) || collator.compare(a.label, b.label);
  return collator.compare(a.label, b.label) || collator.compare(a.iri, b.iri);
}

/** Sort key for siblings by label alone. */
export const compareLabels = (a: Concept, b: Concept): number => collator.compare(a.label, b.label) || collator.compare(a.iri, b.iri);

export const ALL_CONCEPTS = 'urn:wrybill:all-concepts';

export interface TreeOptions {
  /** How siblings are ordered. Defaults to 'notation'. */
  order?: SiblingOrder;
  /** Whether collections become array nodes. Defaults to true. */
  collections?: boolean;
}

/**
 * Builds a spanning tree for one scheme.
 *
 * When the vocabulary is a closure (see `buildVocab`), every concept is a member: the closure query
 * chose them. Otherwise, for a whole document, members are concepts that name the scheme
 * (skos:inScheme, skos:topConceptOf, skos:hasTopConcept) plus every concept reachable from its top
 * concepts through skos:narrower. When the scheme names no members, or the document has no scheme,
 * all concepts are used.
 *
 * Top concepts are the declared ones plus any member without a broader concept among the members.
 * Each concept's primary parent is chosen by breadth-first search from the top concepts, visiting
 * siblings in the chosen order: a concept goes under the first concept that reaches it at
 * the shallowest depth. Every other broader link becomes a `poly` link. Concepts reachable only
 * through a cycle become top concepts, so the result is always a tree.
 *
 * A collection whose members all have the same primary parent becomes an array node under that
 * parent, with the members as its kids (see `TreeNode.collection`). Members of an ordered
 * collection keep its order. A collection whose members have different parents is not drawn; the
 * details still list it.
 */
export function buildTree(vocab: Vocab, schemeIri?: string, opts: TreeOptions = {}): Tree {
  const { concepts } = vocab;
  const order: SiblingOrder = opts.order ?? 'notation';
  const compare = order === 'label' ? compareLabels : compareConcepts;
  const C = (iri: string) => concepts.get(iri)!;
  const scheme: Scheme =
    vocab.schemes.find(s => s.iri === schemeIri) ??
    vocab.schemes[0] ??
    { iri: ALL_CONCEPTS, label: 'All concepts', topConcepts: [] };

  const members = new Set<string>();
  if (scheme.iri !== ALL_CONCEPTS && !vocab.closure) {
    // A narrower concept that names only other schemes stays out.
    const allowed = (c: Concept) => !c.schemes.length || c.schemes.includes(scheme.iri);
    const stack = [...scheme.topConcepts, ...[...concepts.values()].filter(c => c.schemes.includes(scheme.iri)).map(c => c.iri)];
    while (stack.length) {
      const id = stack.pop()!;
      if (members.has(id)) continue;
      members.add(id);
      for (const n of C(id).narrower) if (!members.has(n) && allowed(C(n))) stack.push(n);
    }
  }
  if (!members.size) for (const iri of concepts.keys()) members.add(iri);

  const sortIris = (ids: Iterable<string>) => [...ids].sort((a, b) => compare(C(a), C(b)));
  const declared = scheme.topConcepts.filter(t => members.has(t));
  const tops = new Set([...declared, ...[...members].filter(m => !C(m).broader.some(b => members.has(b)))]);

  const nodes = new Map<string, TreeNode>();
  const root: TreeNode = {
    id: scheme.iri, label: scheme.label, unlabelled: !!scheme.unlabelled, sub: '', parent: null, kids: [], depth: 0, branch: -1, scheme,
  };
  nodes.set(root.id, root);

  // A card shows a notation or a prefixed name, never a raw IRI: a full IRI does not fit on a
  // card, and a shortened one is not an identifier. The IRI is in the tooltip and details panel.
  const sub = (c: Concept) => c.group ? '' : c.notation ?? (c.unlabelled ? '' : compact(c.iri, vocab.prefixes) ?? '');
  const attach = (id: string, parent: TreeNode) => {
    const c = C(id);
    const node: TreeNode = {
      id, label: c.label, unlabelled: !!c.unlabelled, sub: sub(c), parent: parent.id, kids: [], depth: parent.depth + 1,
      branch: parent === root ? root.kids.length : parent.branch, concept: c,
    };
    parent.kids.push(id);
    nodes.set(id, node);
    return node;
  };
  const bfs = (start: string[]) => {
    let level = start.map(t => attach(t, root));
    while (level.length) {
      const next: TreeNode[] = [];
      for (const n of level)
        for (const k of sortIris(C(n.id).narrower.filter(k => members.has(k) && !nodes.has(k))))
          next.push(attach(k, n));
      level = next;
    }
  };
  bfs(sortIris(tops));
  // Members cut off by a cycle: promote the first unreached one to a top concept and continue.
  for (let rest = sortIris([...members].filter(m => !nodes.has(m))); rest.length; rest = rest.filter(m => !nodes.has(m)))
    bfs([rest[0]]);

  if (opts.collections !== false) groupArrays(nodes, vocab.collections ?? [], compare);

  // Group nodes stand for types, not terms of the document, so they are not counted.
  const count = [...members].filter(m => !C(m).group).length;
  root.sub = `${count} ${vocab.style === 'owl' ? 'terms' : vocab.instancesOf ? 'instances' : 'concepts'}`;

  const orderList: string[] = [];
  (function walk(id: string) { orderList.push(id); nodes.get(id)!.kids.forEach(walk); })(root.id);

  const poly: [string, string][] = [];
  const related: [string, string][] = [];
  const seen = new Set<string>();
  for (const id of orderList) {
    const n = nodes.get(id)!;
    if (!n.concept) continue;
    const primary = conceptParentOf(nodes, id);
    for (const b of n.concept.broader) if (members.has(b) && b !== primary) poly.push([b, id]);
    for (const r of n.concept.related) {
      if (!members.has(r)) continue;
      const key = [id, r].sort().join(' ');
      if (!seen.has(key)) { seen.add(key); related.push([id, r]); }
    }
  }
  return { root: root.id, nodes, order: orderList, poly, related, sorting: order };
}

/**
 * Turns each collection whose members share one parent into an array node under that parent.
 * The array takes the position of its first member among the siblings. A concept in several
 * such collections goes into the first by label. An ordered collection's members keep its order.
 */
function groupArrays(nodes: Map<string, TreeNode>, collections: Collection[], compare: (a: Concept, b: Concept) => number) {
  const taken = new Set<string>();
  const sorted = [...collections].sort((a, b) => collator.compare(a.label, b.label) || collator.compare(a.iri, b.iri));
  for (const col of sorted) {
    const members = col.members.filter(m => nodes.has(m) && !taken.has(m));
    if (!members.length || nodes.has(col.iri)) continue;
    const parentId = nodes.get(members[0])!.parent;
    if (!parentId || members.some(m => nodes.get(m)!.parent !== parentId)) continue;
    const parent = nodes.get(parentId)!;
    const kids = col.ordered ? members : [...members].sort((a, b) => compare(nodes.get(a)!.concept!, nodes.get(b)!.concept!));
    const at = Math.min(...kids.map(k => parent.kids.indexOf(k)));
    const node: TreeNode = {
      id: col.iri, label: col.label, unlabelled: !!col.unlabelled, sub: '', parent: parentId, kids, depth: parent.depth + 1, branch: parent.branch, collection: col,
    };
    nodes.set(col.iri, node);
    parent.kids = parent.kids.filter(k => !kids.includes(k));
    parent.kids.splice(Math.min(at, parent.kids.length), 0, col.iri);
    for (const k of kids) { const n = nodes.get(k)!; n.parent = col.iri; taken.add(k); }
  }
}

function conceptParentOf(nodes: Map<string, TreeNode>, id: string): string | null {
  let p = nodes.get(id)!.parent;
  while (p && nodes.get(p)!.collection) p = nodes.get(p)!.parent;
  return p;
}

/** The nearest ancestor that is a concept or the scheme: the parent, skipping array nodes. */
export const conceptParent = (tree: Tree, id: string): string | null => conceptParentOf(tree.nodes, id);

/** The ancestors of `id` from the scheme down, array nodes left out. */
export function ancestorsOf(tree: Tree, id: string): string[] {
  const out: string[] = [];
  for (let p = conceptParent(tree, id); p; p = conceptParent(tree, p)) out.unshift(p);
  return out;
}

/** The narrower concepts under `id`, through any array nodes, in sibling order. */
export function narrowerOf(tree: Tree, id: string): string[] {
  const out: string[] = [];
  for (const k of tree.nodes.get(id)!.kids) {
    if (tree.nodes.get(k)!.collection) out.push(...narrowerOf(tree, k)); else out.push(k);
  }
  return out;
}

/** The concepts of a tree, in tree order: every node that is neither the scheme, an array nor a type group. */
export const conceptsOf = (tree: Tree): string[] =>
  tree.order.filter(id => { const n = tree.nodes.get(id)!; return !!n.concept && !n.concept.group; });

/** Number of tree nodes below `id`, excluding `id` and array nodes. */
export function descendantCount(tree: Tree, id: string): number {
  let n = 0;
  for (const k of tree.nodes.get(id)!.kids) n += (tree.nodes.get(k)!.collection ? 0 : 1) + descendantCount(tree, k);
  return n;
}

/**
 * The tree below `id` as a tree of its own, for a focused canvas: `id` becomes the root, with
 * the same nodes, order, branch colours and links among the nodes kept. Nodes are shared, not
 * copied, except the new root, whose `parent` is null.
 */
export function subtree(tree: Tree, id: string): Tree {
  if (id === tree.root) return tree;
  const nodes = new Map<string, TreeNode>();
  const order: string[] = [];
  (function walk(n: string) { order.push(n); nodes.set(n, tree.nodes.get(n)!); tree.nodes.get(n)!.kids.forEach(walk); })(id);
  nodes.set(id, { ...tree.nodes.get(id)!, parent: null });
  return {
    root: id, nodes, order, sorting: tree.sorting,
    poly: tree.poly.filter(([a, b]) => nodes.has(a) && nodes.has(b)),
    related: tree.related.filter(([a, b]) => nodes.has(a) && nodes.has(b)),
  };
}

import { compact } from './parse.ts';
import type { Concept, Scheme, Tree, TreeNode, Vocab } from './types.ts';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Sort key for siblings: notation when present, otherwise label. */
export function compareConcepts(a: Concept, b: Concept): number {
  if (a.notation && b.notation) return collator.compare(a.notation, b.notation) || collator.compare(a.label, b.label);
  return collator.compare(a.label, b.label) || collator.compare(a.iri, b.iri);
}

export const ALL_CONCEPTS = 'urn:wrybill:all-concepts';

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
 * siblings in notation-or-label order: a concept goes under the first concept that reaches it at
 * the shallowest depth. Every other broader link becomes a `poly` link. Concepts reachable only
 * through a cycle become top concepts, so the result is always a tree.
 */
export function buildTree(vocab: Vocab, schemeIri?: string): Tree {
  const { concepts } = vocab;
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

  const sortIris = (ids: Iterable<string>) => [...ids].sort((a, b) => compareConcepts(C(a), C(b)));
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

  // Group nodes stand for types, not terms of the document, so they are not counted.
  const count = [...members].filter(m => !C(m).group).length;
  root.sub = `${count} ${vocab.style === 'owl' ? 'terms' : 'concepts'}`;

  const order: string[] = [];
  (function walk(id: string) { order.push(id); nodes.get(id)!.kids.forEach(walk); })(root.id);

  const poly: [string, string][] = [];
  const related: [string, string][] = [];
  const seen = new Set<string>();
  for (const id of order) {
    const n = nodes.get(id)!;
    if (!n.concept) continue;
    for (const b of n.concept.broader) if (members.has(b) && b !== n.parent) poly.push([b, id]);
    for (const r of n.concept.related) {
      if (!members.has(r)) continue;
      const key = [id, r].sort().join(' ');
      if (!seen.has(key)) { seen.add(key); related.push([id, r]); }
    }
  }
  return { root: root.id, nodes, order, poly, related };
}

/** Number of tree nodes below `id`, excluding `id`. */
export function descendantCount(tree: Tree, id: string): number {
  let n = 0;
  for (const k of tree.nodes.get(id)!.kids) n += 1 + descendantCount(tree, k);
  return n;
}

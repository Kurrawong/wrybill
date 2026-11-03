import type { Literal, Quad, Term } from './term.ts';

/** Helpers for reading parsed triples. Internal to the package; not exported from its index. */

export type Index = Map<string, Map<string, Term[]>>;

export function index(quads: Quad[]): Index {
  const idx: Index = new Map();
  for (const q of quads) {
    let ps = idx.get(q.subject.value);
    if (!ps) idx.set(q.subject.value, (ps = new Map()));
    let os = ps.get(q.predicate.value);
    if (!os) ps.set(q.predicate.value, (os = []));
    os.push(q.object);
  }
  return idx;
}

/** Picks one literal: the exact language, then a regional variant of it, then no language, then the first. */
export function pickLiteral(terms: Term[] | undefined, lang: string): Literal | undefined {
  const lits = (terms ?? []).filter((t): t is Literal => t.termType === 'Literal');
  if (!lits.length) return undefined;
  const sorted = [...lits].sort((a, b) => a.value.localeCompare(b.value));
  return (
    sorted.find(l => l.language === lang) ??
    sorted.find(l => l.language.split('-')[0] === lang) ??
    sorted.find(l => !l.language) ??
    sorted[0]
  );
}

/** The value of `pickLiteral`. */
export const pick = (terms: Term[] | undefined, lang: string): string | undefined => pickLiteral(terms, lang)?.value;

/** Literal values in `lang` (or its regional variants) or untagged, each once, sorted. */
export const pickAll = (terms: Term[] | undefined, lang: string): string[] =>
  [...new Set((terms ?? []).filter((t): t is Literal => t.termType === 'Literal' && (!t.language || t.language.split('-')[0] === lang)).map(t => t.value))].sort();

/** The members of an RDF list, in order; stops at a missing rdf:first or after 10,000 items. */
export function listItems(idx: Index, head: Term | undefined): Term[] {
  const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
  const out: Term[] = [];
  const seen = new Set<string>();
  for (let n = head; n && n.value !== RDF + 'nil' && out.length < 10_000 && !seen.has(n.value); n = idx.get(n.value)?.get(RDF + 'rest')?.[0]) {
    seen.add(n.value);
    const f = idx.get(n.value)?.get(RDF + 'first')?.[0];
    if (!f) break;
    out.push(f);
  }
  return out;
}

export const iris = (terms: Term[] | undefined) => (terms ?? []).filter(t => t.termType === 'NamedNode').map(t => t.value);

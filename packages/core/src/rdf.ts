import type { Quad, Term } from 'n3';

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
export function pick(terms: Term[] | undefined, lang: string): string | undefined {
  const lits = (terms ?? []).filter(t => t.termType === 'Literal') as Array<Term & { language: string }>;
  if (!lits.length) return undefined;
  const sorted = [...lits].sort((a, b) => a.value.localeCompare(b.value));
  return (
    sorted.find(l => l.language === lang) ??
    sorted.find(l => l.language.split('-')[0] === lang) ??
    sorted.find(l => !l.language) ??
    sorted[0]
  ).value;
}

export const iris = (terms: Term[] | undefined) => (terms ?? []).filter(t => t.termType === 'NamedNode').map(t => t.value);

import type { Literal, Quad, Term } from './term.ts';
import { compact } from './parse.ts';
import type { Vocab } from './types.ts';

export type RdfTerm = Term;

/** Literals in the preferred language when there are any, then untagged ones, otherwise all. */
export function pickLiterals(terms: RdfTerm[], lang: string): string[] {
  const lits = terms.filter((t): t is Literal => t.termType === 'Literal');
  const inLang = lits.filter(l => l.language === lang || l.language.split('-')[0] === lang);
  const untagged = lits.filter(l => !l.language);
  const chosen = inLang.length ? inLang : untagged.length ? untagged : lits;
  return [...new Set(chosen.map(l => l.value))];
}

const bySubject = new WeakMap<Vocab, Map<string, Quad[]>>();
const byObject = new WeakMap<Vocab, Map<string, Quad[]>>();

function index(vocab: Vocab, cache: WeakMap<Vocab, Map<string, Quad[]>>, key: (q: Quad) => string | undefined) {
  let idx = cache.get(vocab);
  if (!idx) {
    idx = new Map();
    for (const q of vocab.quads) {
      const k = key(q);
      if (k === undefined) continue;
      const list = idx.get(k);
      if (list) list.push(q); else idx.set(k, [q]);
    }
    cache.set(vocab, idx);
  }
  return idx;
}

/** Every triple whose subject is `iri`. Indexed once per vocabulary. */
export const triplesAbout = (vocab: Vocab, iri: string): Quad[] =>
  index(vocab, bySubject, q => q.subject.value).get(iri) ?? [];

/** Values of `property` on `subject`. */
export const valuesOf = (vocab: Vocab, subject: string, property: string): RdfTerm[] =>
  triplesAbout(vocab, subject).filter(q => q.predicate.value === property).map(q => q.object);

/** Every triple whose object is the IRI `iri`: what refers to it. */
export const triplesReferring = (vocab: Vocab, iri: string): Quad[] =>
  index(vocab, byObject, q => (q.object.termType === 'NamedNode' ? q.object.value : undefined)).get(iri) ?? [];

/** A value ready to show: a concept in the vocabulary, another IRI, or a literal. */
export type ShownValue =
  | { kind: 'concept'; id: string; text: string; unlabelled: boolean }
  | { kind: 'iri'; iri: string; text: string; labelled: boolean }
  | { kind: 'literal'; text: string; lang?: string; datatype?: string }
  | { kind: 'blank'; text: string; rows?: BlankRow[] };

/** One property of a blank node shown in place, with its values, which can be blank nodes in turn. */
export interface BlankRow { key: string; title?: string; values: ShownValue[] }

/**
 * How a value reads. A concept shows its label. Another IRI shows its label from `labels` (for
 * example from a label cache), else a prefixed name when one of the vocabulary's prefixes fits,
 * else the full IRI. Nothing is derived from part of an IRI.
 */
export function showValue(t: RdfTerm, vocab: Vocab, labels?: ReadonlyMap<string, string>): ShownValue {
  if (t.termType === 'NamedNode') {
    const c = vocab.concepts.get(t.value);
    if (c) return { kind: 'concept', id: c.iri, text: c.label, unlabelled: !!c.unlabelled };
    const label = labels?.get(t.value);
    return { kind: 'iri', iri: t.value, text: label ?? compact(t.value, vocab.prefixes) ?? t.value, labelled: !!label };
  }
  if (t.termType === 'Literal') {
    const l = t;
    const dt = l.datatype?.value;
    return {
      kind: 'literal', text: l.value, lang: l.language || undefined,
      datatype: !l.language && dt && dt !== 'http://www.w3.org/2001/XMLSchema#string' ? compact(dt, vocab.prefixes) ?? dt : undefined,
    };
  }
  return { kind: 'blank', text: '(blank node)' };
}

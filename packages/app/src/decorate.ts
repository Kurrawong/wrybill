import { compact, type Quad, type Tree, type ViewResult, type Vocab } from '@wrybill/core';

type Term = Quad['object'];

/** Literals in the preferred language when there are any, otherwise all of them. */
function pickLiterals(terms: Term[], lang: string): string[] {
  const lits = terms.filter(t => t.termType === 'Literal') as (Term & { language: string })[];
  const inLang = lits.filter(l => l.language === lang || l.language.split('-')[0] === lang);
  const chosen = inLang.length ? inLang : lits.filter(l => !l.language).length ? lits.filter(l => !l.language) : lits;
  return [...new Set(chosen.map(l => l.value))];
}

/**
 * How an IRI value reads on a card: the label of a concept in the vocabulary, else a prefixed
 * name. A raw IRI never goes on a card; it is in the details panel.
 */
function iriText(iri: string, vocab: Vocab): string | undefined {
  return vocab.concepts.get(iri)?.label ?? compact(iri, vocab.prefixes);
}

const indexes = new WeakMap<Vocab, Map<string, Quad[]>>();

/** Values of `property` on `subject`, using an index by subject built once per vocabulary. */
export function valuesOf(vocab: Vocab, subject: string, property: string): Term[] {
  let idx = indexes.get(vocab);
  if (!idx) {
    idx = new Map();
    for (const q of vocab.quads) idx.set(q.subject.value, [...(idx.get(q.subject.value) ?? []), q]);
    indexes.set(vocab, idx);
  }
  return (idx.get(subject) ?? []).filter(q => q.predicate.value === property).map(q => q.object);
}

/** Applies a view's results to a tree: card values, missing required properties, search text. */
export function decorate(tree: Tree, vocab: Vocab, view: ViewResult, lang: string): void {
  for (const n of tree.nodes.values()) {
    const c = n.concept;
    if (!c) continue;
    const card: string[] = [];
    for (const p of view.card) {
      const terms = valuesOf(vocab, c.iri, p);
      card.push(...pickLiterals(terms, lang));
      for (const t of terms) if (t.termType === 'NamedNode') { const s = iriText(t.value, vocab); if (s) card.push(s); }
    }
    n.note = card.length ? card.slice(0, 3).join(' · ') + (card.length > 3 ? ` +${card.length - 3}` : '') : undefined;
    const missing = view.missing.get(c.iri);
    n.missing = missing?.length ? missing.map(p => compact(p, vocab.prefixes) ?? p) : undefined;
    const search = view.search.flatMap(p => pickLiterals(valuesOf(vocab, c.iri, p), lang));
    c.searchText = search.length ? search : undefined;
  }
}

import { compact, pickLiterals, valuesOf, type Tree, type ViewResult, type Vocab } from '@wrybill/core';

/**
 * How an IRI value reads on a card: the label of a concept in the vocabulary, else a prefixed
 * name. A raw IRI never goes on a card; it is in the details panel.
 */
function iriText(iri: string, vocab: Vocab): string | undefined {
  return vocab.concepts.get(iri)?.label ?? compact(iri, vocab.prefixes);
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
    n.missing = missing?.length ? missing.map(path => path.map(p => compact(p, vocab.prefixes) ?? p).join('/')) : undefined;
    const search = view.search.flatMap(p => pickLiterals(valuesOf(vocab, c.iri, p), lang));
    c.searchText = search.length ? search : undefined;
  }
}

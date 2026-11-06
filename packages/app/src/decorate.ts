import { compact, pickLiterals, valuesOf, type Tree, type ViewResult, type Vocab } from '@wrybill/core';
import { fieldName } from './terms.ts';

/**
 * How an IRI value reads on a card: the label of a concept in the vocabulary, else a prefixed
 * name. A raw IRI never goes on a card; it is in the details panel.
 */
function iriText(iri: string, vocab: Vocab): string | undefined {
  return vocab.concepts.get(iri)?.label ?? compact(iri, vocab.prefixes);
}

/**
 * A byline: the values of `props` on a concept, in order. Literals in the label language (else
 * all of them), IRIs as concept labels or prefixed names; at most three, then "+N".
 */
export function bylineOf(vocab: Vocab, iri: string, props: string[], lang: string): string | undefined {
  const out: string[] = [];
  for (const p of props) {
    const terms = valuesOf(vocab, iri, p);
    out.push(...pickLiterals(terms, lang));
    for (const t of terms) if (t.termType === 'NamedNode') { const s = iriText(t.value, vocab); if (s) out.push(s); }
  }
  return out.length ? out.slice(0, 3).join(' · ') + (out.length > 3 ? ` +${out.length - 3}` : '') : undefined;
}

/** Applies a view's results to a tree: the canvas and Browse bylines, missing required properties, search text. */
export function decorate(tree: Tree, vocab: Vocab, view: ViewResult, lang: string): void {
  for (const n of tree.nodes.values()) {
    const c = n.concept;
    if (!c) continue;
    n.note = bylineOf(vocab, c.iri, view.card, lang);
    n.byline = bylineOf(vocab, c.iri, view.browse, lang);
    const missing = view.missing.get(c.iri);
    n.missing = missing?.length ? missing.map(path => path.map(p => fieldName(p) ?? compact(p, vocab.prefixes) ?? p).join('/')) : undefined;
    const search = view.search.flatMap(p => pickLiterals(valuesOf(vocab, c.iri, p), lang));
    c.searchText = search.length ? search : undefined;
  }
}

import MiniSearch from 'minisearch';
import { exprText, type OntologyDoc } from './ontology.ts';
import { compact } from './parse.ts';
import type { Tree, TreeNode } from './types.ts';

export interface Hit {
  id: string;
  score: number;
  /** Indexed words that matched in the label, lower case, for highlighting. */
  labelTerms: string[];
  /** Every matched indexed word, with the fields it matched in ("label", "alt", "hidden", "definition"). */
  match: Record<string, string[]>;
}

/**
 * The alternative labels of a concept that a hit's matched words fall in, for showing which
 * label matched ("also: basalt glass"). Hidden labels are never returned.
 */
export function matchedAltLabels(hit: Hit, altLabels: readonly string[]): string[] {
  const terms = Object.entries(hit.match).filter(([, f]) => f.includes('alt')).map(([t]) => t);
  if (!terms.length) return [];
  return altLabels.filter(a => highlightRanges(a, terms).length > 0);
}

export interface SearchOptions {
  /** Also search skos:definition. Defaults to false: labels and altLabels. */
  definitions?: boolean;
}

interface Doc { id: string; label: string; alt: string; hidden: string; definition: string }

/**
 * Whether `query` selects `notation` as a code: the same code, or a code below it.
 * "1.2" matches "1.2" and "1.2.3" but not "1.20"; "1.2." matches "1.2.3".
 */
export function notationMatches(notation: string, query: string): boolean {
  const n = notation.toLowerCase(), q = query.toLowerCase();
  if (!q || !n.startsWith(q)) return false;
  const sep = (ch: string) => /[^\p{L}\p{N}]/u.test(ch);
  return n.length === q.length || sep(q[q.length - 1]) || sep(n[q.length]);
}

/**
 * Full-text search over the concepts of one tree, using MiniSearch.
 *
 * Every query word must match (AND). Words match by prefix, and words of five or more
 * characters also match with one character wrong, missing or extra, so "bsalt" finds "Basalt".
 *
 * A one-word query is first checked as an identifier: a full IRI (with or without angle
 * brackets) or the prefixed name shown on a card selects that concept alone.
 * Notations are matched as whole codes (see `notationMatches`), because the index would split
 * "1.2.3" into the words "1", "2" and "3". IRIs are not indexed as text.
 */
export class ConceptSearch {
  #index: MiniSearch<Doc>;
  #tree: Tree;
  #bySub = new Map<string, TreeNode>();

  constructor(tree: Tree) {
    this.#tree = tree;
    for (const n of tree.nodes.values()) if (n.concept && n.sub && n.sub !== n.concept.notation) this.#bySub.set(n.sub, n);
    this.#index = new MiniSearch<Doc>({
      fields: ['label', 'alt', 'hidden', 'definition'],
      searchOptions: {
        boost: { label: 3, alt: 2, hidden: 2, definition: .5 },
        prefix: true,
        fuzzy: term => (term.length >= 5 ? 1 : false),
        combineWith: 'AND',
      },
    });
    const docs: Doc[] = [];
    for (const id of tree.order) {
      const c = tree.nodes.get(id)!.concept;
      if (!c) continue;
      docs.push({
        id,
        label: c.label,
        alt: [...c.altLabels, ...(c.searchText ?? [])].join(' '),
        hidden: (c.hiddenLabels ?? []).join(' '),
        definition: c.definition ?? '',
      });
    }
    this.#index.addAll(docs);
  }

  search(query: string, opts: SearchOptions = {}): Hit[] {
    const q = query.trim();
    if (!q) return [];
    if (!/\s/.test(q)) {
      // A full IRI, or the prefixed name shown on a card, selects that one concept.
      const exact = this.#tree.nodes.get(q.replace(/^<|>$/g, '')) ?? this.#bySub.get(q);
      if (exact?.concept) return [{ id: exact.id, score: 1000, labelTerms: [], match: {} }];
      const byNotation = this.#tree.order.filter(id => {
        const n = this.#tree.nodes.get(id)!.concept?.notation;
        return n !== undefined && notationMatches(n, q);
      });
      if (byNotation.length) return byNotation.map(id => ({ id, score: 100, labelTerms: [], match: {} }));
    }
    const fields = opts.definitions ? undefined : ['label', 'alt', 'hidden'];
    return this.#index.search(q, { fields }).map(r => ({
      id: String(r.id),
      score: r.score,
      labelTerms: Object.entries(r.match).filter(([, f]) => f.includes('label')).map(([t]) => t),
      match: r.match,
    }));
  }
}

/**
 * Ranges of `label` to highlight for matched index terms (whole words, lower case). A range
 * starts at a word boundary and covers the matched word.
 */
export function highlightRanges(label: string, terms: string[]): [number, number][] {
  const ranges: [number, number][] = [];
  const lower = label.toLowerCase();
  for (const t of terms) {
    if (!t) continue;
    let i = lower.indexOf(t);
    while (i >= 0) {
      if (i === 0 || /[^\p{L}\p{N}]/u.test(lower[i - 1])) ranges.push([i, i + t.length]);
      i = lower.indexOf(t, i + 1);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push([...r]);
  }
  return merged;
}

export interface EntrySearchOptions {
  /** Also search definitions. Defaults to false. */
  definitions?: boolean;
  /** Also search the terms an entry names: its superclasses, properties, ranges and so on. Defaults to false. */
  fields?: boolean;
}

interface EntryDoc { id: string; label: string; definition: string; fields: string }

/**
 * Full-text search over the entries of an ontology document, with the same matching as
 * `ConceptSearch`: every word must match, by prefix, and words of five or more characters
 * allow one wrong character. A one-word query that is an entry's full IRI or prefixed name
 * selects that entry alone.
 */
export class EntrySearch {
  #index: MiniSearch<EntryDoc>;
  #ids = new Map<string, string>();

  constructor(doc: OntologyDoc, prefixes: Record<string, string> = {}) {
    this.#index = new MiniSearch<EntryDoc>({
      fields: ['label', 'definition', 'fields'],
      searchOptions: {
        boost: { label: 3, definition: .5, fields: .5 },
        prefix: true,
        fuzzy: term => (term.length >= 5 ? 1 : false),
        combineWith: 'AND',
      },
    });
    const docs: EntryDoc[] = [];
    for (const s of doc.sections)
      for (const e of s.entries) {
        this.#ids.set(e.iri, e.iri);
        const short = compact(e.iri, prefixes);
        if (short) this.#ids.set(short, e.iri);
        docs.push({
          id: e.iri,
          label: e.label.unlabelled ? '' : e.label.text,
          definition: e.definition ?? '',
          fields: e.fields.flatMap(f => f.items.map(exprText)).join(' '),
        });
      }
    this.#index.addAll(docs);
  }

  search(query: string, opts: EntrySearchOptions = {}): Hit[] {
    const q = query.trim();
    if (!q) return [];
    const exact = !/\s/.test(q) && this.#ids.get(q.replace(/^<|>$/g, ''));
    if (exact) return [{ id: exact, score: 1000, labelTerms: [], match: {} }];
    const fields = ['label', ...(opts.definitions ? ['definition'] : []), ...(opts.fields ? ['fields'] : [])];
    return this.#index.search(q, { fields }).map(r => ({
      id: String(r.id),
      score: r.score,
      labelTerms: Object.entries(r.match).filter(([, f]) => f.includes('label')).map(([t]) => t),
      match: r.match,
    }));
  }
}

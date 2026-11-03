import { iriText, isPristine, numText, withDesign } from '../design.ts';

/**
 * SPARQL search as a designer chooses it. The source matches and scores; wrybill only writes the
 * query. Each matched value scores the sum of the match kinds it passes, times its property's
 * weight, divided by a length factor; a concept scores the sum, or the best, of its values.
 *
 * The length factor is the length normalisation of BM25 without the rest of it: with strength b
 * and typical length L, a value of length n is divided by (1 − b + b·n/L), so a short label that
 * matches scores more than a long definition that matches. There is no term frequency and no
 * inverse document frequency: a source has no index to read them from.
 *
 * The match kinds are terms of one sum in one BIND, one line each, rather than UNION branches.
 * Branches would each scan the labels again; terms of a sum read each value once.
 */

export type MatchKind = 'exact' | 'prefix' | 'word' | 'contains';

export interface SearchField {
  /** A property whose literal values are searched. */
  p: string;
  /** How much a match in this property counts. 0 leaves the property out. */
  weight: number;
}

export interface SearchMatch {
  kind: MatchKind;
  /** What passing this test adds to a value's score. 0 leaves the test out. */
  score: number;
}

export interface SearchDesign {
  fields: SearchField[];
  matches: SearchMatch[];
  /** Compare in lower case. */
  ignoreCase: boolean;
  /** A concept's score: the sum over its matched values, or the best one. */
  aggregate: 'sum' | 'max';
  /** BM25's b, from 0 (length does not count) to 1. */
  lengthWeight: number;
  /** BM25's average length, in characters. */
  typicalLength: number;
  /** Only resources typed skos:Concept. */
  conceptsOnly: boolean;
}

const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';

/** The properties offered by default, with their weights. A weight of 0 is offered but off. */
export const DEFAULT_SEARCH_DESIGN: SearchDesign = {
  fields: [
    { p: SKOS + 'prefLabel', weight: 3 },
    { p: SKOS + 'notation', weight: 3 },
    { p: SKOS + 'altLabel', weight: 2 },
    { p: SKOS + 'hiddenLabel', weight: 2 },
    { p: RDFS + 'label', weight: 2 },
    { p: SKOS + 'definition', weight: 0 },
  ],
  matches: [
    { kind: 'exact', score: 1 },
    { kind: 'prefix', score: .6 },
    { kind: 'word', score: .4 },
    { kind: 'contains', score: .2 },
  ],
  ignoreCase: true,
  aggregate: 'sum',
  lengthWeight: .3,
  typicalLength: 20,
  conceptsOnly: true,
};

/** The test each match kind makes of the value ?v against the text ?t. */
const TEST: Record<MatchKind, string> = {
  exact: '?v = ?t',
  prefix: 'STRSTARTS(?v, ?t)',
  // A word that starts with the text: the text after a space, or at the start.
  word: 'CONTAINS(CONCAT(" ", ?v), CONCAT(" ", ?t))',
  contains: 'CONTAINS(?v, ?t)',
};

const on = (d: SearchDesign) => ({ fields: d.fields.filter(f => f.weight > 0), matches: d.matches.filter(m => m.score > 0) });

/** The pattern every search query shares: matched values ?m of concept ?c, with their score ?part. */
function where(d: SearchDesign, schemeFilter: boolean): string {
  const { fields, matches } = on(d);
  if (!fields.length || !matches.length) throw new Error('A search needs a property and a match kind');
  const norm = (s: string) => (d.ignoreCase ? `LCASE(STR(${s}))` : `STR(${s})`);
  const sum = matches.map(m => `IF(${TEST[m.kind]}, ${numText(m.score)}, 0)`).join(' +\n          ');
  const b = Math.max(0, Math.min(1, d.lengthWeight)), L = Math.max(1, d.typicalLength);
  const part = b ? `?w * ?hit / (${numText(1 - b)} + ${numText(b)} * STRLEN(?v) / ${numText(L)})` : '?w * ?hit';
  return [
    `  VALUES (?p ?w) {\n${fields.map(f => `    (${iriText(f.p)} ${numText(f.weight)})`).join('\n')}\n  }`,
    d.conceptsOnly ? '  ?c a skos:Concept ; ?p ?m .' : '  ?c ?p ?m .',
    '  FILTER(isLiteral(?m))',
    ...(schemeFilter ? ['  FILTER(!BOUND(?in) || EXISTS { ?c skos:inScheme ?in })'] : []),
    `  BIND(${norm('?m')} AS ?v)`,
    `  BIND(${norm('?q')} AS ?t)`,
    `  BIND((${sum}) AS ?hit)`,
    '  FILTER(?hit > 0)',
    `  BIND(${part} AS ?part)`,
    // A hidden label is matched and never shown.
    '  BIND(IF(?p = skos:hiddenLabel, "", STR(?m)) AS ?shown)',
  ].join('\n');
}

const PREFIX = 'PREFIX skos: <http://www.w3.org/2004/02/skos/core#>\n';
const agg = (d: SearchDesign) => (d.aggregate === 'max' ? 'MAX' : 'SUM');

/**
 * One page of hits: ?c, its ?score, a matched value ?matched (never a hidden label) and one of
 * its schemes. Labels come from the label cache, not from this query.
 * Parameters: ?q; ?in (a scheme, or UNDEF for all); LIMIT 0001; OFFSET 0002.
 */
const hitsText = (d: SearchDesign) => `${PREFIX}SELECT ?c (${agg(d)}(?part) AS ?score) (MAX(?shown) AS ?matched) (SAMPLE(?sc) AS ?scheme) WHERE {
  VALUES ?q { UNDEF }
  VALUES ?in { UNDEF }
${where(d, true)}
  OPTIONAL { ?c skos:inScheme ?sc }
} GROUP BY ?c ORDER BY DESC(?score) ?c LIMIT 0001 OFFSET 0002`;

/** How many concepts match in all. Parameters: ?q; ?in. */
const countText = (d: SearchDesign) => `${PREFIX}SELECT (COUNT(DISTINCT ?c) AS ?n) WHERE {
  VALUES ?q { UNDEF }
  VALUES ?in { UNDEF }
${where(d, true)}
}`;

/** For the matching concepts, how many are in each scheme. Parameter: ?q. */
const schemesText = (d: SearchDesign) => `${PREFIX}SELECT ?scheme (COUNT(DISTINCT ?c) AS ?n) WHERE {
  VALUES ?q { UNDEF }
${where(d, false)}
  ?c skos:inScheme ?scheme .
} GROUP BY ?scheme`;

/** The three search queries for a design, each with the settings line. */
export function searchQueries(d: SearchDesign): { hits: string; count: string; schemes: string } {
  return { hits: withDesign('search', d, hitsText(d)), count: withDesign('search', d, countText(d)), schemes: withDesign('search', d, schemesText(d)) };
}

export const isPristineSearch = (query: string) => isPristine<SearchDesign>(query, 'search', s => searchQueries(s).hits);

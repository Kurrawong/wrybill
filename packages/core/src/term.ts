/**
 * RDF terms and triples, shaped like the RDF/JS data model so that quads from n3 or Oxigraph
 * satisfy these types. Core builds them from SPARQL result rows and needs no RDF library to do so.
 */

export interface NamedNode { termType: 'NamedNode'; value: string }
export interface BlankNode { termType: 'BlankNode'; value: string }
export interface Literal { termType: 'Literal'; value: string; language: string; datatype: NamedNode }
export type Term = NamedNode | BlankNode | Literal;
export interface Quad { subject: NamedNode | BlankNode; predicate: NamedNode; object: Term }

/** One value of a SPARQL Results JSON row. */
export interface Binding { type: 'uri' | 'literal' | 'bnode'; value: string; 'xml:lang'?: string; datatype?: string }
export type Row = Record<string, Binding | undefined>;

const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';
const RDF_LANG_STRING = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#langString';

export const namedNode = (value: string): NamedNode => ({ termType: 'NamedNode', value });
export const blankNode = (value: string): BlankNode => ({ termType: 'BlankNode', value });
export const literal = (value: string, langOrDatatype?: string | NamedNode): Literal => {
  if (typeof langOrDatatype === 'string' && langOrDatatype) return { termType: 'Literal', value, language: langOrDatatype, datatype: namedNode(RDF_LANG_STRING) };
  return { termType: 'Literal', value, language: '', datatype: typeof langOrDatatype === 'object' ? langOrDatatype : namedNode(XSD_STRING) };
};
export const quad = (subject: NamedNode | BlankNode, predicate: NamedNode, object: Term): Quad => ({ subject, predicate, object });

let responses = 0;

/**
 * A converter from bindings to terms for one SPARQL response. Blank node labels are scoped to one
 * response, so each converter prefixes them with its own scope and two responses cannot share a
 * blank node.
 */
export function termReader(): (b: Binding) => Term {
  const scope = `r${responses++}_`;
  return b => b.type === 'uri' ? namedNode(b.value)
    : b.type === 'bnode' ? blankNode(scope + b.value)
    : literal(b.value, b['xml:lang'] || (b.datatype ? namedNode(b.datatype) : undefined));
}

/**
 * Triples from the rows of a query that selects `?s ?p ?o`. Rows without all three, or with a
 * subject that is a literal or a predicate that is not an IRI, are skipped.
 */
export function quadsFromRows(rows: Row[], term = termReader()): Quad[] {
  const out: Quad[] = [];
  for (const r of rows) {
    if (!r.s || !r.p || !r.o || (r.s.type !== 'uri' && r.s.type !== 'bnode') || r.p.type !== 'uri') continue;
    out.push(quad(term(r.s) as NamedNode | BlankNode, namedNode(r.p.value), term(r.o)));
  }
  return out;
}

const termKey = (t: Term) => t.termType === 'Literal' ? `"${t.value}"@${t.language}^${t.datatype.value}` : `${t.termType[0]}${t.value}`;

/** A string that is equal for two quads exactly when they are the same triple. */
export const quadKey = (q: Quad) => `${termKey(q.subject)} ${q.predicate.value} ${termKey(q.object)}`;

/** The triples once each, in first-seen order. */
export function dedupe(quads: Quad[]): Quad[] {
  const seen = new Set<string>();
  return quads.filter(q => {
    const k = quadKey(q);
    return !seen.has(k) && !!seen.add(k);
  });
}

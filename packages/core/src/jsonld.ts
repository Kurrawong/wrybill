import type { Quad, Term } from './term.ts';
import { triplesUnder } from './turtle.ts';
import type { Vocab } from './types.ts';

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';
const RDF_LANG_STRING = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#langString';

/** One node of expanded JSON-LD: `@id`, `@type`, and each predicate holding an array of values. */
export type JsonLdNode = Record<string, unknown>;

/**
 * Triples as expanded JSON-LD: an array with one object per subject, in the order of their first
 * triple. `rdf:type` values go under `@type`; every other predicate is a key whose value is an
 * array of `{ "@id" }` or `{ "@value" }` objects. Blank nodes are renamed `_:b0`, `_:b1`, … in
 * order of appearance, as `toTurtle` does.
 */
export function toJsonLd(quads: Quad[]): JsonLdNode[] {
  const blanks = new Map<string, string>();
  const id = (t: Term) => t.termType === 'BlankNode' ? `_:${blanks.get(t.value) ?? (blanks.set(t.value, `b${blanks.size}`), blanks.get(t.value))}` : t.value;
  const value = (t: Term): Record<string, string> => {
    if (t.termType !== 'Literal') return { '@id': id(t) };
    if (t.language) return { '@value': t.value, '@language': t.language };
    const dt = t.datatype?.value;
    return dt && dt !== XSD_STRING && dt !== RDF_LANG_STRING ? { '@value': t.value, '@type': dt } : { '@value': t.value };
  };
  const nodes = new Map<string, JsonLdNode>();
  for (const q of quads) {
    const s = id(q.subject);
    let node = nodes.get(s);
    if (!node) nodes.set(s, (node = { '@id': s }));
    if (q.predicate.value === RDF_TYPE && q.object.termType !== 'Literal') {
      ((node['@type'] ??= []) as string[]).push(id(q.object));
      continue;
    }
    ((node[q.predicate.value] ??= []) as unknown[]).push(value(q.object));
  }
  return [...nodes.values()];
}

/** The source triples about `iri`, and about the blank nodes under it, as expanded JSON-LD text. */
export function jsonldFor(vocab: Vocab, iri: string): string {
  return JSON.stringify(toJsonLd(triplesUnder(vocab.quads, iri)), null, 2);
}

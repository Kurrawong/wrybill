import { Writer, type Quad } from 'n3';
import type { Vocab } from './types.ts';

/**
 * Triples as standalone Turtle. Only the prefixes the triples use are declared, so the snippet
 * parses on its own without listing every prefix in the source.
 */
export function toTurtle(quads: Quad[], prefixes: Record<string, string>): string {
  const iris = new Set<string>();
  for (const q of quads)
    for (const t of [q.subject, q.predicate, q.object]) {
      if (t.termType === 'NamedNode') iris.add(t.value);
      if (t.termType === 'Literal') iris.add(t.datatype.value);
    }
  const used = Object.fromEntries(Object.entries(prefixes).filter(([, ns]) => [...iris].some(i => i.startsWith(ns))));
  let out = '';
  const w = new Writer({ prefixes: used });
  w.addQuads(quads);
  w.end((_e, result) => { out = result; });
  return out.trim();
}

/** The source triples about `iri`, as standalone Turtle. */
export const turtleFor = (vocab: Vocab, iri: string): string =>
  toTurtle(vocab.quads.filter(q => q.subject.value === iri), vocab.prefixes);

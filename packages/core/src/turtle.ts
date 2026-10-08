import { Writer } from 'n3';
import type { Vocab } from './types.ts';

/**
 * The source triples about `iri` as standalone Turtle. Only the source's prefixes that the
 * snippet uses are declared, so it parses on its own without listing every prefix in the file.
 */
export function turtleFor(vocab: Vocab, iri: string): string {
  const quads = vocab.quads.filter(q => q.subject.value === iri);
  const iris = new Set<string>();
  for (const q of quads)
    for (const t of [q.subject, q.predicate, q.object]) {
      if (t.termType === 'NamedNode') iris.add(t.value);
      if (t.termType === 'Literal') iris.add(t.datatype.value);
    }
  const used = Object.fromEntries(Object.entries(vocab.prefixes).filter(([, ns]) => [...iris].some(i => i.startsWith(ns))));
  let out = '';
  const w = new Writer({ prefixes: used });
  w.addQuads(quads);
  w.end((_e, result) => { out = result; });
  return out.trim();
}

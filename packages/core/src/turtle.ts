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

/** The source triples about `iri`, and about the blank nodes under it, as standalone Turtle. */
export function turtleFor(vocab: Vocab, iri: string): string {
  const out: Quad[] = [];
  const seen = new Set<string>();
  const add = (subject: string, blank: boolean) => {
    if (seen.has(subject)) return;
    seen.add(subject);
    for (const q of vocab.quads) {
      if (q.subject.value !== subject || (q.subject.termType === 'BlankNode') !== blank) continue;
      out.push(q);
      if (q.object.termType === 'BlankNode') add(q.object.value, true);
    }
  };
  add(iri, false);
  return toTurtle(out, vocab.prefixes);
}

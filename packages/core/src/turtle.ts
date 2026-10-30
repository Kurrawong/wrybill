import type { Literal, Quad, Term } from './term.ts';
import type { Vocab } from './types.ts';

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';
const RDF_LANG_STRING = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#langString';

/** Characters a Turtle IRIREF cannot hold unescaped. */
const IRI_UNSAFE = /[\u0000- <>"{}|^`\\]/g;
/** A local name that needs no escaping: it cannot start with "-" or ".", nor end with ".". */
const LOCAL = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_-])?$/u;
const PREFIX = /^(?:[\p{L}](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_-])?)?$/u;

const iriRef = (iri: string) => `<${iri.replace(IRI_UNSAFE, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}>`;

const quoted = (s: string) => `"${s.replace(/[\\"\n\r\t]/g, c => ({ '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c]!)}"`;

/**
 * Triples as standalone Turtle. Subjects appear in the order of their first triple, each with its
 * predicates and objects grouped. Only the prefixes the output uses are declared, so a snippet
 * parses on its own. Blank nodes are renamed `_:b0`, `_:b1`, … in order of appearance.
 */
export function toTurtle(quads: Quad[], prefixes: Record<string, string>): string {
  const usable = Object.entries(prefixes).filter(([p, ns]) => ns && PREFIX.test(p)).sort((a, b) => b[1].length - a[1].length);
  const used = new Map<string, string>();
  const blanks = new Map<string, string>();

  const iri = (value: string): string => {
    for (const [p, ns] of usable) {
      if (!value.startsWith(ns) || value.length === ns.length) continue;
      const local = value.slice(ns.length);
      if (!LOCAL.test(local)) continue;
      used.set(p, ns);
      return `${p}:${local}`;
    }
    return iriRef(value);
  };
  const lit = (l: Literal) => {
    if (l.language) return `${quoted(l.value)}@${l.language}`;
    const dt = l.datatype?.value;
    return !dt || dt === XSD_STRING || dt === RDF_LANG_STRING ? quoted(l.value) : `${quoted(l.value)}^^${iri(dt)}`;
  };
  const term = (t: Term): string => t.termType === 'NamedNode' ? iri(t.value)
    : t.termType === 'BlankNode' ? `_:${blanks.get(t.value) ?? (blanks.set(t.value, `b${blanks.size}`), blanks.get(t.value))}`
    : lit(t);

  const subjects = new Map<string, { s: Term; preds: Map<string, Term[]> }>();
  for (const q of quads) {
    const k = `${q.subject.termType}${q.subject.value}`;
    let entry = subjects.get(k);
    if (!entry) subjects.set(k, (entry = { s: q.subject, preds: new Map() }));
    const list = entry.preds.get(q.predicate.value);
    if (list) list.push(q.object); else entry.preds.set(q.predicate.value, [q.object]);
  }
  const blocks = [...subjects.values()].map(({ s, preds }) => {
    const lines = [...preds].map(([p, os]) => `${p === RDF_TYPE ? 'a' : iri(p)} ${os.map(term).join(', ')}`);
    return `${term(s)} ${lines.join(' ;\n    ')} .`;
  });
  const head = [...used].sort(([a], [b]) => a.localeCompare(b)).map(([p, ns]) => `@prefix ${p}: ${iriRef(ns)} .`);
  return [head.join('\n'), blocks.join('\n\n')].filter(Boolean).join('\n\n');
}

/** The source triples about `iri`, and about the blank nodes under it, as standalone Turtle. */
export function turtleFor(vocab: Vocab, iri: string): string {
  return toTurtle(triplesUnder(vocab.quads, iri), vocab.prefixes);
}

/** The triples about `iri`, and about the blank nodes reachable from it through other blank nodes. */
export function triplesUnder(quads: Quad[], iri: string): Quad[] {
  const out: Quad[] = [];
  const seen = new Set<string>();
  const add = (subject: string, blank: boolean) => {
    if (seen.has(subject)) return;
    seen.add(subject);
    for (const q of quads) {
      if (q.subject.value !== subject || (q.subject.termType === 'BlankNode') !== blank) continue;
      out.push(q);
      if (q.object.termType === 'BlankNode') add(q.object.value, true);
    }
  };
  add(iri, false);
  return out;
}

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

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const XSD = 'http://www.w3.org/2001/XMLSchema#';

/**
 * Triples as Turtle written for people, as configuration files are: prefixed names, a blank node
 * used once written in place as `[ … ]`, an RDF list as `( … )`, and booleans, integers and
 * decimals without their datatype. Subjects that nothing refers to come first, then the rest in
 * the order of their first triple; each subject's `a` comes first, then its predicates by name. Only the prefixes the output uses are declared.
 */
export function toReadableTurtle(quads: Quad[], prefixes: Record<string, string>): string {
  const usable = Object.entries(prefixes).filter(([p, ns]) => ns && PREFIX.test(p)).sort((a, b) => b[1].length - a[1].length);
  const used = new Map<string, string>();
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
    if (dt === XSD + 'boolean' && (l.value === 'true' || l.value === 'false')) return l.value;
    if (dt === XSD + 'integer' && /^[+-]?\d+$/.test(l.value)) return l.value;
    if (dt === XSD + 'decimal' && /^[+-]?\d*\.\d+$/.test(l.value)) return l.value;
    return !dt || dt === XSD_STRING || dt === RDF_LANG_STRING ? quoted(l.value) : `${quoted(l.value)}^^${iri(dt)}`;
  };

  const key = (t: Term) => `${t.termType}:${t.value}`;
  const bySubject = new Map<string, { s: Term; preds: Map<string, Term[]> }>();
  const refs = new Map<string, number>();
  for (const q of quads) {
    const k = key(q.subject);
    let e = bySubject.get(k);
    if (!e) bySubject.set(k, (e = { s: q.subject, preds: new Map() }));
    const list = e.preds.get(q.predicate.value);
    if (list) list.push(q.object); else e.preds.set(q.predicate.value, [q.object]);
    refs.set(key(q.object), (refs.get(key(q.object)) ?? 0) + 1);
  }
  const inlinable = (t: Term) => t.termType === 'BlankNode' && refs.get(key(t)) === 1;
  // The items of an RDF list starting at `t`, when every cell is a blank node used once with only rdf:first and rdf:rest.
  const listItems = (t: Term): Term[] | undefined => {
    const items: Term[] = [];
    const seen = new Set<string>();
    let cell: Term = t;
    while (!(cell.termType === 'NamedNode' && cell.value === RDF + 'nil')) {
      if (!inlinable(cell) || seen.has(key(cell))) return undefined;
      seen.add(key(cell));
      const e = bySubject.get(key(cell));
      const first = e?.preds.get(RDF + 'first'), rest = e?.preds.get(RDF + 'rest');
      if (!e || e.preds.size !== 2 || first?.length !== 1 || rest?.length !== 1) return undefined;
      items.push(first[0]);
      cell = rest[0];
    }
    return items;
  };
  const written = new Set<string>();
  const object = (t: Term, indent: string, path: Set<string>): string => {
    if (t.termType === 'Literal') return lit(t);
    if (t.termType === 'NamedNode') return iri(t.value);
    if (inlinable(t) && !path.has(key(t))) {
      const items = listItems(t);
      if (items) { markList(t); return `( ${items.map(i => object(i, indent, path)).join(' ')} )`; }
      const e = bySubject.get(key(t));
      if (!e) { written.add(key(t)); return '[]'; }
      written.add(key(t));
      const inner = `${indent}    `;
      return `[\n${inner}${body(e.preds, inner, new Set([...path, key(t)]))}\n${indent}]`;
    }
    return `_:${blankName(t)}`;
  };
  const markList = (t: Term) => {
    let cell: Term = t;
    while (cell.termType === 'BlankNode') { written.add(key(cell)); cell = bySubject.get(key(cell))!.preds.get(RDF + 'rest')![0]; }
  };
  const blanks = new Map<string, string>();
  const blankName = (t: Term) => blanks.get(t.value) ?? (blanks.set(t.value, `b${blanks.size}`), blanks.get(t.value)!);
  // rdf:type first, then by name, so two exports of the same data read the same.
  const order = (preds: Map<string, Term[]>) => [...preds].sort(([a], [b]) => (a === RDF_TYPE ? -1 : b === RDF_TYPE ? 1 : iri(a).localeCompare(iri(b))));
  const body = (preds: Map<string, Term[]>, indent: string, path: Set<string>) =>
    order(preds).map(([p, os]) => `${p === RDF_TYPE ? 'a' : iri(p)} ${os.map(o => object(o, indent, path)).join(', ')}`).join(` ;\n${indent}`);

  const entries = [...bySubject.values()];
  const roots = entries.filter(e => !refs.has(key(e.s)));
  const rest = entries.filter(e => refs.has(key(e.s)) && !inlinable(e.s));
  const blocks: string[] = [];
  for (const e of [...roots, ...rest]) {
    if (written.has(key(e.s))) continue;
    const subject = e.s.termType === 'NamedNode' ? iri(e.s.value) : `_:${blankName(e.s)}`;
    blocks.push(`${subject}\n    ${body(e.preds, '    ', new Set([key(e.s)]))} .`);
  }
  // A blank node used once but never reached from a written subject, as in a cycle of blank nodes.
  for (const e of entries) {
    if (!written.has(key(e.s)) && inlinable(e.s) && !blocks.some(b => b.startsWith(`_:${blanks.get(e.s.value)}`))) {
      const reached = [...bySubject.values()].some(x => [...x.preds.values()].some(os => os.some(o => key(o) === key(e.s))) && (x.s.termType === 'NamedNode' || written.has(key(x.s)) || !inlinable(x.s)));
      if (!reached) blocks.push(`_:${blankName(e.s)}\n    ${body(e.preds, '    ', new Set([key(e.s)]))} .`);
    }
  }
  const head = [...used].sort(([a], [b]) => a.localeCompare(b)).map(([p, ns]) => `@prefix ${p}: ${iriRef(ns)} .`);
  return [head.join('\n'), blocks.join('\n\n')].filter(Boolean).join('\n\n') + '\n';
}

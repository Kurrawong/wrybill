import { blankNode, namedNode, type BlankNode, type NamedNode, type Quad, type Term } from '../term.ts';
import { toReadableTurtle } from '../turtle.ts';

/**
 * How a Fuseki configuration file passes through the index builder unchanged.
 *
 * - Every triple is kept. The builder edits only what the index-config library's updates edit;
 *   `notEditable` lists the rest of what is said about the index, its shapes, occurrences and
 *   fields, so the page can mark it.
 * - A sqlib argument cannot be a blank node, so the blank nodes the builder names in arguments
 *   (indexes, shapes and fields) get IRIs under SKOLEM on import (`skolemize`). Other blank nodes
 *   stay blank, because the library's updates find occurrences and path nodes with isBlank.
 *   `deskolemize` turns the IRIs back into blank nodes, and `configTurtle` writes a blank node
 *   used once in place, as `[ … ]`, and a list as `( … )`.
 * - Relative IRIs, such as `<#index>`, are read against CONFIG_BASE and written relative again.
 */

export const SKOLEM = 'urn:wrybill:bnode:';
export const CONFIG_BASE = 'urn:wrybill:config';

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const TEXT = 'http://jena.apache.org/text#';
const IDX = 'urn:jena:lucene:index#';
const SH = 'http://www.w3.org/ns/shacl#';

const key = (t: Term) => `${t.termType}:${t.value}`;

/** The resources a configuration's triples describe, by role: indexes, shapes, occurrences, fields and analyzers. */
export interface Roles {
  indexes: Set<string>;
  shapes: Set<string>;
  occurrences: Set<string>;
  fields: Set<string>;
  analyzers: Set<string>;
  /** idx:nested blocks of the shapes. */
  nested: Set<string>;
  /** Facet hierarchies: named dimensions with idx:levels, and the cells of their level lists. */
  hierarchies: Set<string>;
  /** Path nodes: list cells, inverse steps and alternative paths under an occurrence's sh:path or a block's idx:joinPath. */
  paths: Set<string>;
  /** Cells of the text:shapes lists. */
  cells: Set<string>;
}

/** Finds each resource's role by term key (`NamedNode:…` or `BlankNode:…`). */
export function roles(quads: Quad[]): Roles {
  const out = new Map<string, Map<string, Term[]>>();
  for (const q of quads) {
    let m = out.get(key(q.subject));
    if (!m) out.set(key(q.subject), (m = new Map()));
    const l = m.get(q.predicate.value);
    if (l) l.push(q.object); else m.set(q.predicate.value, [q.object]);
  }
  const objs = (k: string, p: string) => out.get(k)?.get(p) ?? [];
  const r: Roles = { indexes: new Set(), shapes: new Set(), occurrences: new Set(), fields: new Set(), analyzers: new Set(), nested: new Set(), hierarchies: new Set(), paths: new Set(), cells: new Set() };
  for (const q of quads) if (q.predicate.value === RDF + 'type' && q.object.value === TEXT + 'TextIndexShacl') r.indexes.add(key(q.subject));
  for (const i of r.indexes) {
    for (let cell = objs(i, TEXT + 'shapes')[0]; cell && cell.value !== RDF + 'nil' && !r.cells.has(key(cell)); cell = objs(key(cell), RDF + 'rest')[0]) {
      r.cells.add(key(cell));
      const s = objs(key(cell), RDF + 'first')[0];
      if (s) r.shapes.add(key(s));
    }
  }
  const walk = (t: Term) => {
    if (t.termType !== 'BlankNode' || r.paths.has(key(t))) return;
    r.paths.add(key(t));
    for (const p of [RDF + 'first', RDF + 'rest', SH + 'inversePath', SH + 'alternativePath']) for (const x of objs(key(t), p)) walk(x);
  };
  const list = (t: Term | undefined) => {
    for (let cell = t; cell && cell.value !== RDF + 'nil' && !r.hierarchies.has(key(cell)); cell = objs(key(cell), RDF + 'rest')[0]) r.hierarchies.add(key(cell));
  };
  const hierarchy = (h: Term) => {
    if (h.termType === 'BlankNode') list(h);
    else { r.hierarchies.add(key(h)); list(objs(key(h), IDX + 'levels')[0]); }
  };
  for (const s of r.shapes) {
    for (const o of objs(s, SH + 'property')) r.occurrences.add(key(o));
    for (const h of objs(s, IDX + 'facetHierarchy')) hierarchy(h);
    for (const n of objs(s, IDX + 'nested')) {
      r.nested.add(key(n));
      for (const o of objs(key(n), IDX + 'property')) r.occurrences.add(key(o));
      for (const p of objs(key(n), IDX + 'joinPath')) walk(p);
      for (const h of objs(key(n), IDX + 'facetHierarchy')) hierarchy(h);
    }
  }
  for (const o of r.occurrences) {
    for (const f of objs(o, IDX + 'field')) r.fields.add(key(f));
    for (const p of objs(o, SH + 'path')) walk(p);
  }
  for (const q of quads) if (q.predicate.value === IDX + 'fieldName') r.fields.add(key(q.subject));
  for (const f of r.fields) for (const p of ['analyzer', 'queryAnalyzer', 'normalizer']) for (const a of objs(f, IDX + p)) if (a.termType === 'BlankNode') r.analyzers.add(key(a));
  return r;
}

/**
 * The configuration with an IRI under SKOLEM for each blank node that is an index, a shape or a
 * field. Numbering starts after the highest SKOLEM IRI already present.
 */
export function skolemize(quads: Quad[]): Quad[] {
  const r = roles(quads);
  const named = new Set([...r.indexes, ...r.shapes, ...r.fields, ...r.nested].filter(k => k.startsWith('BlankNode:')));
  let n = 0;
  for (const q of quads) for (const t of [q.subject, q.object]) if (t.termType === 'NamedNode' && t.value.startsWith(SKOLEM)) n = Math.max(n, Number(t.value.slice(SKOLEM.length)) || 0);
  const iris = new Map<string, NamedNode>();
  const map = <T extends Term>(t: T): T | NamedNode => {
    if (t.termType !== 'BlankNode' || !named.has(key(t))) return t;
    let iri = iris.get(t.value);
    if (!iri) iris.set(t.value, (iri = namedNode(`${SKOLEM}${++n}`)));
    return iri;
  };
  return quads.map(q => ({ subject: map(q.subject), predicate: q.predicate, object: map(q.object) }));
}

/** The configuration with each SKOLEM IRI turned back into a blank node. */
export function deskolemize(quads: Quad[]): Quad[] {
  const map = <T extends Term>(t: T): T | BlankNode => (t.termType === 'NamedNode' && t.value.startsWith(SKOLEM) ? blankNode(`sk${t.value.slice(SKOLEM.length)}`) : t);
  return quads.map(q => ({ subject: map(q.subject), predicate: q.predicate, object: map(q.object) }));
}

/**
 * A configuration as Turtle, for `fuseki-server --config`: SKOLEM IRIs as blank nodes written in
 * place, and IRIs under CONFIG_BASE relative again.
 */
export function configTurtle(quads: Quad[], prefixes: Record<string, string>): string {
  const text = toReadableTurtle(deskolemize(quads), prefixes);
  return text.split(`<${CONFIG_BASE}#`).join('<#').split(`<${CONFIG_BASE}>`).join('<>');
}

/** What the builder reads, by role; anything else said about a resource of that role is not editable in the builder. */
const KNOWN: Record<keyof Omit<Roles, 'paths' | 'cells'>, string[]> = {
  indexes: [RDF + 'type', TEXT + 'directory', TEXT + 'indexId', TEXT + 'storeValues', TEXT + 'shapes'],
  shapes: [RDF + 'type', SH + 'targetClass', SH + 'property', IDX + 'facetHierarchy', IDX + 'nested'],
  occurrences: [IDX + 'field', SH + 'path', IDX + 'self', SH + 'class', SH + 'datatype', SH + 'nodeKind'],
  // idx:storeLiteralMetadata is no longer read by the fork; it stays known so an older configuration is still editable, and put-field drops it.
  fields: [IDX + 'fieldName', IDX + 'fieldType', ...['stored', 'indexed', 'facetable', 'sortable', 'multiValued', 'defaultSearch', 'storeLiteralMetadata', 'analyzer', 'queryAnalyzer', 'normalizer'].map(p => IDX + p)],
  analyzers: [RDF + 'type'],
  nested: [IDX + 'joinPath', IDX + 'property', IDX + 'facetHierarchy'],
  hierarchies: [IDX + 'levels', RDF + 'first', RDF + 'rest'],
};

export interface NotEditable {
  /** The index, shape or field the triple belongs to, as an IRI: an occurrence's triples belong to its shape, an analyzer's to its field. */
  owner: string;
  predicate: string;
}

/**
 * The triples about the index, its shapes, occurrences and fields, and their analyzers, that the
 * builder does not edit, by the resource they belong to. A path with a step other than a predicate
 * or an inverse predicate (sh:alternativePath, sh:zeroOrMorePath …) is listed as its occurrence's sh:path.
 */
export function notEditable(quads: Quad[]): NotEditable[] {
  const r = roles(quads);
  const owner = new Map<string, string>();
  for (const q of quads) {
    if ((q.predicate.value === SH + 'property' || q.predicate.value === IDX + 'nested') && r.shapes.has(key(q.subject))) owner.set(key(q.object), q.subject.value);
    if (['analyzer', 'queryAnalyzer', 'normalizer'].some(p => q.predicate.value === IDX + p) && r.fields.has(key(q.subject))) owner.set(key(q.object), q.subject.value);
  }
  // A nested block's occurrences belong to the block's shape.
  for (const q of quads) if (q.predicate.value === IDX + 'property' && r.nested.has(key(q.subject))) owner.set(key(q.object), owner.get(key(q.subject)) ?? q.subject.value);
  const ownerOf = (k: string) => owner.get(k) ?? k.slice(k.indexOf(':') + 1);
  const out: NotEditable[] = [];
  const seen = new Set<string>();
  const add = (o: string, p: string) => { if (!seen.has(`${o} ${p}`)) { seen.add(`${o} ${p}`); out.push({ owner: o, predicate: p }); } };
  for (const q of quads) {
    const k = key(q.subject);
    for (const role of Object.keys(KNOWN) as (keyof typeof KNOWN)[]) {
      if (!r[role].has(k) || KNOWN[role].includes(q.predicate.value)) continue;
      add(role === 'occurrences' || role === 'analyzers' || role === 'nested' ? ownerOf(k) : q.subject.value, q.predicate.value);
    }
    if (r.paths.has(k) && ![RDF + 'first', RDF + 'rest', SH + 'inversePath', SH + 'alternativePath'].includes(q.predicate.value)) {
      const occ = quads.find(o => o.predicate.value === SH + 'path' && r.occurrences.has(key(o.subject)) && reaches(quads, o.object, q.subject));
      if (occ) add(owner.get(key(occ.subject)) ?? occ.subject.value, SH + 'path');
    }
  }
  return out;
}

function reaches(quads: Quad[], from: Term, to: Term): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const t = stack.pop()!;
    if (key(t) === key(to)) return true;
    if (t.termType !== 'BlankNode' || seen.has(key(t))) continue;
    seen.add(key(t));
    for (const q of quads) if (key(q.subject) === key(t)) stack.push(q.object);
  }
  return false;
}

/** The resources that are none of index, shape, occurrence, field, analyzer or path: the server, service, dataset and the rest, kept as read. */
export function wrapperSubjects(quads: Quad[]): Set<string> {
  const r = roles(quads);
  const inside = new Set([...r.indexes, ...r.shapes, ...r.occurrences, ...r.fields, ...r.analyzers, ...r.nested, ...r.hierarchies, ...r.paths, ...r.cells]);
  return new Set(quads.map(q => key(q.subject)).filter(k => !inside.has(k)));
}

const escape = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r');

/** Quads as N-Triples. Blank node labels are kept as given. */
export function toNTriples(quads: Quad[]): string {
  const term = (t: Term): string => {
    if (t.termType === 'NamedNode') return `<${t.value}>`;
    if (t.termType === 'BlankNode') return `_:${t.value.replace(/[^A-Za-z0-9_]/g, '_')}`;
    if (t.language) return `"${escape(t.value)}"@${t.language}`;
    const dt = t.datatype?.value;
    return dt && dt !== 'http://www.w3.org/2001/XMLSchema#string' ? `"${escape(t.value)}"^^<${dt}>` : `"${escape(t.value)}"`;
  };
  return quads.map(q => `${term(q.subject)} ${term(q.predicate)} ${term(q.object)} .`).join('\n') + (quads.length ? '\n' : '');
}

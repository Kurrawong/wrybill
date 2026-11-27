import type { Quad, RdfTerm as Term } from '@wrybill/core';

/**
 * A SHACL-mode Jena text index definition (`text:TextIndexShacl` with `text:shapes`), read from
 * its Turtle: the index's settings, its shapes with their target classes and field occurrences,
 * and the fields the occurrences use. The Kurrawong/jena fork's configuration guide describes the
 * vocabulary.
 */

export const TEXT = 'http://jena.apache.org/text#';
export const IDX = 'urn:jena:lucene:index#';
export const SH = 'http://www.w3.org/ns/shacl#';
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';

/** Prefixes for writing and reading the definition's IRIs. */
export const DEFINITION_PREFIXES: Record<string, string> = {
  text: TEXT, idx: IDX, field: 'urn:jena:lucene:field#', dim: 'urn:jena:lucene:dimension#', sh: SH, rdf: RDF,
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#', xsd: 'http://www.w3.org/2001/XMLSchema#',
  owl: 'http://www.w3.org/2002/07/owl#', skos: 'http://www.w3.org/2004/02/skos/core#',
  dcterms: 'http://purl.org/dc/terms/', schema: 'https://schema.org/', prov: 'http://www.w3.org/ns/prov#',
  fuseki: 'http://jena.apache.org/fuseki#', ja: 'http://jena.hpl.hp.com/2005/11/Assembler#', tdb2: 'http://jena.apache.org/2016/tdb#',
};

/** The field types, by the local name of their `idx:` class, with a label each. */
export const FIELD_TYPES: [string, string][] = [
  ['TextField', 'Text'], ['KeywordField', 'Keyword'], ['IntField', 'Integer'], ['LongField', 'Long'],
  ['DoubleField', 'Double'], ['TemporalField', 'Date and time'], ['LatLonField', 'Latitude and longitude'],
];

/** The flags of a field, by the name of their `idx:` property, with a label and the fork's default. */
export const FIELD_FLAGS: [string, string, boolean][] = [
  ['stored', 'Stored', true], ['indexed', 'Indexed', true], ['facetable', 'Facetable', false], ['sortable', 'Sortable', false],
  ['multiValued', 'Multi-valued', false], ['defaultSearch', 'Default search', false], ['storeLiteralMetadata', 'Literal metadata', false],
];

export interface Step { iri: string; inverse: boolean }

export interface Occurrence {
  field: string;
  /** The path's steps; empty for the entity itself (`idx:self`) and for alternatives. */
  path: Step[];
  self: boolean;
  /** The predicates of an `sh:alternativePath`, when the path is one. */
  alternatives?: string[];
}

/** A facet hierarchy: its level fields, broadest first, and the dimension IRI that names it, if any. */
export interface Hierarchy { dimension?: string; levels: string[] }

/** An `idx:nested` block: child records reached by `joinPath`, with their own occurrences and hierarchies. */
export interface Nested { iri: string; joinPath: Step[]; occurrences: Occurrence[]; hierarchies: Hierarchy[] }

export interface Shape { iri: string; targetClasses: string[]; occurrences: Occurrence[]; hierarchies: Hierarchy[]; nested: Nested[] }

export interface Field {
  iri: string;
  name: string;
  /** The local name of its idx: type, such as TextField. */
  type: string;
  flags: Record<string, boolean | undefined>;
  analyzer?: string;
  queryAnalyzer?: string;
  normalizer?: string;
}

export interface IndexDefinition {
  iri: string;
  exists: boolean;
  directory?: string;
  indexId?: string;
  storeValues?: boolean;
  shapes: Shape[];
  fields: Field[];
}

const key = (t: Term) => `${t.termType}:${t.value}`;

export function readDefinition(quads: Quad[], indexIri: string): IndexDefinition {
  const out = new Map<string, Map<string, Term[]>>();
  for (const q of quads) {
    const k = key(q.subject);
    let m = out.get(k);
    if (!m) out.set(k, (m = new Map()));
    const l = m.get(q.predicate.value);
    if (l) l.push(q.object); else m.set(q.predicate.value, [q.object]);
  }
  const objs = (t: Term, p: string) => out.get(key(t))?.get(p) ?? [];
  const one = (t: Term, p: string) => objs(t, p)[0];
  const bool = (t: Term | undefined) => (t ? t.value === 'true' : undefined);
  const list = (t: Term | undefined): Term[] => {
    const items: Term[] = [];
    const seen = new Set<string>();
    while (t && !(t.termType === 'NamedNode' && t.value === RDF + 'nil') && !seen.has(key(t))) {
      seen.add(key(t));
      const first = one(t, RDF + 'first');
      if (first) items.push(first);
      t = one(t, RDF + 'rest');
    }
    return items;
  };
  const step = (t: Term): Step => {
    const inv = t.termType === 'BlankNode' ? one(t, SH + 'inversePath') : undefined;
    return inv ? { iri: inv.value, inverse: true } : { iri: t.value, inverse: false };
  };
  const path = (t: Term | undefined): Step[] => {
    if (!t) return [];
    if (t.termType === 'BlankNode' && one(t, RDF + 'first')) return list(t).map(step);
    return [step(t)];
  };

  const index: Term = { termType: 'NamedNode', value: indexIri };
  const fieldIris = new Set<string>();
  const occurrence = (o: Term): Occurrence => {
    const field = one(o, IDX + 'field')?.value ?? '';
    if (field) fieldIris.add(field);
    const p = one(o, SH + 'path');
    const alt = p?.termType === 'BlankNode' ? one(p, SH + 'alternativePath') : undefined;
    if (alt) return { field, path: [], self: false, alternatives: list(alt).map(t => t.value) };
    return { field, path: path(p), self: bool(one(o, IDX + 'self')) === true };
  };
  const hierarchies = (t: Term): Hierarchy[] => objs(t, IDX + 'facetHierarchy').map(h => (h.termType === 'BlankNode'
    ? { levels: list(h).map(x => x.value) }
    : { dimension: h.value, levels: list(one(h, IDX + 'levels')).map(x => x.value) }));
  const shapes: Shape[] = list(one(index, TEXT + 'shapes')).map(s => ({
    iri: s.value,
    targetClasses: objs(s, SH + 'targetClass').map(c => c.value),
    occurrences: objs(s, SH + 'property').map(occurrence).filter(o => o.field),
    hierarchies: hierarchies(s),
    nested: objs(s, IDX + 'nested').map(n => ({
      iri: n.value,
      joinPath: path(one(n, IDX + 'joinPath')),
      occurrences: objs(n, IDX + 'property').map(occurrence).filter(o => o.field),
      hierarchies: hierarchies(n),
    })),
  }));
  // Fields an occurrence uses, and any other subject with an idx:fieldName.
  for (const [k, m] of out) if (m.has(IDX + 'fieldName') && k.startsWith('NamedNode:')) fieldIris.add(k.slice('NamedNode:'.length));
  const fields: Field[] = [...fieldIris].map(iri => {
    const t: Term = { termType: 'NamedNode', value: iri };
    const flags: Field['flags'] = {};
    for (const [f] of FIELD_FLAGS) flags[f] = bool(one(t, IDX + f));
    return {
      iri, name: one(t, IDX + 'fieldName')?.value ?? '',
      type: (one(t, IDX + 'fieldType')?.value ?? IDX + 'TextField').replace(IDX, ''),
      flags,
      analyzer: one(t, IDX + 'analyzer')?.value, queryAnalyzer: one(t, IDX + 'queryAnalyzer')?.value, normalizer: one(t, IDX + 'normalizer')?.value,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return {
    iri: indexIri, exists: out.has(key(index)),
    directory: one(index, TEXT + 'directory')?.value, indexId: one(index, TEXT + 'indexId')?.value, storeValues: bool(one(index, TEXT + 'storeValues')),
    shapes, fields,
  };
}

/** An IRI as a prefixed name where one of `prefixes` fits, else the IRI. */
export function compactIri(iri: string, prefixes = DEFINITION_PREFIXES): string {
  let best: [string, string] | undefined;
  for (const [p, ns] of Object.entries(prefixes)) {
    if (iri.startsWith(ns) && iri.length > ns.length && /^[\w.-]+$/.test(iri.slice(ns.length)) && (!best || ns.length > best[1].length)) best = [p, ns];
  }
  return best ? `${best[0]}:${iri.slice(best[1].length)}` : iri;
}

/** A prefixed name such as `rdfs:label` as its IRI, when the prefix is known; anything else as typed. */
export function expandIri(text: string, prefixes = DEFINITION_PREFIXES): string {
  const t = text.trim();
  const m = /^([A-Za-z][\w-]*):([^/].*)$/.exec(t);
  return m && prefixes[m[1]] && !t.includes('://') ? prefixes[m[1]] + m[2] : t;
}

/** A path as people write it in SHACL's compact form: `ex:author / ex:name`, `^ex:partOf`. */
export function pathText(occ: Occurrence, compact = compactIri): string {
  return occ.self ? 'the entity itself' : occ.path.map(s => `${s.inverse ? '^' : ''}${compact(s.iri)}`).join(' / ');
}

/** An index name as the slug its generated IRI and directories use: lower case, other characters as `-`. */
export const indexSlug = (name: string): string => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** The index IRI generated from a name, `urn:index:<slug>`, or "" for a name with no slug. */
export const generatedIndexIri = (name: string): string => (indexSlug(name) ? `urn:index:${indexSlug(name)}` : '');

/** The databases directory of the Kurrawong/jena fork's Fuseki image (its FUSEKI_BASE is /fuseki/run). */
export const FUSEKI_DATABASES = '/fuseki/run/databases';

/** The on-disk directories generated from a name: the Lucene index's and the TDB2 dataset's, side by side. */
export const generatedDirectories = (name: string): { lucene: string; tdb: string } => {
  const s = indexSlug(name);
  return s ? { lucene: `${FUSEKI_DATABASES}/${s}/lucene`, tdb: `${FUSEKI_DATABASES}/${s}/tdb2` } : { lucene: '', tdb: '' };
};

import type { Quad, Term } from './term.ts';
import { buildOntology } from './owl.ts';
import { index, iris, listItems, pick, pickAll, pickLiteral } from './rdf.ts';
import type { StyleId } from './style.ts';
import type { Collection, Concept, Mapping, Scheme, Vocab } from './types.ts';
import { SKOS_ROLES, type ReadRoles } from './roles.ts';

const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label';
const SDO_NAME = 'https://schema.org/name';
const DCT_TITLE = 'http://purl.org/dc/terms/title';
const DCT_DESCRIPTION = 'http://purl.org/dc/terms/description';
const OWL_DEPRECATED = 'http://www.w3.org/2002/07/owl#deprecated';

/** The SKOS mapping properties, in the order the details show them. */
export const MAPPING_PROPERTIES = ['exactMatch', 'closeMatch', 'broadMatch', 'narrowMatch', 'relatedMatch'].map(k => SKOS + k);

/** owl:deprecated with a true value. */
export const isDeprecated = (terms: Term[] | undefined) => (terms ?? []).some(t => t.termType === 'Literal' && (t.value === 'true' || t.value === '1'));

/** The mapping links of one resource, to any IRI. */
export function mappingsOf(get: (s: string, p: string) => Term[] | undefined, iri: string): Mapping[] {
  const out: Mapping[] = [];
  for (const p of MAPPING_PROPERTIES) for (const target of iris(get(iri, p))) out.push({ property: p, target });
  return out;
}

/**
 * The skos:Collection and skos:OrderedCollection resources in the quads, with the members that
 * are concepts. An ordered collection's members follow its skos:memberList; skos:member values
 * not in the list come after, by IRI.
 */
export function readCollections(quads: Quad[], concepts: ReadonlySet<string>, lang: string): Collection[] {
  const idx = index(quads);
  const get = (s: string, p: string) => idx.get(s)?.get(p);
  const found = new Map<string, boolean>();
  for (const q of quads) {
    if (q.subject.termType !== 'NamedNode' || q.predicate.value !== RDF_TYPE) continue;
    if (q.object.value === SKOS + 'OrderedCollection') found.set(q.subject.value, true);
    else if (q.object.value === SKOS + 'Collection') found.set(q.subject.value, found.get(q.subject.value) ?? false);
  }
  for (const q of quads) if (q.subject.termType === 'NamedNode' && (q.predicate.value === SKOS + 'member' || q.predicate.value === SKOS + 'memberList') && !found.has(q.subject.value)) found.set(q.subject.value, q.predicate.value === SKOS + 'memberList');
  return [...found].sort().map(([iri, ordered]) => {
    const listed = listItems(idx, get(iri, SKOS + 'memberList')?.[0]).filter(t => t.termType === 'NamedNode').map(t => t.value);
    const members = [...new Set([...listed, ...iris(get(iri, SKOS + 'member')).sort()])].filter(m => concepts.has(m));
    const label = pick(get(iri, SKOS + 'prefLabel'), lang) ?? pick(get(iri, RDFS_LABEL), lang) ?? pick(get(iri, DCT_TITLE), lang) ?? pick(get(iri, SDO_NAME), lang);
    return {
      iri, label: label ?? iri, unlabelled: label === undefined, ordered: ordered || listed.length > 0, members,
      definition: pick(get(iri, SKOS + 'definition'), lang) ?? pick(get(iri, DCT_DESCRIPTION), lang),
      schemes: iris(get(iri, SKOS + 'inScheme')),
    };
  }).filter(c => c.members.length);
}

export class ParseError extends Error {
  line?: number;
  constructor(message: string, line?: number) {
    super(message);
    this.name = 'ParseError';
    this.line = line;
  }
}


export function compact(iri: string, prefixes: Record<string, string>): string | undefined {
  let best: string | undefined;
  for (const [p, ns] of Object.entries(prefixes)) {
    if (!ns || !iri.startsWith(ns) || iri.length === ns.length) continue;
    const rest = iri.slice(ns.length);
    if (!/^[\w.-]+$/.test(rest)) continue;
    const c = `${p}:${rest}`;
    if (!best || c.length < best.length) best = c;
  }
  return best;
}

/**
 * Reads quads as a SKOS vocabulary, or as an ontology when `style` is 'owl'.
 *
 * With `focus`, the concepts are exactly those resources: the focus nodes of a closure query such
 * as 'wrybill-scheme-concepts' or 'wrybill-class-members', which decides membership; they need
 * not be SKOS concepts. Without it, every resource the quads type as skos:Concept or link with a
 * SKOS relation is a concept, which is how `parseTurtle` reads a whole document.
 *
 * `roles` says which properties give each resource its label, notation, definition, parent,
 * children and links (see roles.ts). SKOS by default.
 */
export function buildVocab(quads: Quad[], prefixes: Record<string, string>, lang = 'en', style: StyleId = 'skos', focus?: string[], roles: ReadRoles = SKOS_ROLES): Vocab {
  if (style === 'owl') return buildOntology(quads, prefixes, lang);
  const idx = index(quads);
  const get = (s: string, p: string) => idx.get(s)?.get(p);

  const conceptIris = new Set<string>();
  const schemeIris = new Set<string>();
  const collectionIris = new Set<string>();
  for (const q of quads) {
    if (q.subject.termType !== 'NamedNode' || q.object.termType !== 'NamedNode') continue;
    const p = q.predicate.value, s = q.subject.value, o = q.object.value;
    if (p === RDF_TYPE && o === SKOS + 'Concept') conceptIris.add(s);
    else if (p === RDF_TYPE && o === SKOS + 'ConceptScheme') schemeIris.add(s);
    else if (p === RDF_TYPE && (o === SKOS + 'Collection' || o === SKOS + 'OrderedCollection')) collectionIris.add(s);
    else if (p === SKOS + 'broader' || p === SKOS + 'narrower' || p === SKOS + 'related') { conceptIris.add(s); conceptIris.add(o); }
    else if (p === SKOS + 'inScheme' || p === SKOS + 'topConceptOf') { conceptIris.add(s); schemeIris.add(o); }
    else if (p === SKOS + 'hasTopConcept') { schemeIris.add(s); conceptIris.add(o); }
  }
  if (focus) {
    conceptIris.clear();
    for (const f of focus) conceptIris.add(f);
  }
  for (const s of schemeIris) conceptIris.delete(s);
  // A collection names its scheme like a concept does, but it is an array of concepts, not one.
  for (const s of collectionIris) conceptIris.delete(s);

  const concepts = new Map<string, Concept>();
  for (const iri of conceptIris) {
    const first = (ps: string[]) => ps.reduce<string | undefined>((v, p) => v ?? pick(get(iri, p), lang), undefined);
    const all = (ps: string[]) => [...new Set(ps.flatMap(p => pickAll(get(iri, p), lang)))].sort();
    const lit = roles.label.reduce<ReturnType<typeof pickLiteral>>((v, p) => v ?? pickLiteral(get(iri, p), lang), undefined);
    const hidden = all(roles.hidden);
    const mappings = mappingsOf(get, iri);
    concepts.set(iri, {
      iri,
      label: lit?.value ?? iri,
      unlabelled: lit === undefined,
      ...(lit?.language ? { lang: lit.language } : {}),
      notation: first(roles.notation),
      definition: first(roles.definition),
      scopeNote: pick(get(iri, SKOS + 'scopeNote'), lang),
      example: pick(get(iri, SKOS + 'example'), lang),
      altLabels: all(roles.alt),
      ...(hidden.length ? { hiddenLabels: hidden } : {}),
      ...(mappings.length ? { mappings } : {}),
      ...(isDeprecated(get(iri, OWL_DEPRECATED)) ? { deprecated: true } : {}),
      broader: [],
      narrower: [],
      related: [],
      schemes: [],
    });
  }
  const link = (list: string[], v: string) => { if (!list.includes(v)) list.push(v); };
  for (const c of concepts.values()) {
    for (const b of roles.parent.flatMap(p => iris(get(c.iri, p)))) {
      const B = concepts.get(b);
      if (B && b !== c.iri) { link(c.broader, b); link(B.narrower, c.iri); }
    }
    for (const n of roles.child.flatMap(p => iris(get(c.iri, p)))) {
      const N = concepts.get(n);
      if (N && n !== c.iri) { link(c.narrower, n); link(N.broader, c.iri); }
    }
    for (const r of roles.link.flatMap(p => iris(get(c.iri, p)))) {
      const R = concepts.get(r);
      if (R && r !== c.iri) { link(c.related, r); link(R.related, c.iri); }
    }
    for (const s of [...iris(get(c.iri, SKOS + 'inScheme')), ...iris(get(c.iri, SKOS + 'topConceptOf'))])
      if (schemeIris.has(s)) link(c.schemes, s);
  }

  const schemes: Scheme[] = [...schemeIris].sort().map(iri => {
    const tops = new Set(iris(get(iri, SKOS + 'hasTopConcept')).filter(t => concepts.has(t)));
    for (const c of concepts.values())
      if (iris(get(c.iri, SKOS + 'topConceptOf')).includes(iri)) tops.add(c.iri);
    for (const t of tops) link(concepts.get(t)!.schemes, iri);
    const label = pick(get(iri, SKOS + 'prefLabel'), lang) ?? pick(get(iri, DCT_TITLE), lang) ?? pick(get(iri, RDFS_LABEL), lang) ?? pick(get(iri, SDO_NAME), lang);
    return {
      iri,
      label: label ?? iri,
      unlabelled: label === undefined,
      definition: pick(get(iri, SKOS + 'definition'), lang) ?? pick(get(iri, DCT_DESCRIPTION), lang),
      topConcepts: [...tops],
    };
  });

  const collections = readCollections(quads, new Set(concepts.keys()), lang);
  for (const col of collections) for (const m of col.members) { const c = concepts.get(m)!; (c.collections ??= []).push(col.iri); }

  const languages = new Set<string>();
  for (const q of quads)
    if (roles.label.includes(q.predicate.value) && q.object.termType === 'Literal' && (q.object as any).language && concepts.has(q.subject.value))
      languages.add((q.object as any).language);

  return { schemes, concepts, collections, prefixes, languages: [...languages].sort(), quads, style: 'skos', ...(focus ? { closure: true } : {}) };
}

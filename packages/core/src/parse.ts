import type { Quad } from './term.ts';
import { buildOntology } from './owl.ts';
import { index, iris, pick } from './rdf.ts';
import type { StyleId } from './style.ts';
import type { Concept, Scheme, Vocab } from './types.ts';

const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label';
const SDO_NAME = 'https://schema.org/name';
const DCT_TITLE = 'http://purl.org/dc/terms/title';
const DCT_DESCRIPTION = 'http://purl.org/dc/terms/description';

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
 * as 'wrybill-scheme-concepts', which decides membership. Without it, every resource the quads
 * type as skos:Concept or link with a SKOS relation is a concept, which is how `parseTurtle`
 * reads a whole document.
 */
export function buildVocab(quads: Quad[], prefixes: Record<string, string>, lang = 'en', style: StyleId = 'skos', focus?: string[]): Vocab {
  if (style === 'owl') return buildOntology(quads, prefixes, lang);
  const idx = index(quads);
  const get = (s: string, p: string) => idx.get(s)?.get(p);

  const conceptIris = new Set<string>();
  const schemeIris = new Set<string>();
  for (const q of quads) {
    if (q.subject.termType !== 'NamedNode' || q.object.termType !== 'NamedNode') continue;
    const p = q.predicate.value, s = q.subject.value, o = q.object.value;
    if (p === RDF_TYPE && o === SKOS + 'Concept') conceptIris.add(s);
    else if (p === RDF_TYPE && o === SKOS + 'ConceptScheme') schemeIris.add(s);
    else if (p === SKOS + 'broader' || p === SKOS + 'narrower' || p === SKOS + 'related') { conceptIris.add(s); conceptIris.add(o); }
    else if (p === SKOS + 'inScheme' || p === SKOS + 'topConceptOf') { conceptIris.add(s); schemeIris.add(o); }
    else if (p === SKOS + 'hasTopConcept') { schemeIris.add(s); conceptIris.add(o); }
  }
  if (focus) {
    conceptIris.clear();
    for (const f of focus) conceptIris.add(f);
  }
  for (const s of schemeIris) conceptIris.delete(s);

  const concepts = new Map<string, Concept>();
  for (const iri of conceptIris) {
    const label = pick(get(iri, SKOS + 'prefLabel'), lang) ?? pick(get(iri, RDFS_LABEL), lang) ?? pick(get(iri, SDO_NAME), lang) ?? pick(get(iri, DCT_TITLE), lang);
    concepts.set(iri, {
      iri,
      label: label ?? iri,
      unlabelled: label === undefined,
      notation: pick(get(iri, SKOS + 'notation'), lang),
      definition: pick(get(iri, SKOS + 'definition'), lang),
      altLabels: [...new Set((get(iri, SKOS + 'altLabel') ?? []).filter(t => t.termType === 'Literal' && (!(t as any).language || (t as any).language.split('-')[0] === lang)).map(t => t.value))].sort(),
      broader: [],
      narrower: [],
      related: [],
      schemes: [],
    });
  }
  const link = (list: string[], v: string) => { if (!list.includes(v)) list.push(v); };
  for (const c of concepts.values()) {
    for (const b of iris(get(c.iri, SKOS + 'broader'))) {
      const B = concepts.get(b);
      if (B && b !== c.iri) { link(c.broader, b); link(B.narrower, c.iri); }
    }
    for (const n of iris(get(c.iri, SKOS + 'narrower'))) {
      const N = concepts.get(n);
      if (N && n !== c.iri) { link(c.narrower, n); link(N.broader, c.iri); }
    }
    for (const r of iris(get(c.iri, SKOS + 'related'))) {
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

  const languages = new Set<string>();
  for (const q of quads)
    if (q.predicate.value === SKOS + 'prefLabel' && q.object.termType === 'Literal' && (q.object as any).language)
      languages.add((q.object as any).language);

  return { schemes, concepts, prefixes, languages: [...languages].sort(), quads, style: 'skos', ...(focus ? { closure: true } : {}) };
}

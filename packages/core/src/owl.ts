import type { Quad } from './term.ts';
import { compact, isDeprecated, mappingsOf } from './parse.ts';
import { index, iris, pick, pickAll, pickLiteral } from './rdf.ts';
import type { Concept, Scheme, Vocab } from './types.ts';

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const OWL = 'http://www.w3.org/2002/07/owl#';
const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const DC = 'http://purl.org/dc/elements/1.1/';
const DCT = 'http://purl.org/dc/terms/';
const SDO = 'https://schema.org/';

/** Types that make a term a node, in the order that decides its group when it has several. */
const KINDS = [
  OWL + 'Class', RDFS + 'Class', OWL + 'ObjectProperty', OWL + 'DatatypeProperty', OWL + 'AnnotationProperty',
  RDF + 'Property', OWL + 'NamedIndividual',
];
const PREFIXED: Record<string, string> = { [OWL]: 'owl', [RDFS]: 'rdfs', [RDF]: 'rdf' };
const prefixed = (iri: string) => {
  const ns = Object.keys(PREFIXED).find(n => iri.startsWith(n))!;
  return `${PREFIXED[ns]}:${iri.slice(ns.length)}`;
};

const LABELS = [RDFS + 'label', SKOS + 'prefLabel', DCT + 'title', DC + 'title', SDO + 'name'];
const DEFINITIONS = [SKOS + 'definition', RDFS + 'comment', DCT + 'description', DC + 'description', DCT + 'abstract'];
const PARENTS = [RDFS + 'subClassOf', RDFS + 'subPropertyOf', RDF + 'type'];
const LINKS = [RDFS + 'domain', RDFS + 'range', OWL + 'inverseOf', OWL + 'equivalentClass', OWL + 'equivalentProperty'];

/**
 * Reads an ontology into the shape a SKOS vocabulary is read into, so the same tree, layouts and
 * pages show it.
 *
 * Nodes are the named classes, properties and individuals. A node's parents are its named
 * superclasses and superproperties, and for an individual the classes it is an instance of.
 * Domains, ranges, inverses and equivalences become links. Each owl:Ontology is a scheme; a node
 * belongs to the one it is rdfs:isDefinedBy, else to the first. A node with no parent goes under
 * a group node for its type (owl:Class, owl:ObjectProperty and so on), so the top of the tree is
 * one card per type rather than every root class and property side by side.
 */
export function buildOntology(quads: Quad[], prefixes: Record<string, string>, lang = 'en'): Vocab {
  const idx = index(quads);
  const get = (s: string, p: string) => idx.get(s)?.get(p);
  const first = (s: string, ps: string[]) => ps.reduce<string | undefined>((v, p) => v ?? pick(get(s, p), lang), undefined);

  const ontologies: string[] = [];
  const kinds = new Map<string, string>();
  const classes = new Set<string>();
  for (const q of quads) {
    if (q.predicate.value !== RDF + 'type' || q.subject.termType !== 'NamedNode') continue;
    const s = q.subject.value, o = q.object.value;
    if (o === OWL + 'Ontology') { if (!ontologies.includes(s)) ontologies.push(s); continue; }
    const k = KINDS.indexOf(o);
    if (k < 0) continue;
    const prev = kinds.get(s);
    if (prev === undefined || k < KINDS.indexOf(prev)) kinds.set(s, o);
    if (k < 2) classes.add(s);
  }
  // Instances of the document's classes are individuals even without owl:NamedIndividual.
  for (const q of quads)
    if (q.predicate.value === RDF + 'type' && q.subject.termType === 'NamedNode' && classes.has(q.object.value) && !kinds.has(q.subject.value))
      kinds.set(q.subject.value, OWL + 'NamedIndividual');
  for (const o of ontologies) kinds.delete(o);

  // A term is external when its IRI is outside every ontology's namespace, or rdfs:isDefinedBy names something else.
  const namespaces = ontologies.flatMap(o => (/[/#]$/.test(o) ? [o] : [o + '/', o + '#']));
  const external = (iri: string): string | undefined => {
    const defined = iris(get(iri, RDFS + 'isDefinedBy'));
    const inside = namespaces.some(ns => iri.startsWith(ns)) || defined.some(d => ontologies.includes(d));
    if (inside || !ontologies.length) return undefined;
    const short = compact(iri, prefixes);
    if (short) return short.slice(0, short.indexOf(':'));
    try { return new URL(iri).host; } catch { return '?'; }
  };

  const concepts = new Map<string, Concept>();
  for (const [iri, kind] of kinds) {
    const lit = LABELS.reduce<ReturnType<typeof pickLiteral>>((v, p) => v ?? pickLiteral(get(iri, p), lang), undefined);
    const hidden = pickAll(get(iri, SKOS + 'hiddenLabel'), lang);
    const mappings = mappingsOf(get, iri);
    const ext = external(iri);
    concepts.set(iri, {
      iri, kind,
      label: lit?.value ?? iri,
      unlabelled: lit === undefined,
      ...(lit?.language ? { lang: lit.language } : {}),
      notation: pick(get(iri, SKOS + 'notation'), lang),
      definition: first(iri, DEFINITIONS),
      scopeNote: pick(get(iri, SKOS + 'scopeNote'), lang),
      example: pick(get(iri, SKOS + 'example'), lang),
      altLabels: pickAll(get(iri, SKOS + 'altLabel'), lang),
      ...(hidden.length ? { hiddenLabels: hidden } : {}),
      ...(mappings.length ? { mappings } : {}),
      ...(isDeprecated(get(iri, OWL + 'deprecated')) ? { deprecated: true } : {}),
      ...(ext ? { external: ext } : {}),
      broader: [], narrower: [], related: [], schemes: [],
    });
  }

  const link = (list: string[], v: string) => { if (!list.includes(v)) list.push(v); };
  for (const c of concepts.values()) {
    for (const p of PARENTS)
      for (const b of iris(get(c.iri, p))) {
        const B = concepts.get(b);
        if (B && b !== c.iri) { link(c.broader, b); link(B.narrower, c.iri); }
      }
    for (const p of LINKS)
      for (const r of iris(get(c.iri, p))) {
        const R = concepts.get(r);
        if (R && r !== c.iri) { link(c.related, r); link(R.related, c.iri); }
      }
    const defined = iris(get(c.iri, RDFS + 'isDefinedBy')).find(o => ontologies.includes(o));
    if (defined ?? ontologies[0]) c.schemes.push(defined ?? ontologies[0]);
  }

  const groups: string[] = [];
  for (const kind of KINDS) {
    const orphans = [...concepts.values()].filter(c => c.kind === kind && !c.broader.length);
    if (!orphans.length) continue;
    // Group nodes belong to no scheme, so each scheme keeps them and filters their children.
    concepts.set(kind, {
      iri: kind, kind, group: true, label: prefixed(kind), altLabels: [], broader: [], related: [], schemes: [],
      narrower: orphans.map(c => c.iri),
    });
    for (const c of orphans) c.broader.push(kind);
    groups.push(kind);
  }

  const schemes: Scheme[] = ontologies.map(iri => {
    const label = first(iri, [DCT + 'title', DC + 'title', RDFS + 'label', SKOS + 'prefLabel', SDO + 'name']);
    return {
      iri,
      label: label ?? iri,
      unlabelled: label === undefined,
      definition: first(iri, [DCT + 'description', DC + 'description', DCT + 'abstract', RDFS + 'comment', SKOS + 'definition']),
      topConcepts: groups,
    };
  });

  const languages = new Set<string>();
  for (const q of quads)
    if (LABELS.includes(q.predicate.value) && q.object.termType === 'Literal' && (q.object as any).language && kinds.has(q.subject.value))
      languages.add((q.object as any).language);

  return { schemes, concepts, prefixes, languages: [...languages].sort(), quads, style: 'owl' };
}

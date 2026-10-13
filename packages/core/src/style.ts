import type { Quad } from 'n3';
import type { ViewResult } from './view.ts';

/**
 * How a document is read and shown: as a SKOS vocabulary of concepts in schemes, or as an
 * ontology of classes, properties and individuals.
 */
export type StyleId = 'skos' | 'owl';

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const OWL = 'http://www.w3.org/2002/07/owl#';
const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const DCT = 'http://purl.org/dc/terms/';

/** The rdf:type values that count towards each style when detecting one. */
export const STYLE_TYPES: Record<StyleId, string[]> = {
  skos: ['Concept', 'ConceptScheme', 'Collection', 'OrderedCollection'].map(k => SKOS + k),
  owl: [
    ...['Ontology', 'Class', 'ObjectProperty', 'DatatypeProperty', 'AnnotationProperty', 'NamedIndividual'].map(k => OWL + k),
    RDFS + 'Class', RDF + 'Property',
  ],
};

/**
 * The style whose types the most subjects have. A subject counts once per style however many of
 * the style's types it has. A tie, including a document with neither, is read as SKOS.
 */
export function detectStyle(quads: Quad[]): StyleId {
  const seen: Record<StyleId, Set<string>> = { skos: new Set(), owl: new Set() };
  const sets = Object.entries(STYLE_TYPES).map(([id, types]) => [id as StyleId, new Set(types)] as const);
  for (const q of quads) {
    if (q.predicate.value !== RDF + 'type') continue;
    for (const [id, types] of sets) if (types.has(q.object.value)) seen[id].add(q.subject.value);
  }
  return seen.owl.size > seen.skos.size ? 'owl' : 'skos';
}

/** The view an ontology is shown with: what goes on cards, in the details panel and in search. */
export const ONTOLOGY_VIEW: ViewResult = {
  label: [RDFS + 'label', SKOS + 'prefLabel'],
  card: [RDFS + 'domain', RDFS + 'range'],
  details: [
    RDF + 'type', RDFS + 'subClassOf', RDFS + 'subPropertyOf', RDFS + 'domain', RDFS + 'range',
    OWL + 'inverseOf', OWL + 'equivalentClass', OWL + 'equivalentProperty', OWL + 'disjointWith',
    SKOS + 'example', SKOS + 'scopeNote', RDFS + 'seeAlso', RDFS + 'isDefinedBy', OWL + 'versionInfo',
  ],
  search: [RDFS + 'comment', SKOS + 'altLabel', SKOS + 'definition', DCT + 'description'],
  link: [RDFS + 'domain', RDFS + 'range', OWL + 'inverseOf', OWL + 'equivalentClass', OWL + 'equivalentProperty'],
  required: [],
  missing: new Map(),
};

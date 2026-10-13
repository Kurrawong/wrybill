import { compact, wellKnownPrefixes } from '@wrybill/core';
import { labelsFor } from './labels.ts';

/**
 * Labels for the vocabulary terms the interface names (skos:broader, skos:Concept and so on).
 * They come from the label cache like any other IRI's label. A term with no label is shown by its
 * prefixed name and recorded as unlabelled; the interface does not write a label of its own.
 */

export const SKOS = 'http://www.w3.org/2004/02/skos/core#';
export const OWL = 'http://www.w3.org/2002/07/owl#';
export const RDFS_RESOURCE = 'http://www.w3.org/2000/01/rdf-schema#Resource';

export const TERMS = [
  ...['Concept', 'ConceptScheme', 'broader', 'narrower', 'related', 'notation', 'altLabel', 'definition', 'hasTopConcept', 'topConceptOf'].map(k => SKOS + k),
  ...['Ontology', 'Class', 'ObjectProperty', 'DatatypeProperty', 'AnnotationProperty', 'NamedIndividual'].map(k => OWL + k),
  'http://www.w3.org/2000/01/rdf-schema#Class', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#Property',
  RDFS_RESOURCE,
];

const labels = new Map<string, string>();
let loaded = '';

/** Where each IRI shown without a label was shown. */
const unlabelled = new Map<string, Set<string>>();

/** Loads labels for TERMS, once per endpoint and language. Resolves true when labels were added. */
export async function loadTerms(endpoint: string | undefined, lang: string): Promise<boolean> {
  const id = `${endpoint ?? ''}\n${lang}`;
  if (id === loaded) return false;
  loaded = id;
  labels.clear();
  for (const [iri, label] of await labelsFor(endpoint, TERMS, lang)) labels.set(iri, label);
  return labels.size > 0;
}

/** Records an IRI shown without a label, and where. */
export function noteUnlabelled(iri: string, where: string) {
  let w = unlabelled.get(iri);
  if (!w) unlabelled.set(iri, (w = new Set()));
  if (!w.has(where)) { w.add(where); document.dispatchEvent(new CustomEvent('unlabelled')); }
}

/** The label of a vocabulary term, else its prefixed name. */
export function term(iri: string): string {
  const label = labels.get(iri);
  if (label) return label;
  if (loaded) noteUnlabelled(iri, 'interface');
  return compact(iri, wellKnownPrefixes()) ?? iri;
}

export const unlabelledCount = () => unlabelled.size;

/** The recorded IRIs as JSON, one object per IRI with the places it was shown. */
export function unlabelledReport(): string {
  return JSON.stringify([...unlabelled].map(([iri, where]) => ({ iri, where: [...where].sort() })).sort((a, b) => a.iri.localeCompare(b.iri)), null, 2);
}

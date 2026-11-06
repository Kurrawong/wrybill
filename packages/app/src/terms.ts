import { compact, wellKnownPrefixes, type Vocab } from '@wrybill/core';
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
  ...['Concept', 'ConceptScheme', 'Collection', 'OrderedCollection', 'broader', 'narrower', 'related', 'notation', 'altLabel', 'definition', 'scopeNote', 'example',
    'hasTopConcept', 'topConceptOf', 'inScheme', 'exactMatch', 'closeMatch', 'broadMatch', 'narrowMatch', 'relatedMatch'].map(k => SKOS + k),
  ...['Ontology', 'Class', 'ObjectProperty', 'DatatypeProperty', 'AnnotationProperty', 'NamedIndividual'].map(k => OWL + k),
  'http://www.w3.org/2000/01/rdf-schema#Class', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#Property',
  RDFS_RESOURCE,
];

const labels = new Map<string, string>();
let loaded = '';
/** The IRIs asked for under the current endpoint and language. */
let asked = new Set<string>();

/** Where each IRI shown without a label was shown. */
const unlabelled = new Map<string, Set<string>>();

/**
 * Loads labels for TERMS and for `extra` IRIs, such as the properties a view assigns parts to,
 * once each per endpoint and language. Resolves true when labels were added.
 */
export async function loadTerms(endpoint: string | undefined, lang: string, extra: string[] = []): Promise<boolean> {
  const id = `${endpoint ?? ''}\n${lang}`;
  if (id !== loaded) { loaded = id; labels.clear(); asked = new Set(); }
  const want = [...new Set([...TERMS, ...extra])].filter(i => !asked.has(i));
  if (!want.length) return false;
  for (const i of want) asked.add(i);
  const found = await labelsFor(endpoint, want, lang);
  if (id !== loaded) return false;
  for (const [iri, label] of found) labels.set(iri, label);
  return found.size > 0;
}

/** Records an IRI shown without a label, and where. */
export function noteUnlabelled(iri: string, where: string) {
  let w = unlabelled.get(iri);
  if (!w) unlabelled.set(iri, (w = new Set()));
  if (!w.has(where)) { w.add(where); document.dispatchEvent(new CustomEvent('unlabelled')); }
}

/** The names of the path fields of the views shown, by key (see `pathKey` in core's view.ts). */
const fieldNames = new Map<string, string>();

/** Records the names of a view's path fields, so a path field is shown under its name. */
export function nameFields(names: Record<string, string>) {
  for (const [k, v] of Object.entries(names)) fieldNames.set(k, v);
}

/** A path field's name, for an IRI that is a path field's key. */
export const fieldName = (iri: string): string | undefined => fieldNames.get(iri);

/** The label of a vocabulary term, else its prefixed name (with `prefixes` too, when given), else its IRI. */
export function term(iri: string, prefixes?: Record<string, string>): string {
  const named = fieldNames.get(iri);
  if (named) return named;
  const label = labels.get(iri);
  if (label) return label;
  if (loaded) noteUnlabelled(iri, 'interface');
  return compact(iri, { ...wellKnownPrefixes(), ...prefixes }) ?? iri;
}

/** What the members of what is open are called: instances, for a class; else concepts. */
export const members = (vocab: Vocab | undefined, n = 2): string =>
  vocab?.instancesOf ? (n === 1 ? 'instance' : 'instances') : (n === 1 ? 'concept' : 'concepts');

export const unlabelledCount = () => unlabelled.size;

/** The recorded IRIs as JSON, one object per IRI with the places it was shown. */
export function unlabelledReport(): string {
  return JSON.stringify([...unlabelled].map(([iri, where]) => ({ iri, where: [...where].sort() })).sort((a, b) => a.iri.localeCompare(b.iri)), null, 2);
}

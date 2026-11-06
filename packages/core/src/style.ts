import { SKOS_ROLES } from './roles.ts';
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

/** The view an ontology is shown with: what goes on cards, in the details panel and in search. */
export const ONTOLOGY_VIEW: ViewResult = {
  label: [RDFS + 'label', SKOS + 'prefLabel'],
  card: [RDFS + 'domain', RDFS + 'range'],
  browse: [],
  roles: SKOS_ROLES,
  list: [RDFS + 'domain', RDFS + 'range'],
  details: [
    RDF + 'type', RDFS + 'subClassOf', RDFS + 'subPropertyOf', RDFS + 'domain', RDFS + 'range',
    OWL + 'inverseOf', OWL + 'equivalentClass', OWL + 'equivalentProperty', OWL + 'disjointWith',
    SKOS + 'example', SKOS + 'scopeNote', RDFS + 'seeAlso', RDFS + 'isDefinedBy', OWL + 'versionInfo',
  ],
  search: [RDFS + 'comment', SKOS + 'altLabel', SKOS + 'definition', DCT + 'description'],
  link: [RDFS + 'domain', RDFS + 'range', OWL + 'inverseOf', OWL + 'equivalentClass', OWL + 'equivalentProperty'],
  required: [],
  names: {},
  missing: new Map(),
};

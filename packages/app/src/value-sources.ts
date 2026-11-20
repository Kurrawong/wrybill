import type { IndexField, ValueSource } from '@wrybill/core';

/**
 * Where a Jena-Lucene term list or lookup gets its values, as the form designer offers it. The
 * designer targets an instance index (the records searched) beside a reference index (the
 * controlled terms they use). Without a reference index, SPARQL query covers what Reference
 * data would.
 *
 * `schemes` (concept schemes read with SPARQL) is not offered: a scheme is reference data, and
 * migrateSchemeSources in core moves such lists to Reference data ▸ the scheme field. It is
 * shown only on a list that could not be moved, so that the list keeps working.
 */

const FORK_DOCS = 'https://github.com/Kurrawong/jena/blob/main/docs';
const WRYBILL_DOCS = 'https://github.com/recalcitrantsupplant/wrybill/blob/main/docs';

export interface SourceOption { kind: ValueSource['kind']; label: string; title: string; docs: string }

/** The menu, in order. */
export const SOURCE_MENU: SourceOption[] = [
  {
    kind: 'distinct', label: 'Instance data',
    title: 'The values of this field in the instance index, with their counts, from luc:facet',
    docs: `${FORK_DOCS}/02-sparql-api.md#lucfacet`,
  },
  {
    kind: 'ref', label: 'Reference data',
    title: 'Entities of the reference index, chosen by one of its fields, from luc:query on that index',
    docs: `${FORK_DOCS}/03-configuration.md#fields`,
  },
  {
    kind: 'query', label: 'SPARQL query',
    title: 'The ?value and ?label rows of a SELECT written here, run on the endpoint',
    docs: `${WRYBILL_DOCS}/sparql.md#search-form-value-sources`,
  },
];

/** The option for a list that still uses concept schemes, which could not be moved. */
export const LEGACY_SCHEMES: SourceOption = {
  kind: 'schemes', label: 'Concept schemes',
  title: 'The concepts of the ticked schemes, read with skos:inScheme over the endpoint. Kept for a list the reference index cannot serve',
  docs: `${WRYBILL_DOCS}/sparql.md#search-form-value-sources`,
};

/** The menu for a list whose source is `kind`: the three options, and the old one only when the list uses it. */
export const sourceMenu = (kind: ValueSource['kind'] | undefined): SourceOption[] =>
  kind === 'schemes' ? [...SOURCE_MENU, LEGACY_SCHEMES] : SOURCE_MENU;

/**
 * A reference-index field's tooltip: which index and which SHACL paths feed it, so a field such
 * as termType reads as "rdf:type of the reference index's entities". `compact` writes an IRI
 * as a prefixed name where it can.
 */
export function refFieldTitle(index: string, f: Pick<IndexField, 'name' | 'paths'>, compact: (iri: string) => string): string {
  const paths = f.paths.map(p => p.replace(/<([^>]+)>/g, (_, iri: string) => compact(iri)));
  return paths.length ? `Field ${f.name} of ${index}: ${paths.join(', ')}` : `Field ${f.name} of ${index}`;
}

/** Docs for a typeahead field: the edge-n-gram analyzer that indexes prefixes. */
export const TYPEAHEAD_DOCS = `${FORK_DOCS}/03-configuration.md#edge-n-gram-modes`;

/** Docs for a reference-index field: how a field is fed from a shape's paths. */
export const REF_FIELD_DOCS = `${FORK_DOCS}/03-configuration.md#paths`;

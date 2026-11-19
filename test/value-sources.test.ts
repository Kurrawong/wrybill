import { describe, expect, it } from 'vitest';
import { formFromJsonLd, formToJsonLd, migrateSchemeSources, schemeField, type SearchForm, type TextIndexConfig } from '@wrybill/core';
import { LEGACY_SCHEMES, SOURCE_MENU, refFieldTitle, sourceMenu } from '../packages/app/src/value-sources.ts';

/** Where a Jena-Lucene list's values come from, as the form designer offers it. */

const F = 'urn:jena:lucene:field#', SKOS = 'http://www.w3.org/2004/02/skos/core#', RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const field = (name: string, predicate: string) => ({ iri: F + name, name, type: 'KEYWORD', predicates: [predicate], paths: [`<${predicate}>`], facetable: true });
const reference = {
  iri: 'urn:ref', id: 'reference', targetClasses: [], nested: [], hierarchies: [],
  fields: [field('scheme', SKOS + 'inScheme'), field('termType', RDF + 'type'), { ...field('termLabelExact', SKOS + 'prefLabel'), paths: [`<${SKOS}prefLabel>`, `<http://www.w3.org/2000/01/rdf-schema#label>`] }],
} as unknown as TextIndexConfig;
const noScheme = { ...reference, fields: reference.fields.filter(f => f.name !== 'scheme') } as TextIndexConfig;

const form = (): SearchForm => ({
  index: 'instance', refIndex: 'reference',
  items: [
    { field: F + 'commodity', control: 'terms', source: { kind: 'schemes', schemes: ['http://example.org/commodities'] } },
    { field: F + 'status', control: 'terms', source: { kind: 'distinct' } },
    { field: F + 'operator', control: 'terms', source: { kind: 'ref', field: F + 'scheme', values: ['http://example.org/operators'] } },
  ],
});

describe('value source menu', () => {
  it('offers Instance data, Reference data and SPARQL query, in that order', () => {
    expect(SOURCE_MENU.map(o => [o.kind, o.label])).toEqual([['distinct', 'Instance data'], ['ref', 'Reference data'], ['query', 'SPARQL query']]);
    expect(sourceMenu('distinct')).toBe(SOURCE_MENU);
    expect(sourceMenu(undefined)).toBe(SOURCE_MENU);
  });

  it('shows concept schemes only on a list that still uses them', () => {
    expect(sourceMenu('schemes').map(o => o.label)).toEqual(['Instance data', 'Reference data', 'SPARQL query', 'Concept schemes']);
    expect(sourceMenu('schemes').at(-1)).toBe(LEGACY_SCHEMES);
  });

  it('says where each option\'s values come from, and links the docs that explain it', () => {
    for (const o of [...SOURCE_MENU, LEGACY_SCHEMES]) {
      expect(o.title.length).toBeGreaterThan(20);
      expect(o.docs).toMatch(/^https:\/\/github\.com\/.+#.+/);
    }
    // Index features link the fork's docs; what the designer does links wrybill's.
    expect(SOURCE_MENU[0].docs).toContain('Kurrawong/jena');
    expect(SOURCE_MENU[1].docs).toContain('Kurrawong/jena');
    expect(SOURCE_MENU[2].docs).toContain('wrybill');
  });

  it('names a reference field\'s index and the paths that feed it', () => {
    const compact = (iri: string) => iri.replace(SKOS, 'skos:').replace(RDF, 'rdf:').replace('http://www.w3.org/2000/01/rdf-schema#', 'rdfs:');
    expect(refFieldTitle('reference', reference.fields[1], compact)).toBe('Field termType of reference: rdf:type');
    expect(refFieldTitle('reference', reference.fields[2], compact)).toBe('Field termLabelExact of reference: skos:prefLabel, rdfs:label');
    expect(refFieldTitle('reference', { name: 'x', paths: [] }, compact)).toBe('Field x of reference');
  });
});

describe('moving concept-scheme lists to the reference index', () => {
  it('finds the reference field fed by skos:inScheme', () => {
    expect(schemeField(reference)).toBe(F + 'scheme');
    expect(schemeField(noScheme)).toBeUndefined();
    expect(schemeField(undefined)).toBeUndefined();
  });

  it('moves each concept-scheme list to Reference data on that field, with the same schemes', () => {
    const { form: out, moved, unmoved } = migrateSchemeSources(form(), reference);
    expect(moved).toEqual([F + 'commodity']);
    expect(unmoved).toEqual([]);
    expect(out.items[0].source).toEqual({ kind: 'ref', field: F + 'scheme', values: ['http://example.org/commodities'] });
    // Other sources are left alone.
    expect(out.items.slice(1)).toEqual(form().items.slice(1));
  });

  it('leaves a list on concept schemes, and reports it, when the reference index cannot serve it', () => {
    for (const ref of [noScheme, undefined]) {
      const { form: out, moved, unmoved } = migrateSchemeSources(form(), ref);
      expect(moved).toEqual([]);
      expect(unmoved).toEqual([F + 'commodity']);
      expect(out).toEqual(form());
    }
  });

  it('reads an old design that uses concept schemes, and moves it', () => {
    const old = formToJsonLd(form()) as Record<string, unknown>;
    expect(JSON.stringify(old)).toContain('wb:SchemeConcepts');
    const read = formFromJsonLd(JSON.parse(JSON.stringify(old)));
    expect(read.items[0].source).toEqual({ kind: 'schemes', schemes: ['http://example.org/commodities'] });
    const { form: out } = migrateSchemeSources(read, reference);
    expect(JSON.stringify(formToJsonLd(out))).not.toContain('wb:SchemeConcepts');
    expect(formFromJsonLd(formToJsonLd(out)).items[0].source).toEqual({ kind: 'ref', field: F + 'scheme', values: ['http://example.org/commodities'] });
  });

  it('keeps Instance data as wb:DistinctValues, so designs saved before the rename still read', () => {
    expect(JSON.stringify(formToJsonLd(form()))).toContain('wb:DistinctValues');
  });
});

import { readFileSync } from 'node:fs';
import { parseQuads } from '@wrybill/core/n3';
import {
  SHOWN_LIMIT, childOptions, controlsFor, hierarchyFor, holdsLabels, searchAlternatives, cqlFilter, dateEdges, fieldSpec, numericEdges, indexFromLucConfig, lookupQuery, lucConfigQuery, lucStatsQuery, callText, filterTree, labelMatches, QUERIES, hitsQuery, countedSideways, facetGroups, cursorPlan, luceneQueryTerms, facetQuery, coverageQuery, cardValuesQuery, refValuesQuery, schemeValuesQuery, boundsQuery, suggestQuery, parseLucStats, defaultForm, formFromJsonLd, formToJsonLd, parseFacetConfig, reconcileForm, serviceFor,
} from '@wrybill/core';
import { describe, expect, it } from 'vitest';

const F = 'urn:jena:lucene:field#';
const config = parseFacetConfig(readFileSync(new URL('../examples/jena-facet/config.ttl', import.meta.url), 'utf8'));

describe('parseFacetConfig', () => {
  it('reads both indexes of a service, in list order, with their selectors and classes', () => {
    const svc = config.services.find(s => s.name === 'samples')!;
    expect(svc.queryEndpoints).toEqual(['sparql']);
    expect(svc.indexes.map(i => i.id)).toEqual(['instances', 'vocab']);
    expect(svc.indexes[1].targetClasses).toEqual(['http://www.w3.org/2004/02/skos/core#Concept']);
  });

  it('reads field types, flags, edge-n-gram prefixes and plain paths', () => {
    const fields = Object.fromEntries(config.services[0].indexes.flatMap(i => i.fields).map(f => [f.name, f]));
    expect(fields.identifier).toMatchObject({ type: 'TEXT', prefix: 'value', predicates: ['https://example.org/samples/identifier'] });
    expect(fields.conceptLabelPrefix.prefix).toBe('word');
    expect(fields.rockType).toMatchObject({ type: 'KEYWORD', facetable: true, multiValued: true, stored: true });
    expect(fields.year).toMatchObject({ type: 'INT', sortable: true });
    // An alternative path is not a single predicate.
    expect(fields.conceptLabel.predicates).toEqual([]);
  });
});

describe('serviceFor', () => {
  it('matches the service named in the endpoint path', () => {
    expect(serviceFor(config, 'http://h:3030/samples/sparql')?.name).toBe('samples');
    // Only one service has indexes, so an unrelated path still finds it.
    expect(serviceFor(config, 'http://h/other/query')?.name).toBe('samples');
  });
});

describe('luc:stats', () => {
  const quads = parseQuads(readFileSync(new URL('./fixtures/luc-stats.ttl', import.meta.url), 'utf8'));

  it('quotes the selector as a literal', () => {
    expect(lucStatsQuery('a"b').params).toEqual({ tables: [{ vars: ['selector'], rows: [{ selector: { type: 'literal', value: 'a"b' } }] }] });
    expect(callText(lucStatsQuery('a"b'))).toContain('VALUES ?selector { "a\\"b" }');
  });

  it('reads the index figures from the subject with luc:entityCount, whatever its node', () => {
    expect(parseLucStats(quads)).toMatchObject({ entities: 300, documents: 420, deleted: 3, segments: 2, bytes: 81234 });
  });

  it('reads terms and tokens for text and keyword fields, and points for the rest', () => {
    const fields = parseLucStats(quads)!.fields;
    expect(fields.get(F + 'rockType')).toEqual({ documents: 300, terms: 12, tokens: 540 });
    expect(fields.get(F + 'year')).toEqual({ documents: 300, points: 300 });
    expect(fields.get(F + 'siteName')).toEqual({ documents: 0, terms: 0, tokens: 0 });
    expect(fields.size).toBe(4);
  });

  it('is undefined without an index subject', () => {
    expect(parseLucStats(quads.filter(q => !q.predicate.value.endsWith('entityCount')))).toBeUndefined();
  });
});

describe('luc:config', () => {
  // Captured from the jena-facet demo server's /mining/query with lucConfigQuery("default").
  const quads = parseQuads(readFileSync(new URL('./fixtures/luc-config-mining.ttl', import.meta.url), 'utf8'));

  it('quotes the selector as a literal', () => {
    expect(callText(lucConfigQuery('a"b'))).toContain('VALUES ?selector { "a\\"b" }');
  });

  it('reads the index, its shapes and its fields, with defaults for absent flags', () => {
    const ix = indexFromLucConfig(quads, 'default')!;
    expect(ix.id).toBe('default');
    expect(ix.targetClasses).toHaveLength(3);
    const fields = Object.fromEntries(ix.fields.map(f => [f.name, f]));
    expect(fields.identifier).toMatchObject({ type: 'TEXT', prefix: 'word', stored: false, multiValued: true, nested: false });
    expect(fields.commodity).toMatchObject({ type: 'KEYWORD', facetable: true, sortable: false, indexed: true });
    expect(fields.year).toMatchObject({ type: 'INT', facetable: true, sortable: true });
    expect(fields.title).toMatchObject({ defaultSearch: true, predicates: ['http://www.w3.org/2000/01/rdf-schema#label'] });
  });

  it('reads nested blocks, their fields and the full path to each value', () => {
    const inst = parseQuads(readFileSync(new URL('./fixtures/luc-config-mining-instance.ttl', import.meta.url), 'utf8'));
    const ix = indexFromLucConfig(inst, 'instance')!;
    const ids = ix.nested.find(b => b.joinPredicate === 'https://schema.org/identifier')!;
    expect(ids).toMatchObject({ name: 'identifier', fields: [F + 'identifierType', F + 'identifierValueExact', F + 'identifierValueText'] });
    const fields = Object.fromEntries(ix.fields.map(f => [f.name, f]));
    expect(fields.identifierType).toMatchObject({ nested: true, nestedIn: ids.id, paths: ['<https://schema.org/identifier>/<https://schema.org/propertyID>'] });
    // A sequence path becomes a SPARQL sequence.
    expect(fields.attributionRole.paths).toEqual(['<http://www.w3.org/ns/prov#qualifiedAttribution>/(<http://www.w3.org/ns/prov#hadRole>/<http://www.w3.org/2000/01/rdf-schema#label>)']);
  });

  it('reads an inverse join path as its predicate, marked inverse', () => {
    const ttl = `@prefix text: <http://jena.apache.org/text#> . @prefix idx: <urn:jena:lucene:index#> . @prefix sh: <http://www.w3.org/ns/shacl#> .
<urn:x:ix> a text:TextIndexShacl ; text:indexId "x" ; text:shapes ( <urn:x:S> ) .
<urn:x:f> idx:fieldName "n" ; idx:fieldType idx:IntField .
<urn:x:S> sh:targetClass <urn:x:C> ; idx:nested [ idx:joinPath [ sh:inversePath <urn:x:species> ] ; idx:property [ idx:field <urn:x:f> ; sh:path <urn:x:n> ] ] .`;
    const ix = indexFromLucConfig(parseQuads(ttl), 'x')!;
    expect(ix.nested[0]).toMatchObject({ id: '(^<urn:x:species>)', name: '^species', joinPredicate: 'urn:x:species', inverse: true });
  });

  it('reads facet hierarchies on shapes and nested blocks, and offers their next levels for nesting', () => {
    const inst = parseQuads(readFileSync(new URL('./fixtures/luc-config-mining-instance.ttl', import.meta.url), 'utf8'));
    const ix = indexFromLucConfig(inst, 'instance')!;
    expect(ix.hierarchies.map(h => h.dimension).sort()).toEqual(['identifierType_identifierValueExact', 'state_commodity']);
    expect(ix.hierarchies.find(h => h.dimension === 'identifierType_identifierValueExact')?.nestedIn).toBeDefined();
    expect(childOptions(ix, F + 'identifierType')).toEqual([F + 'identifierValueExact']);
    expect(childOptions(ix, F + 'attributionRole')).toEqual([]);
    expect(hierarchyFor(ix, F + 'state', F + 'commodity')?.dimension).toBe('state_commodity');
  });

  it('tells fields that hold labels from fields that hold the IRIs', () => {
    const inst = parseQuads(readFileSync(new URL('./fixtures/luc-config-mining-instance.ttl', import.meta.url), 'utf8'));
    const fields = Object.fromEntries(indexFromLucConfig(inst, 'instance')!.fields.map(f => [f.name, f]));
    expect(holdsLabels(fields.attributionRole)).toBe(true);
    expect(holdsLabels(fields.identifierType)).toBe(false);
    expect(holdsLabels(fields.commodity)).toBe(false);
  });

  it('starts a form with each nested block together and an exact twin of a prefix field hidden', () => {
    const inst = parseQuads(readFileSync(new URL('./fixtures/luc-config-mining-instance.ttl', import.meta.url), 'utf8'));
    const ix = indexFromLucConfig(inst, 'instance')!;
    const names = defaultForm(ix).items.map(i => i.field.replace(F, ''));
    const at = names.indexOf('identifierType');
    expect(names.slice(at - 1, at + 2).sort()).toEqual(['identifierType', 'identifierValueExact', 'identifierValueText']);
  });

  it('finds an index by its selector among several, and nothing when absent', () => {
    const several = parseQuads(readFileSync(new URL('../examples/jena-facet/config.ttl', import.meta.url), 'utf8'));
    expect(indexFromLucConfig(several, 'vocab')?.targetClasses).toEqual(['http://www.w3.org/2004/02/skos/core#Concept']);
    expect(indexFromLucConfig([], 'default')).toBeUndefined();
  });
});

describe('search forms', () => {
  const index = config.services[0].indexes[0];

  it('starts with prefix fields, then term lists, then ranges; default-search text is the main box', () => {
    const form = defaultForm(index, 'vocab');
    expect(form.items.map(i => [i.field.replace(F, ''), i.control, i.source?.kind])).toEqual([
      ['identifier', 'text', undefined],
      ['landCover', 'terms', 'distinct'],
      ['rockType', 'terms', 'distinct'],
      ['site', 'terms', 'distinct'],
      ['sampledOn', 'range', undefined],
      ['year', 'range', undefined],
      ['siteName', 'text', undefined],
    ]);
  });

  it('shows only prefix fields when an index has more than SHOWN_LIMIT candidates', () => {
    const wide = { ...index, fields: Array.from({ length: SHOWN_LIMIT + 1 }, (_, i) => ({ ...index.fields.find(f => f.name === 'site')!, iri: `${F}k${i}`, name: `k${i}` })).concat(index.fields.find(f => f.name === 'identifier')!) };
    const shown = defaultForm(wide).items.filter(i => !i.hidden).map(i => i.field);
    expect(shown).toEqual([F + 'identifier']);
  });

  it('round-trips through JSON-LD, ordering by sh:order rather than array position', () => {
    const form = defaultForm(index, 'vocab');
    form.items[1] = { ...form.items[1], name: 'Land cover', source: { kind: 'ref', field: F + 'scheme', values: ['https://example.org/def/land-cover'], prefixField: F + 'conceptLabelPrefix' } };
    form.items[2] = { ...form.items[2], source: { kind: 'schemes', schemes: ['https://example.org/def/rock-types'] } };
    form.items[3] = { ...form.items[3], control: 'lookup', source: { kind: 'ref', field: '', values: [] } };
    form.items[2] = { ...form.items[2], showZero: true, collapsed: true };
    const json = formToJsonLd(form) as { property: object[] };
    json.property.reverse();
    expect(formFromJsonLd(JSON.parse(JSON.stringify(json)))).toEqual(form);
  });

  it('drops items for fields the index no longer has and appends new fields hidden', () => {
    const form = { index: 'instances', items: [{ field: F + 'gone', control: 'text' as const }, { field: F + 'year', control: 'range' as const }] };
    const out = reconcileForm(form, index);
    expect(out.items[0].field).toBe(F + 'year');
    expect(out.items.slice(1).every(i => i.hidden)).toBe(true);
    expect(out.items.some(i => i.field === F + 'gone')).toBe(false);
  });
});

describe('lookups', () => {
  const fields = Object.fromEntries(config.services[0].indexes[0].fields.map(f => [f.name, f]));

  it('are offered for keyword fields only', () => {
    expect(controlsFor(fields.rockType)).toEqual(['terms', 'lookup', 'text']);
    expect(controlsFor(fields.identifier)).toEqual(['text']);
    expect(controlsFor(fields.year)).toEqual(['range']);
  });

  it('search the reference index with the typed text, within a scope when one is set', () => {
    const scoped = callText(lookupQuery('vocab', { kind: 'ref', field: F + 'scheme', values: ['https://example.org/def/rock-types'] }, 'granite', 100));
    expect(scoped).toContain('VALUES ?index { "vocab" }');
    expect(scoped).toContain('VALUES ?text { "granite" }');
    expect(scoped).toContain('VALUES ?filter { "{\\"op\\":\\"in\\"');
    expect(scoped).toContain('VALUES ?limit { "100"^^<http://www.w3.org/2001/XMLSchema#integer> }');
    // A scope with no field, or no values, filters nothing.
    expect(callText(lookupQuery('vocab', { kind: 'ref', field: '', values: [] }, 'granite', 100))).toContain('VALUES ?filter { "" }');
  });
});

describe('nested lists', () => {
  const levels = [F + 'region', F + 'subregion', F + 'country'];
  it('match a ticked path with = on each of its levels, or-ed with ticked top values', () => {
    const c = { field: F + 'region', control: 'tree' as const, levels, values: ['Africa'], paths: [['Oceania', 'ANZ'], ['Oceania', 'ANZ', 'AU']] };
    const eq = (i: number, v: string) => ({ op: '=', args: [{ property: levels[i] }, v] });
    expect(JSON.parse(cqlFilter([c]))).toEqual({ op: 'or', args: [
      { op: 'in', args: [{ property: F + 'region' }, ['Africa']] },
      { op: 'and', args: [eq(0, 'Oceania'), eq(1, 'ANZ')] },
      { op: 'and', args: [eq(0, 'Oceania'), eq(1, 'ANZ'), eq(2, 'AU')] },
    ] });
    expect(JSON.parse(cqlFilter([{ ...c, values: [], paths: [['Oceania', 'ANZ', 'AU']] }]))).toEqual({ op: 'and', args: [eq(0, 'Oceania'), eq(1, 'ANZ'), eq(2, 'AU')] });
    expect(cqlFilter([{ ...c, values: [], paths: [] }])).toBe('');
  });
});

describe('labelMatches', () => {
  const rows = ['Australia and New Zealand', 'Australia', 'Austria', 'Oceania'];
  it('finds labels by word prefix and, from five letters, one typo', () => {
    expect(labelMatches(rows, r => r, 'austral').sort()).toEqual(['Australia', 'Australia and New Zealand']);
    expect(labelMatches(rows, r => r, 'oceana')).toEqual(['Oceania']);
    expect(labelMatches(rows, r => r, 'zeal')).toEqual(['Australia and New Zealand']);
    expect(labelMatches(rows, r => r, '  ')).toEqual(rows);
  });
});

describe('filterTree', () => {
  const leaf = (label: string) => ({ label, children: [] });
  const au = leaf('Australia'), nz = leaf('New Zealand'), anz = { label: 'Australia and New Zealand', children: [au, nz] };
  const mel = { label: 'Melanesia', children: [leaf('Fiji')] };
  const oceania = { label: 'Oceania', children: [anz, mel] };
  const at = leaf('Austria'), europe = { label: 'Europe', children: [{ label: 'Western Europe', children: [at] }] };
  const roots = [oceania, europe];
  it('keeps matches and their ancestors, and opens the ancestors', () => {
    const r = filterTree(roots, 'australia', () => false);
    expect([...r.shown].map(n => n.label).sort()).toEqual(['Australia', 'Australia and New Zealand', 'Oceania']);
    expect([...r.open].map(n => n.label).sort()).toEqual(['Australia and New Zealand', 'Oceania']);
  });
  it('keeps the nodes `keep` names, such as ticked ones, whatever the text', () => {
    const r = filterTree(roots, 'fiji', n => n === at);
    expect([...r.shown].map(n => n.label).sort()).toEqual(['Austria', 'Europe', 'Fiji', 'Melanesia', 'Oceania', 'Western Europe']);
  });
  it('shows every node for blank text and opens only towards kept ones', () => {
    const r = filterTree(roots, ' ', n => n === au);
    expect(r.shown.size).toBe(9);
    expect([...r.open].map(n => n.label).sort()).toEqual(['Australia and New Zealand', 'Oceania']);
  });
});

describe('cqlFilter', () => {
  it('is empty with nothing set, one clause alone, several under and', () => {
    expect(cqlFilter([{ field: F + 'site', control: 'terms', values: [] }])).toBe('');
    expect(JSON.parse(cqlFilter([{ field: F + 'year', control: 'range', from: 2000 }]))).toEqual({ op: '>=', args: [{ property: F + 'year' }, 2000] });
    expect(JSON.parse(cqlFilter([
      { field: F + 'identifier', control: 'text', text: ' smp-01 ', type: 'TEXT' },
      { field: F + 'site', control: 'text', text: 'Pilbara', type: 'KEYWORD' },
      { field: F + 'year', control: 'range', from: 2000, to: 2010 },
    ]))).toEqual({ op: 'and', args: [
      { op: 'text_query', args: [{ property: F + 'identifier' }, 'smp-01'] },
      { op: '=', args: [{ property: F + 'site' }, 'Pilbara'] },
      { op: 'between', args: [{ property: F + 'year' }, 2000, 2010] },
    ] });
  });
});

describe('histogram buckets', () => {
  it('uses round numeric steps that cover the bounds', () => {
    expect(numericEdges(1975, 2024, true)).toEqual([1975, 1980, 1985, 1990, 1995, 2000, 2005, 2010, 2015, 2020, 2025]);
    expect(numericEdges(0.13, 0.91, false)).toEqual([0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95]);
    // An integer field never gets fractional steps.
    expect(numericEdges(3, 7, true)).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('uses calendar decades, years or months for dates, by span', () => {
    expect(dateEdges('1975-03-18', '2024-11-13')).toEqual({ unit: 'decade', edges: ['1970-01-01', '1980-01-01', '1990-01-01', '2000-01-01', '2010-01-01', '2020-01-01', '2030-01-01'] });
    expect(dateEdges('2019-05-01', '2024-02-01').unit).toBe('year');
    expect(dateEdges('2023-11-20', '2024-02-03')).toEqual({ unit: 'month', edges: ['2023-11-01', '2023-12-01', '2024-01-01', '2024-02-01', '2024-03-01'] });
  });
});

describe('search box fields and cards', () => {
  it('searches the default fields unless fields are chosen', () => {
    expect(fieldSpec({})).toBe('default');
    expect(fieldSpec({ searchFields: [] })).toBe('default');
    expect(fieldSpec({ searchFields: [F + 'siteName'] })).toBe(`["${F}siteName"]`);
  });

  it('offer non-default text fields as alternatives unless a list is saved, and save an empty list', () => {
    const ix = config.services[0].indexes[0];
    expect(searchAlternatives({ index: 'instances', items: [] }, ix).map(f => f.name)).toEqual(['identifier', 'siteName']);
    expect(searchAlternatives({ index: 'instances', items: [], searchAlternatives: [F + 'siteName'] }, ix).map(f => f.name)).toEqual(['siteName']);
    const none = { index: 'instances', items: [], searchAlternatives: [] };
    expect(formFromJsonLd(JSON.parse(JSON.stringify(formToJsonLd(none))))).toEqual(none);
  });

  it('round-trip through JSON-LD, card properties as an ordered list', () => {
    const form = { index: 'instances', items: [], card: { properties: ['https://ex.org/b', 'https://ex.org/a'], matches: true }, searchFields: [F + 'siteName'] };
    const json = formToJsonLd(form) as Record<string, unknown>;
    expect(json['@context']).toMatchObject({ cardProperty: { '@container': '@list' } });
    expect(formFromJsonLd(JSON.parse(JSON.stringify(json)))).toEqual(form);
  });

  it('save a two-step card property as a list of its IRIs, as a SHACL sequence path is', () => {
    const geo = 'http://www.opengis.net/ont/geosparql#';
    const form = { index: 'instances', items: [], card: { properties: ['https://ex.org/b', `${geo}hasGeometry ${geo}asWKT`], matches: false } };
    const json = formToJsonLd(form) as { card: { cardProperty: unknown[] } };
    expect(json.card.cardProperty).toEqual(['https://ex.org/b', [`${geo}hasGeometry`, `${geo}asWKT`]]);
    expect(formFromJsonLd(JSON.parse(JSON.stringify(json)))).toEqual(form);
  });
});

describe('Lucene queries', () => {
  const field = { iri: F + 'year', name: 'year', paths: ['<https://example.org/year>'], stored: true } as never;
  const calls = {
    hits: hitsQuery({ index: 'i', text: 'brolga', filter: '', limit: 5, offset: 0 }),
    matches: hitsQuery({ index: 'i', text: 'brolga', filter: '', limit: 5, offset: 0, matches: true }),
    after: hitsQuery({ index: 'i', text: 'brolga', filter: '', limit: 5, offset: 0, after: '*' }),
    matchesAfter: hitsQuery({ index: 'i', text: 'brolga', filter: '', limit: 5, offset: 0, matches: true, after: 'AbC' }),
    facets: facetQuery('i', 'brolga', '', [F + 'year']),
    facetsMode: facetQuery('i', 'brolga', '', [F + 'year'], 0, 'default', 'sideways'),
    coverage: coverageQuery('i', 10),
    cards: cardValuesQuery(['https://example.org/a'], ['https://example.org/p']),
    ref: refValuesQuery('r', { kind: 'ref', field: F + 'scheme', values: ['s'] }, '', 10),
    lookup: lookupQuery('r', undefined, 'x', 10),
    schemes: schemeValuesQuery(['https://example.org/s'], 10),
    config: lucConfigQuery('i'),
    stats: lucStatsQuery('i'),
  };

  it('are named queries whose stored text holds no values', () => {
    for (const c of Object.values(calls)) {
      expect('name' in c).toBe(true);
      const text = QUERIES[(c as { name: keyof typeof QUERIES }).name];
      expect(text).not.toMatch(/brolga|example\.org/);
      for (const v of text.matchAll(/VALUES\s+[^{]*\{([^}]*)\}/g)) expect(v[1].trim()).toMatch(/^(UNDEF|\(\s*(UNDEF\s*)+\))$/);
    }
  });

  it('write only the field paths into the text of the queries that read them', () => {
    const bounds = boundsQuery('i', field);
    const suggest = suggestQuery({ index: 'i', field, typed: 'br', text: 'brolga', filter: '', limit: 5 });
    for (const c of [bounds, suggest]) {
      expect('text' in c && c.text).toContain('<https://example.org/year>');
      expect('text' in c && c.text).not.toMatch(/brolga|"i"|"br"/);
    }
    expect(callText(bounds)).toContain('VALUES (?end ?sort) { ("min" "{\\"field\\":');
  });

  it('read the bounds of a field only inside nested blocks from the data, not by a luc:query sort', () => {
    const c = boundsQuery('i', { ...(field as object), nested: true, paths: ['(^<https://example.org/species>)/<https://example.org/month>'] } as never);
    const text = callText(c);
    expect(text).toContain('MIN(?v)');
    expect(text).toContain('?entity (^<https://example.org/species>)/<https://example.org/month> ?v');
    expect(text).not.toContain('luc:query');
  });
});

describe('cursor paging', () => {
  it('uses the cursor-paged hits queries only when given a cursor', () => {
    const plain = hitsQuery({ index: 'i', text: 't', filter: '', limit: 5, offset: 0 });
    const first = hitsQuery({ index: 'i', text: 't', filter: '', limit: 5, offset: 0, after: '*' });
    const next = hitsQuery({ index: 'i', text: 't', filter: '', limit: 5, offset: 10, matches: true, after: 'AbC' });
    expect('name' in plain && plain.name).toBe('wrybill-lucene-hits');
    expect('name' in first && first.name).toBe('wrybill-lucene-hits-after');
    expect('name' in next && next.name).toBe('wrybill-lucene-hits-matches-after');
    expect(callText(plain)).not.toContain('?after');
    expect(callText(first)).toMatch(/VALUES \?after \{ "\*" \}/);
    expect(callText(next)).toMatch(/VALUES \?after \{ "AbC" \}/);
    expect(callText(next)).toContain('VALUES ?offset { "10"^^<http://www.w3.org/2001/XMLSchema#integer> }');
    for (const name of ['wrybill-lucene-hits-after', 'wrybill-lucene-hits-matches-after'] as const)
      expect(QUERIES[name]).toContain('(?hit ?entity ?score ?totalHits ?rank ?cursor) luc:query (?index ?fields ?text ?filter ?sort ?limit ?offset ?after)');
  });

  it('starts from "*" until a cursor is known', () => {
    expect(cursorPlan(new Map(), 0, 10)).toEqual({ after: '*', offset: 0 });
    expect(cursorPlan(new Map(), 3, 10)).toEqual({ after: '*', offset: 30 });
  });

  it('continues after the nearest earlier page, skipping the pages between', () => {
    const cursors = new Map([[0, 'c0'], [1, 'c1'], [4, 'c4']]);
    expect(cursorPlan(cursors, 2, 10)).toEqual({ after: 'c1', offset: 0 });
    expect(cursorPlan(cursors, 4, 10)).toEqual({ after: 'c1', offset: 20 });
    expect(cursorPlan(cursors, 5, 10)).toEqual({ after: 'c4', offset: 0 });
    // Going back to an earlier page uses the cursors before it, never its own or later ones.
    expect(cursorPlan(cursors, 1, 10)).toEqual({ after: 'c0', offset: 0 });
    expect(cursorPlan(cursors, 0, 10)).toEqual({ after: '*', offset: 0 });
  });
});

describe('luceneQueryTerms', () => {
  it('keeps the words of a query string, lower-cased, without its syntax', () => {
    expect(luceneQueryTerms('Copper')).toEqual(['copper']);
    expect(luceneQueryTerms('title:"gold mine" AND -coal')).toEqual(['gold', 'mine', 'coal']);
    expect(luceneQueryTerms('(lead OR zinc)^2 cooper~1 gol*')).toEqual(['lead', 'zinc', 'cooper', 'gol']);
    expect(luceneQueryTerms('year:[1990 TO 2000] +nickel')).toEqual(['1990', '2000', 'nickel']);
  });

  it('gives nothing for match-all, single letters or empty text', () => {
    expect(luceneQueryTerms('*')).toEqual([]);
    expect(luceneQueryTerms('a ? *:*')).toEqual([]);
    expect(luceneQueryTerms('')).toEqual([]);
  });
});

describe('facet groups', () => {
  // A stand-in for the search's filter: the fields whose clauses it keeps.
  const selected = ['type', 'status', 'year', 'state', 'block'];
  const without = (skip?: string) => selected.filter(f => f !== skip).join('+');
  const list = (field: string, sel: boolean, sideways = true, request: string | { field: string; ranges: number[] } = field) => ({ item: field, field, request, selected: sel, sideways });
  const type = list('type', true), status = list('status', true), operator = list('operator', false);
  const year = list('year', true, true, { field: 'year', ranges: [1980, 2000, 2020] });

  it('counts flat and range lists in one call when the endpoint counts sideways', () => {
    const groups = facetGroups([type, status, operator, year], without, true);
    expect(groups).toEqual([{ filter: 'type+status+year+state+block', fields: ['type', 'status', 'operator', { field: 'year', ranges: [1980, 2000, 2020] }], items: ['type', 'status', 'operator', 'year'] }]);
  });

  it('gives a selected hierarchy or nested list a call of its own, without its own clauses', () => {
    const state = list('state', true, false, 'state_commodity'), block = list('block', true, false), idle = list('commodity', false, false);
    const groups = facetGroups([type, state, year, block, idle], without, true);
    expect(groups.map(g => [g.filter, g.own ?? '', g.items])).toEqual([
      ['type+status+year+state+block', '', ['type', 'year', 'commodity']],
      ['type+status+year+block', 'state', ['state']],
      ['type+status+year+state', 'block', ['block']],
    ]);
  });

  it('gives every selected list a call of its own when the endpoint does not count sideways', () => {
    const groups = facetGroups([type, status, operator, year], without, false);
    expect(groups.map(g => [g.filter, g.own ?? ''])).toEqual([
      ['status+year+state+block', 'type'],
      ['type+year+state+block', 'status'],
      ['type+status+year+state+block', ''],
      ['type+status+state+block', 'year'],
    ]);
  });

  it('asks luc:facet to count sideways only when told to', () => {
    const plain = facetQuery('i', '', '', [F + 'year']), mode = facetQuery('i', '', '', [F + 'year'], 0, 'default', 'sideways');
    expect('name' in plain && plain.name).toBe('wrybill-lucene-facets');
    expect('name' in mode && mode.name).toBe('wrybill-lucene-facets-mode');
    expect(callText(mode)).toMatch(/VALUES \?countMode \{ "sideways" \}/);
    expect(QUERIES['wrybill-lucene-facets-mode']).toContain('luc:facet (?index ?fields ?text ?facets ?filter ?maxValues 0 ?countMode)');
  });

  it('knows which fields luc:facet counts sideways', () => {
    const ix = {
      iri: 'urn:i', id: 'i', targetClasses: [], nested: [],
      fields: [{ iri: F + 'type' }, { iri: F + 'state' }, { iri: F + 'commodity' }, { iri: F + 'agent', nestedIn: 'urn:block' }],
      hierarchies: [{ dimension: 'state_commodity', levels: [F + 'state', F + 'commodity'] }],
    } as unknown as Parameters<typeof countedSideways>[0];
    expect(countedSideways(ix, F + 'type')).toBe(true);
    expect(countedSideways(ix, F + 'state')).toBe(false);
    expect(countedSideways(ix, F + 'commodity')).toBe(false);
    expect(countedSideways(ix, F + 'agent')).toBe(false);
  });
});

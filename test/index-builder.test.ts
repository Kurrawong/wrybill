import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseQuads } from '../packages/core/src/n3.ts';
import type { ExportBundle } from '../packages/core/src/sparql/bundle.ts';
import { CONFIG_BASE, SKOLEM, notEditable, skolemize } from '../packages/core/src/indexconfig/roundtrip.ts';
import { readProfile, suggestField, fieldNameFor, EDGE_NGRAM } from '../packages/core/src/indexconfig/profile.ts';
import type { Quad, Term } from '../packages/core/src/term.ts';
import {
  addNested, bindAlternatives, bindNested, putHierarchy, removeHierarchy, removeNested, unbindNested,
  bind, createIndex, definition, fieldOfSameKind, ensureReferenceIndex, exportConfig, indexesOf, referenceFields, fieldIri, importConfig, indexClass, newBuilder, skipClass, specFrom, unbind, rebind,
} from '../packages/app/src/index-builder-model.ts';
import { readDefinitions } from '../packages/app/src/definition-rows.ts';

const bundle = JSON.parse(readFileSync(new URL('./fixtures/index-config.bundle.json', import.meta.url), 'utf8')) as ExportBundle;
const forkConfig = readFileSync(new URL('./fixtures/fork-docs-config.ttl', import.meta.url), 'utf8');
const EX = 'http://example.org/';
const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label';

/** Whether two graphs are isomorphic: blank nodes are coloured by their neighbourhoods until stable, then the triples compared. */
function isomorphic(a: Quad[], b: Quad[]): boolean {
  const canon = (qs: Quad[]) => {
    const tk = (t: Term) => (t.termType === 'Literal' ? `"${t.value}"@${t.language}^^${t.datatype?.value}` : t.value);
    let colour = new Map<string, string>();
    for (const q of qs) for (const t of [q.subject, q.object]) if (t.termType === 'BlankNode') colour.set(t.value, '_');
    const c = (t: Term) => (t.termType === 'BlankNode' ? `_:${colour.get(t.value)}` : tk(t));
    for (let i = 0; i < 8; i++) {
      const next = new Map<string, string>();
      for (const id of colour.keys()) {
        const sig = qs.flatMap(q => [
          q.subject.termType === 'BlankNode' && q.subject.value === id ? `>${q.predicate.value} ${c(q.object)}` : '',
          q.object.termType === 'BlankNode' && q.object.value === id ? `<${q.predicate.value} ${c(q.subject)}` : '',
        ]).filter(Boolean).sort().join('|');
        next.set(id, String(hash(sig)));
      }
      colour = next;
    }
    return qs.map(q => `${c(q.subject)} ${q.predicate.value} ${c(q.object)}`).sort();
  };
  const x = canon(a), y = canon(b);
  return x.length === y.length && x.every((t, i) => t === y[i]);
}
const hash = (s: string) => { let h = 0; for (const ch of s) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0; return h; };

describe('index builder round trip', () => {
  it('imports the fork docs configuration and exports an isomorphic graph', async () => {
    const b = await newBuilder(bundle);
    await importConfig(b, forkConfig);
    const out = await exportConfig(b);
    expect(out).toContain('@prefix : <#> .');
    expect(out).not.toContain(SKOLEM);
    expect(out).not.toContain(CONFIG_BASE);
    expect(isomorphic(parseQuads(out, CONFIG_BASE), parseQuads(forkConfig, CONFIG_BASE))).toBe(true);
  });

  it('names the blank shape, field and nested block and nothing else', () => {
    const quads = parseQuads(forkConfig, CONFIG_BASE);
    const sk = skolemize(quads);
    const named = new Set(sk.flatMap(q => [q.subject, q.object]).filter(t => t.value.startsWith(SKOLEM)).map(t => t.value));
    // The shape, the field and the nested block.
    expect(named.size).toBe(3);
    expect(sk.filter(q => q.subject.termType === 'BlankNode').length).toBe(quads.filter(q => q.subject.termType === 'BlankNode').length - 8);
  });

  it('lists what the builder does not edit, by the resource it belongs to', () => {
    const quads = skolemize(parseQuads(forkConfig, CONFIG_BASE));
    const ne = notEditable(quads).map(n => `${n.owner.replace(CONFIG_BASE, '').replace('urn:jena:lucene:field#', 'field:')} ${n.predicate.replace(/^.*[#/]/, '')}`).sort();
    expect(ne).toEqual([
      '#index maxFacetHits',
      'field:identifierValueText maxGram',
      'field:identifierValueText tokenized',
    ]);
  });

  it('reads a shape declared a sh:NodeShape as editable', () => {
    const birds = readFileSync(new URL('./fixtures/birds-config.ttl', import.meta.url), 'utf8');
    const ne = notEditable(skolemize(parseQuads(birds, CONFIG_BASE))).map(n => `${n.owner.replace(/^.*[#/]/, '')} ${n.predicate.replace(/^.*[#/]/, '')}`);
    expect(ne.filter(n => n.endsWith(' type'))).toEqual([]);
  });

  it('reads the birds configuration as editable: alternative paths, hierarchies and a nested block', () => {
    const birds = readFileSync(new URL('./fixtures/birds-config.ttl', import.meta.url), 'utf8');
    const ne = notEditable(skolemize(parseQuads(birds, CONFIG_BASE))).map(n => `${n.owner.replace(/^.*[#/]/, '')} ${n.predicate.replace(/^.*[#/]/, '')}`);
    // Only index and analyzer settings remain; every shape is editable.
    expect(ne.sort()).toEqual(['birds exposeConfig', 'labelPrefix tokenized', 'sightingNotePrefix tokenized', 'vocab exposeConfig']);
  });

  it('reads alternative paths, hierarchies and nested blocks into the definition', async () => {
    const birds = readFileSync(new URL('./fixtures/birds-config.ttl', import.meta.url), 'utf8');
    const b = await newBuilder(bundle);
    await importConfig(b, birds);
    const d = (await definition(b))!;
    const B = 'https://example.org/birds/def/', F = 'https://example.org/birds/index/field#', SK = 'http://www.w3.org/2004/02/skos/core#';
    const species = d.shapes.find(s => s.targetClasses.includes(`${B}Species`))!;
    expect(species.occurrences.find(o => o.field === `${F}label`)?.alternatives).toEqual([`${SK}prefLabel`, `${SK}altLabel`, `${SK}hiddenLabel`]);
    expect(species.hierarchies).toEqual([{ dimension: 'https://example.org/birds/index/dimension#taxonomy', levels: [`${F}order`, `${F}family`, `${F}genus`] }]);
    const banded = d.shapes.find(s => s.targetClasses.includes(`${B}BandedBird`))!;
    expect(banded.nested).toHaveLength(1);
    const n = banded.nested[0];
    expect(n.iri.startsWith(SKOLEM)).toBe(true);
    expect(n.joinPath).toEqual([{ iri: `${B}bird`, inverse: true }]);
    expect(n.occurrences.map(o => o.field)).toContain(`${F}sightingCountry`);
    expect(n.occurrences.find(o => o.field === `${F}sightingCountry`)?.path.map(s => s.iri)).toEqual([`${B}site`, `${B}country`]);
    expect(n.hierarchies).toEqual([{ levels: [`${F}sightingRegion`, `${F}sightingSubregion`, `${F}sightingCountry`] }]);
    expect(d.fields.some(f => f.iri === `${F}sightingNote`)).toBe(true);
  });

  it('edits alternative paths, hierarchies and nested blocks through the library', async () => {
    const birds = readFileSync(new URL('./fixtures/birds-config.ttl', import.meta.url), 'utf8');
    const b = await newBuilder(bundle);
    await importConfig(b, birds);
    const B = 'https://example.org/birds/def/', F = 'https://example.org/birds/index/field#', SK = 'http://www.w3.org/2004/02/skos/core#';
    let d = (await definition(b))!;
    const genus = d.shapes.find(s => s.targetClasses.includes(`${B}Species`))!.iri;
    const banded = d.shapes.find(s => s.targetClasses.includes(`${B}BandedBird`))!;
    // A hierarchy is removed and put back unnamed; an alternative path is added.
    await removeHierarchy(b, genus, 'https://example.org/birds/index/dimension#taxonomy');
    await putHierarchy(b, genus, [`${F}family`, `${F}genus`]);
    await bindAlternatives(b, genus, `${F}text`, [`${SK}definition`, `${SK}scopeNote`]);
    // The nested block loses a field, then goes; a new one is added with a field.
    await unbindNested(b, banded.nested[0].iri, `${F}sightingNote`);
    d = (await definition(b))!;
    expect(d.shapes.find(s => s.iri === genus)!.hierarchies).toEqual([{ levels: [`${F}family`, `${F}genus`] }]);
    expect(d.shapes.find(s => s.iri === genus)!.occurrences.some(o => o.alternatives?.includes(`${SK}scopeNote`))).toBe(true);
    expect(d.shapes.find(s => s.iri === banded.iri)!.nested[0].occurrences.some(o => o.field === `${F}sightingNote`)).toBe(false);
    await removeNested(b, banded.nested[0].iri);
    const added = await addNested(b, banded.iri, [{ iri: `${B}bird`, inverse: true }]);
    await bindNested(b, added, [{ iri: `${B}date`, inverse: false }], `${F}sightingDate`);
    d = (await definition(b))!;
    const nested = d.shapes.find(s => s.iri === banded.iri)!.nested;
    expect(nested).toHaveLength(1);
    expect(nested[0].occurrences).toEqual([{ field: `${F}sightingDate`, path: [{ iri: `${B}date`, inverse: false }], self: false }]);
    const out = await exportConfig(b);
    expect(out).toContain('idx:nested');
    expect(out).toContain('sh:alternativePath');
  });

  it('reads an imported definition with its blank shape and field named', async () => {
    const b = await newBuilder(bundle);
    await importConfig(b, forkConfig);
    const d = (await definition(b))!;
    expect(d.shapes.map(s => s.targetClasses[0])).toEqual([`${EX}Book`, `${EX}Borehole`, `${EX}Report`]);
    expect(d.fields.find(f => f.name === 'reportTitle')?.iri.startsWith(SKOLEM)).toBe(true);
  });

  it('keeps edits to an imported configuration through export, and the wrapper verbatim', async () => {
    const b = await newBuilder(bundle);
    await importConfig(b, forkConfig);
    const d = (await definition(b))!;
    const book = d.shapes[0].iri;
    await bind(b, book, [{ iri: `${EX}year`, inverse: false }], fieldIri('year'), { name: 'year', type: 'LongField', sortable: true });
    const out = await exportConfig(b);
    expect(out).toContain('fuseki:name "books"');
    expect(out).toMatch(/idx:field field:year/);
    expect(await b.store.check()).toEqual([]);
  });
});

describe('index builder edits', () => {
  it('builds two shapes with three fields that pass the checks', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'Mining' });
    expect(index).toBe('urn:index:mining');
    const site = await indexClass(b, index, `${EX}Site`);
    const report = await indexClass(b, index, `${EX}MiningReport`);
    await bind(b, site, [{ iri: RDFS_LABEL, inverse: false }], fieldIri('label'), { name: 'label', type: 'TextField' });
    await bind(b, report, [{ iri: RDFS_LABEL, inverse: false }], fieldIri('label'));
    await bind(b, site, [{ iri: `${EX}commodity`, inverse: false }], fieldIri('commodity'), { name: 'commodity', type: 'KeywordField', facetable: true });
    await bind(b, report, [{ iri: `${EX}site`, inverse: false }, { iri: `${EX}state`, inverse: false }], fieldIri('siteState'), { name: 'siteState', type: 'KeywordField', facetable: true });
    expect(await b.store.check()).toEqual([]);
    const d = (await definition(b))!;
    expect(d.shapes).toHaveLength(2);
    expect(d.fields.map(f => f.name)).toEqual(['commodity', 'label', 'siteState']);
    const out = await exportConfig(b);
    expect(out).toContain('tdb2:location "/fuseki/run/databases/mining/tdb2"');
    expect(out).toContain('text:directory "/fuseki/run/databases/mining/lucene"');
    expect(out).toMatch(/sh:path \( <http:\/\/example\.org\/site> <http:\/\/example\.org\/state> \)/);
    expect(isomorphic(parseQuads(out, CONFIG_BASE), await b.store.quads())).toBe(true);
  });

  it('moves one path to an existing field, keeps the shape\'s other paths on the old field, and drops a field nothing uses', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'Mining' });
    const site = await indexClass(b, index, `${EX}Site`);
    const prefLabel = [{ iri: `${EX}prefLabel`, inverse: false }];
    await bind(b, site, [{ iri: RDFS_LABEL, inverse: false }], fieldIri('label'), { name: 'label', type: 'TextField' });
    await bind(b, site, prefLabel, fieldIri('prefLabel'), { name: 'prefLabel', type: 'KeywordField' });
    await bind(b, site, [{ iri: `${EX}altLabel`, inverse: false }], fieldIri('prefLabel'));
    await rebind(b, site, prefLabel, fieldIri('prefLabel'), fieldIri('label'));
    let def = (await definition(b))!;
    const fed = (f: string) => def.shapes[0].occurrences.filter(o => o.field === fieldIri(f)).map(o => o.path[0].iri).sort();
    expect(fed('label')).toEqual([`${EX}prefLabel`, RDFS_LABEL].sort());
    expect(fed('prefLabel')).toEqual([`${EX}altLabel`]);
    await rebind(b, site, [{ iri: `${EX}altLabel`, inverse: false }], fieldIri('prefLabel'), fieldIri('label'));
    def = (await definition(b))!;
    expect(def.fields.map(f => f.name)).toEqual(['label']);
    expect(fed('label')).toHaveLength(3);
  });

  it('moves a path to a new field it creates', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'Mining' });
    const site = await indexClass(b, index, `${EX}Site`);
    const path = [{ iri: RDFS_LABEL, inverse: false }];
    await bind(b, site, path, fieldIri('label'), { name: 'label', type: 'TextField' });
    await rebind(b, site, path, fieldIri('label'), fieldIri('name'), { name: 'name', type: 'KeywordField' });
    const def = (await definition(b))!;
    expect(def.fields.map(f => [f.name, f.type])).toEqual([['name', 'KeywordField']]);
    expect(def.shapes[0].occurrences.map(o => o.field)).toEqual([fieldIri('name')]);
  });

  it('unbinds, removes an unused field, and skips a class', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'Mining' });
    const site = await indexClass(b, index, `${EX}Site`);
    await bind(b, site, [{ iri: RDFS_LABEL, inverse: false }], fieldIri('label'), { name: 'label', type: 'TextField' });
    await unbind(b, site, fieldIri('label'));
    expect((await definition(b))!.fields).toEqual([]);
    await skipClass(b, site);
    expect((await definition(b))!.shapes).toEqual([]);
  });

  it('adds a reference index for terms beside the instance index, and passes the checks', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'Mining' });
    const site = await indexClass(b, index, `${EX}Site`);
    await bind(b, site, [{ iri: `${EX}commodity`, inverse: false }], fieldIri('commodity'), { name: 'commodity', type: 'KeywordField', facetable: true, multiValued: true });
    const ref = await ensureReferenceIndex(b);
    expect(ref).toBe('urn:index:reference');
    expect(await ensureReferenceIndex(b)).toBe(ref);
    const quads = await b.store.quads();
    const { instance, reference } = indexesOf(await readDefinitions(b.store));
    expect(instance?.iri).toBe(index);
    expect(reference?.fields.map(f => f.name)).toEqual(['scheme', 'termLabel', 'termLabelExact', 'termLabelPrefix']);
    expect(reference?.shapes[0].occurrences.filter(o => o.field.endsWith('#termLabel')).map(o => o.path[0].iri)).toEqual(['http://www.w3.org/2004/02/skos/core#prefLabel']);
    expect(await b.store.check()).toEqual([]);
    const out = await exportConfig(b);
    expect(out).toMatch(/text:indexes \( <urn:index:mining> <urn:index:reference> \)/);
  });

  it('keeps the reference index as such when it indexes other classes too, or none', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'Mining' });
    await indexClass(b, index, `${EX}Site`);
    await indexClass(b, index, 'http://www.w3.org/2004/02/skos/core#Concept');
    const ref = await ensureReferenceIndex(b);
    const place = await indexClass(b, ref, `${EX}Place`);
    let { instance, reference } = indexesOf(await readDefinitions(b.store));
    expect([instance?.iri, reference?.iri]).toEqual([index, ref]);
    expect(reference?.shapes.flatMap(s => s.targetClasses)).toContain(`${EX}Place`);
    await skipClass(b, place);
    await skipClass(b, 'urn:index:reference:shape:Concept');
    ({ instance, reference } = indexesOf(await readDefinitions(b.store)));
    expect([instance?.iri, reference?.iri, reference?.shapes.length]).toEqual([index, ref, 0]);
  });

  it('keeps a field one index still uses when another index unbinds it', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'Mining' });
    const site = await indexClass(b, index, `${EX}Site`);
    await bind(b, site, [{ iri: RDFS_LABEL, inverse: false }], fieldIri('label'), { name: 'label', type: 'TextField' });
    const ref = await ensureReferenceIndex(b);
    const place = await indexClass(b, ref, `${EX}Place`);
    await bind(b, place, [{ iri: RDFS_LABEL, inverse: false }], fieldIri('label'));
    await unbind(b, place, fieldIri('label'));
    expect(indexesOf(await readDefinitions(b.store)).instance?.fields.map(f => f.name)).toEqual(['label']);
    await unbind(b, site, fieldIri('label'));
    expect((await b.store.quads()).some(q => q.subject.value === fieldIri('label'))).toBe(false);
  });

  it('feeds the reference fields from the label properties the terms have', () => {
    const f = referenceFields(['http://www.w3.org/2000/01/rdf-schema#label']);
    expect(f.find(x => x.spec.name === 'termLabel')?.paths).toEqual(['http://www.w3.org/2000/01/rdf-schema#label']);
    expect(f.find(x => x.spec.name === 'termLabel')?.spec.multiValued).toBe(true);
  });

  it('reports a refused update', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'Mining' });
    const site = await indexClass(b, index, `${EX}Site`);
    await expect(bind(b, site, [{ iri: RDFS_LABEL, inverse: false }], fieldIri('missing'))).rejects.toThrow('Not applied');
  });

  it('survives a save and reload through N-Triples', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'Mining' });
    await indexClass(b, index, `${EX}Site`);
    const again = await newBuilder(bundle, { nt: await b.store.dump(), prefixes: b.prefixes });
    expect(isomorphic(await again.store.quads(), await b.store.quads())).toBe(true);
    expect((await definition(again))!.shapes).toHaveLength(1);
  });
});

describe('one field from different paths on different classes', () => {
  const SKOS_PREF = 'http://www.w3.org/2004/02/skos/core#prefLabel';
  const GEO = 'http://www.opengis.net/ont/geosparql#';
  const step = (iri: string) => ({ iri, inverse: false });

  it('feeds one label field and one geometry field from two classes by different paths, and passes the checks', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'birds' });
    const site = await indexClass(b, index, `${EX}Site`);
    const species = await indexClass(b, index, `${EX}Species`);
    await bind(b, site, [step(RDFS_LABEL)], fieldIri('label'), { name: 'label', type: 'TextField' });
    await bind(b, site, [step(`${GEO}hasGeometry`), step(`${GEO}asWKT`)], fieldIri('location'), { name: 'location', type: 'LatLonField' });
    let d = (await definition(b))!;
    // The second class's label and geometry are offered the fields the first class feeds.
    expect(fieldOfSameKind(d, [step(SKOS_PREF)], 'TextField')?.name).toBe('label');
    expect(fieldOfSameKind(d, [step(`${EX}rangeCentroid`), step(`${GEO}asWKT`)], 'LatLonField')?.name).toBe('location');
    await bind(b, species, [step(SKOS_PREF)], fieldIri('label'));
    await bind(b, species, [step(`${EX}rangeCentroid`), step(`${GEO}asWKT`)], fieldIri('location'));
    expect(await b.store.check()).toEqual([]);
    d = (await definition(b))!;
    expect(d.fields.map(f => f.name)).toEqual(['label', 'location']);
    const out = await exportConfig(b);
    expect(out).toContain('skos:prefLabel');
    expect(out).toContain('sh:path ( <http://example.org/rangeCentroid> <http://www.opengis.net/ont/geosparql#asWKT> )');
    expect(out).toContain('sh:path ( <http://www.opengis.net/ont/geosparql#hasGeometry> <http://www.opengis.net/ont/geosparql#asWKT> )');
  });

  it('offers no field for a property that is not label-like, a different type, or an inverse step', async () => {
    const b = await newBuilder(bundle);
    const index = await createIndex(b, { name: 'x' });
    const site = await indexClass(b, index, `${EX}Site`);
    await bind(b, site, [step(RDFS_LABEL)], fieldIri('label'), { name: 'label', type: 'TextField' });
    const d = (await definition(b))!;
    expect(fieldOfSameKind(d, [step(`${EX}description`)], 'TextField')).toBeUndefined();
    expect(fieldOfSameKind(d, [step(SKOS_PREF)], 'KeywordField')).toBeUndefined();
    expect(fieldOfSameKind(d, [{ iri: SKOS_PREF, inverse: true }], 'TextField')).toBeUndefined();
    expect(fieldOfSameKind(d, [step(`${GEO}asWKT`)], 'LatLonField')).toBeUndefined();
    expect(fieldOfSameKind(undefined, [step(SKOS_PREF)], 'TextField')).toBeUndefined();
  });
});

describe('field suggestions', () => {
  const row = (o: Record<string, string | number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { type: 'literal' as const, value: String(v) }]));
  const base = { p: 'http://example.org/p', subjects: 10, values: 10, distinct: 10, iris: 0, literals: 10, blanks: 0, totalLength: 100, maxLength: 12, withSpaces: 0, withDigits: 0, datatypes: '' };

  it('marks a property with more values than resources as multi-valued', () => {
    expect(suggestField(readProfile(row({ ...base, iris: 25, literals: 0, values: 25 })))).toMatchObject({ type: 'KeywordField', multiValued: true });
  });
  it('suggests a facetable keyword for IRIs', () => {
    expect(suggestField(readProfile(row({ ...base, iris: 10, literals: 0 })))).toMatchObject({ type: 'KeywordField', facetable: true });
  });
  it('suggests types from datatypes', () => {
    const xsd = 'http://www.w3.org/2001/XMLSchema#';
    expect(suggestField(readProfile(row({ ...base, datatypes: `${xsd}integer` }))).type).toBe('LongField');
    expect(suggestField(readProfile(row({ ...base, datatypes: `${xsd}decimal ${xsd}integer` }))).type).toBe('DoubleField');
    expect(suggestField(readProfile(row({ ...base, datatypes: `${xsd}date` })))).toMatchObject({ type: 'TemporalField', sortable: true });
    expect(suggestField(readProfile(row({ ...base, datatypes: 'http://www.opengis.net/ont/geosparql#wktLiteral' }))).type).toBe('LatLonField');
  });
  it('suggests a facet for few distinct strings, edge n-grams for identifiers, text otherwise', () => {
    expect(suggestField(readProfile(row({ ...base, distinct: 3 })))).toMatchObject({ type: 'KeywordField', facetable: true, reason: 'Few distinct values' });
    expect(suggestField(readProfile(row({ ...base, withDigits: 10 })))).toMatchObject({ type: 'TextField', analyzer: EDGE_NGRAM });
    expect(suggestField(readProfile(row({ ...base, totalLength: 800, withSpaces: 10 })))).toMatchObject({ type: 'TextField', reason: 'Long text' });
    expect(suggestField(readProfile(row({ ...base, withSpaces: 10 })))).toMatchObject({ type: 'TextField', reason: 'Short text' });
  });
  it('names fields from local names, uniquely', () => {
    expect(fieldNameFor('http://www.w3.org/2000/01/rdf-schema#label', [])).toBe('label');
    expect(fieldNameFor('http://example.org/has-site', ['hasSite'])).toBe('hasSite2');
    expect(fieldNameFor(['http://example.org/authoredBy', 'http://example.org/name'], [])).toBe('authoredByName');
  });
  it('carries a suggestion into a field spec', () => {
    expect(specFrom('id', { type: 'TextField', analyzer: EDGE_NGRAM, reason: '' })).toMatchObject({ name: 'id', type: 'TextField', analyzer: EDGE_NGRAM });
  });
});

describe('profiling queries', () => {
  const sample = `@prefix ex: <http://example.org/> . @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> . @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
ex:s1 a ex:Site ; rdfs:label "Brolga Ridge Mine" ; ex:identifier "SITE-MIA-001" ; ex:state ex:QLD ; ex:opened "1923"^^xsd:integer .
ex:s2 a ex:Site ; rdfs:label "Spinifex Dome" ; ex:identifier "SITE-OD-001" ; ex:state ex:SA .
ex:s3 a ex:Site ; rdfs:label "Mount Weld" ; ex:identifier "SITE-MW-002" ; ex:state ex:QLD .
ex:r1 a ex:Report ; rdfs:label "Annual report" ; ex:site ex:s1 .
ex:QLD rdfs:label "Queensland" . ex:SA rdfs:label "South Australia" .`;

  it('counts classes, profiles a class, and profiles the second step of a path', async () => {
    const { storeSource } = await import('../packages/core/src/sparql/store.ts');
    const { BUNDLE } = await import('../packages/core/src/sparql/bundle.generated.ts');
    const { runner } = await storeSource('test', [{ content: sample, graph: 'urn:test' }], BUNDLE);
    const classes = await runner.select('wrybill-profile-classes', { limits: { 1: 200 } });
    expect(classes.map(r => [r.class?.value, r.instances?.value])).toEqual([[`${EX}Site`, '3'], [`${EX}Report`, '1']]);
    expect(classes[0].example?.value).toMatch(/^http:\/\/example\.org\/s[123]$/);

    const rows = await runner.select('wrybill-profile-properties', { tables: [{ vars: ['class'], rows: [{ class: { type: 'uri', value: `${EX}Site` } }] }], limits: { 1: 1000 } });
    const byP = Object.fromEntries(rows.map(r => [r.p!.value, readProfile(r)]));
    expect(byP[`${EX}state`]).toMatchObject({ subjects: 3, iris: 3, distinct: 2 });
    expect(suggestField(byP[`${EX}state`]).multiValued).toBeUndefined();
    expect(suggestField(byP[`${EX}state`]).type).toBe('KeywordField');
    expect(suggestField(byP[`${EX}identifier`]).analyzer).toBe(EDGE_NGRAM);
    expect(suggestField(byP[`${EX}opened`]).type).toBe('LongField');
    expect(byP[RDFS_LABEL].samples.length).toBe(3);

    const next = await runner.select('wrybill-profile-next', {
      tables: [{ vars: ['class'], rows: [{ class: { type: 'uri', value: `${EX}Site` } }] }, { vars: ['property'], rows: [{ property: { type: 'uri', value: `${EX}state` } }] }],
      limits: { 1: 1000 },
    });
    expect(next.map(r => [r.p?.value, r.subjects?.value])).toEqual([[RDFS_LABEL, '2']]);
  });
});

describe('term coverage', () => {
  const data = `@prefix ex: <http://example.org/> . @prefix skos: <http://www.w3.org/2004/02/skos/core#> .
ex:s1 a ex:Site ; ex:commodity ex:Copper, ex:Tin .
ex:s2 a ex:Site ; ex:commodity ex:Copper .
ex:Copper a skos:Concept ; skos:inScheme ex:commodities .
ex:Tin skos:inScheme ex:commodities .`;

  it('counts the terms a reference index covers by its target classes, and none without one', async () => {
    const { storeSource } = await import('../packages/core/src/sparql/store.ts');
    const { BUNDLE } = await import('../packages/core/src/sparql/bundle.generated.ts');
    const { runner } = await storeSource('cov', [{ content: data, graph: 'urn:cov' }], BUNDLE);
    const u = (v: string) => ({ type: 'uri' as const, value: v });
    const run = (target: string) => runner.select('wrybill-profile-schemes', {
      tables: [{ vars: ['class'], rows: [{ class: u(`${EX}Site`) }] }, { vars: ['property'], rows: [{ property: u(`${EX}commodity`) }] }, { vars: ['target'], rows: [{ target: u(target) }] }],
      limits: { 1: 1000 },
    });
    const covered = await run('http://www.w3.org/2004/02/skos/core#Concept');
    expect(covered.map(r => [r.scheme?.value, r.terms?.value, r.coveredTerms?.value])).toEqual([[`${EX}commodities`, '2', '1']]);
    const none = await run('urn:wrybill:none');
    expect(none.map(r => r.coveredTerms?.value)).toEqual(['0']);
  });
});

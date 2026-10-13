import { Parser, type Quad } from 'n3';
import oxigraph from 'oxigraph';
import {
  buildViewQuery, exportView, loadView, readViewSettings, substitute, table, viewConstruct,
  type Parameters, type Row, type Runner, type ViewSettings,
} from '@wrybill/core';
import { escapeHtml, html, unsafe, url } from '@wrybill/render';
import { describe, expect, it } from 'vitest';

const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const PROV = 'http://purl.org/dc/terms/provenance';
const SDO = 'https://schema.org/';
const S = 'https://ex.org/s';

const view: ViewSettings = {
  fields: [
    { path: [SKOS + 'prefLabel'], role: 'label' },
    { path: [PROV], role: 'card', required: true },
    { path: [SKOS + 'scopeNote'], role: 'details', required: true },
    { path: [SDO + 'address', SDO + 'streetAddress'], role: 'details' },
    { path: [SDO + 'address', SDO + 'addressLocality'], role: 'details', required: true },
  ],
};

const DATA = `
@prefix skos: <${SKOS}> . @prefix sdo: <${SDO}> . @prefix dct: <http://purl.org/dc/terms/> .
<${S}> a skos:ConceptScheme ; skos:prefLabel "S" .
<${S}/a> a skos:Concept ; skos:inScheme <${S}> ; skos:prefLabel "A"@en ; dct:provenance "survey" ; skos:scopeNote "note" ;
  sdo:address [ sdo:streetAddress "1 High St" ; sdo:addressLocality "Perth" ] ,
              [ sdo:streetAddress "2 Low Rd" ; sdo:addressLocality "Hobart" ] ;
  sdo:citation "not in the view" .
<${S}/b> a skos:Concept ; skos:inScheme <${S}> ; skos:prefLabel "B"@en ; sdo:address [ sdo:streetAddress "3 Side Ln" ] .
<${S}/c> skos:inScheme <${S}> .
`;

/** A Runner over an in-memory Oxigraph store, so queries run as an endpoint would run them. */
function storeRunner(ttl: string): Runner & { sent: string[] } {
  const store = new oxigraph.Store();
  store.load(ttl, { format: 'text/turtle' });
  const sent: string[] = [];
  const construct = async (q: string, params?: Parameters): Promise<Quad[]> => {
    const text = substitute(q, params);
    sent.push(text);
    return new Parser().parse(store.query(text, { results_format: 'text/turtle' }) as string);
  };
  const selectText = async (q: string, params?: Parameters): Promise<Row[]> => {
    const text = substitute(q, params);
    sent.push(text);
    return JSON.parse(store.query(text, { results_format: 'application/sparql-results+json' }) as string).results.bindings;
  };
  return {
    sent,
    select: async () => [],
    selectText,
    constructText: construct,
    construct: async (name, params) => name === 'wrybill-scheme'
      ? construct(`CONSTRUCT { ?scheme ?p ?o } WHERE { VALUES ?scheme { UNDEF } ?scheme ?p ?o }`, params)
      : [],
  };
}

describe('buildViewQuery', () => {
  const q = buildViewQuery(view);

  it('is a SELECT keyed by ?focus, with fields as VALUES data rather than parameters', () => {
    expect(q).toMatch(/^SELECT \?focus /m);
    expect(q).toContain(`("card" true <${PROV}>)`);
    expect(q).toContain(`("details" false <${SDO}address> <${SDO}streetAddress>)`);
    const text = substitute(q, { tables: [table('scheme', [S])], limits: { 1: 10 }, offsets: { 2: 0 } });
    expect(text).not.toMatch(/UNDEF|000\d/);
    expect(text).toContain(`("card" true <${PROV}>)`);
  });

  it('carries its settings for the builder to read back, structure aside', () => {
    expect(readViewSettings(q)).toEqual(view);
    expect(readViewSettings('SELECT * {}')).toBeUndefined();
  });

  it('reads a table with prefixed names, as someone might write it by hand', () => {
    const hand = `PREFIX skos: <${SKOS}>\nSELECT ?focus WHERE { VALUES (?role ?required ?p1) { ("card" true skos:notation) } }`;
    expect(readViewSettings(hand)).toEqual({ fields: [{ path: [SKOS + 'notation'], role: 'card', required: true }] });
  });

  it('refuses a property IRI that would break the query', () => {
    expect(() => buildViewQuery({ fields: [{ path: ['https://ex.org/a> } DROP ALL #'], role: 'card' }] })).toThrow();
  });
});

describe('loadView', () => {
  it('rebuilds nested values, keeping each blank node\'s fields together', async () => {
    const { quads } = await loadView(storeRunner(DATA), S, buildViewQuery(view));
    const addresses = quads.filter(q => q.subject.value === `${S}/a` && q.predicate.value === SDO + 'address').map(q => q.object);
    expect(addresses).toHaveLength(2);
    const pairs = addresses.map(n => quads.filter(q => q.subject.equals(n)).map(q => q.object.value).sort());
    expect(pairs.sort()).toEqual([['1 High St', 'Perth'], ['2 Low Rd', 'Hobart']]);
    expect(quads.some(q => q.predicate.value === SDO + 'citation')).toBe(false);
    expect(quads.find(q => q.predicate.value === SKOS + 'prefLabel' && q.subject.value === `${S}/a`)?.object).toMatchObject({ value: 'A', language: 'en' });
  });

  it('marks missing required fields, including a concept with no values for any field', async () => {
    const { view: v } = await loadView(storeRunner(DATA), S, buildViewQuery(view));
    expect(v.card).toEqual([PROV]);
    expect(v.details).toEqual([SKOS + 'scopeNote', SDO + 'address']);
    expect(v.missing.has(`${S}/a`)).toBe(false);
    expect(v.missing.get(`${S}/b`)).toEqual([[PROV], [SKOS + 'scopeNote'], [SDO + 'address', SDO + 'addressLocality']]);
    expect(v.missing.get(`${S}/c`)).toHaveLength(3);
  });

  it('pages by focus node, so a page counts concepts rather than rows', async () => {
    const runner = storeRunner(DATA);
    const progress: number[] = [];
    await loadView(runner, S, buildViewQuery(view), { pageSize: 2, onProgress: n => progress.push(n) });
    expect(progress).toEqual([2, 3]);
  });

  it('does not merge blank nodes from different pages that share a label', async () => {
    const one = `<${S}/a> <${SKOS}inScheme> <${S}> ; <${SDO}address> [ <${SDO}streetAddress> "x" ] .
                 <${S}/b> <${SKOS}inScheme> <${S}> ; <${SDO}address> [ <${SDO}streetAddress> "y" ] .`;
    const { quads } = await loadView(storeRunner(one), S, buildViewQuery(view), { pageSize: 1 });
    const nodes = new Set(quads.filter(q => q.predicate.value === SDO + 'address').map(q => q.object.value));
    expect(nodes.size).toBe(2);
  });
});

describe('viewConstruct', () => {
  it('returns the source triples the SELECT reads, and nothing else', async () => {
    const quads = await exportView(storeRunner(DATA), S, buildViewQuery(view), { pageSize: 2 });
    const street = quads.filter(q => q.predicate.value === SDO + 'streetAddress').map(q => q.object.value).sort();
    expect(street).toEqual(['1 High St', '2 Low Rd', '3 Side Ln']);
    // Each address node keeps its own street and locality.
    const perth = quads.find(q => q.object.value === 'Perth')!.subject;
    expect(quads.filter(q => q.subject.equals(perth)).map(q => q.object.value).sort()).toEqual(['1 High St', 'Perth']);
    // No triple joins a concept straight to a nested value.
    expect(quads.some(q => q.subject.value === `${S}/a` && q.object.value === '1 High St')).toBe(false);
    expect(quads.some(q => q.predicate.value === SDO + 'citation')).toBe(false);
    expect(quads.filter(q => q.subject.value === `${S}/a` && q.predicate.value === SDO + 'address')).toHaveLength(2);
  });

  it('keeps the WHERE clause, including the field table', () => {
    const q = buildViewQuery(view);
    const c = viewConstruct(q);
    expect(c).toMatch(/^CONSTRUCT \{/m);
    expect(c.slice(c.indexOf('} WHERE {') + 2)).toBe(q.slice(q.indexOf('WHERE {')));
    expect(readViewSettings(c)).toEqual(view);
  });
});

describe('html', () => {
  it('escapes interpolated values, including attribute quotes', () => {
    const label = '<img src=x onerror=alert(1)> "quoted"';
    expect(String(html`<a title="${label}">${label}</a>`)).toBe(`<a title="${escapeHtml(label)}">${escapeHtml(label)}</a>`);
    expect(String(html`<p>${label}</p>`)).not.toContain('<img');
  });

  it('nests templates and joins arrays without double escaping', () => {
    const items = ['a&b', 'c'].map(x => html`<li>${x}</li>`);
    expect(String(html`<ul>${items}</ul>`)).toBe('<ul><li>a&amp;b</li><li>c</li></ul>');
    expect(String(html`${null}${undefined}${false}${unsafe('<b>ok</b>')}`)).toBe('<b>ok</b>');
  });

  it('only lets safe URL schemes through', () => {
    expect(url('https://ex.org/a')).toBe('https://ex.org/a');
    expect(url('/items/1')).toBe('/items/1');
    expect(url('javascript:alert(1)')).toBe('#');
    expect(url(' JavaScript:alert(1)')).toBe('#');
    expect(url('data:text/html,x')).toBe('#');
  });
});

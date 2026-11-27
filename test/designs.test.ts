import { readFileSync } from 'node:fs';
import {
  DEFAULT_RESOURCE_DESIGN, DEFAULT_SEARCH_DESIGN, buildTree, buildViewQuery, findSlots, isPristine, isPristineResource, isPristineSearch, isPristineView,
  quadsFromRows, readDesign, readViewSettings, resourceQuery, searchQueries, table, viewResult, type ResourceDesign, type SearchDesign, type ViewSettings,
} from '@wrybill/core';
import { parseTurtle } from '@wrybill/core/n3';
import { describe, expect, it } from 'vitest';
import { bylineOf, decorate } from '../packages/app/src/decorate.ts';
import { storeRunner } from './store.ts';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const DY = 'https://example.org/def/dairy/';
const lit = (value: string) => ({ type: 'literal' as const, value });

describe('designed queries carry their settings', () => {
  it('reads settings back and knows a hand-edited query from a pristine one', () => {
    const q = resourceQuery({ ...DEFAULT_RESOURCE_DESIGN, form: 'triples', depth: 1 });
    expect(readDesign<ResourceDesign>(q, 'resource')!.depth).toBe(1);
    expect(readDesign(q, 'search')).toBeUndefined();
    expect(isPristineResource(q)).toBe(true);
    expect(isPristineResource(q.replace('?o .', '?o . # edited'))).toBe(false);
    expect(isPristine('SELECT * {}', 'resource', resourceQuery)).toBe(false);
  });

  it('keeps run-time values as sqlib parameters', () => {
    expect(findSlots(resourceQuery(DEFAULT_RESOURCE_DESIGN)).map(s => s.vars)).toEqual([['resource']]);
    const s = searchQueries(DEFAULT_SEARCH_DESIGN);
    expect(findSlots(s.hits).map(x => x.vars)).toEqual([['q'], ['in']]);
    expect(s.hits).toMatch(/LIMIT 0001 OFFSET 0002/);
    expect(findSlots(s.schemes).map(x => x.vars)).toEqual([['q']]);
  });
});

describe('scheme view surfaces', () => {
  it('stores surfaces in the settings line and reads views saved without them', () => {
    const q = buildViewQuery({ fields: [{ path: [SKOS + 'definition'], role: 'card', show: ['browse', 'details'] }] });
    expect(isPristineView(q)).toBe(true);
    const r = viewResult(readViewSettings(q)!);
    expect([r.card, r.browse, r.list, r.details]).toEqual([[], [SKOS + 'definition'], [], [SKOS + 'definition']]);
    // A view from before surfaces: a card field was the canvas byline and a List column.
    const old = viewResult({ fields: [{ path: [SKOS + 'notation'], role: 'card' }] });
    expect([old.card, old.list, old.browse]).toEqual([[SKOS + 'notation'], [SKOS + 'notation'], []]);
  });
});

describe('scheme view settings round-trip', () => {
  const settings: ViewSettings = {
    fields: [
      { path: [SKOS + 'definition'], role: 'card', show: ['browse', 'list', 'details'] },
      { path: [SKOS + 'notation'], role: 'card', required: true, show: ['canvas'] },
      { path: [SKOS + 'altLabel'], role: 'search', show: ['search'] },
      { path: [SKOS + 'related'], role: 'link' },
    ],
  };

  it('reads back the surfaces, the required flags and the roles it was written from', () => {
    const q = buildViewQuery(settings);
    expect(readViewSettings(q)).toEqual(settings);
    expect(isPristineView(q)).toBe(true);
    expect(buildViewQuery(readViewSettings(q)!)).toBe(q);
    const r = viewResult(readViewSettings(q)!);
    expect([r.card, r.browse, r.list, r.details, r.search, r.link, r.required]).toEqual([
      [SKOS + 'notation'], [SKOS + 'definition'], [SKOS + 'definition'], [SKOS + 'definition'], [SKOS + 'altLabel'], [SKOS + 'related'], [SKOS + 'notation'],
    ]);
  });

  it('keeps the scheme and the page as sqlib parameters', () => {
    const q = buildViewQuery(settings);
    expect(findSlots(q).map(s => s.vars)).toEqual([['scheme']]);
    expect(q).toMatch(/LIMIT 0001 OFFSET 0002/);
  });

  it('is not pristine once the text is changed by hand', () => {
    expect(isPristineView(buildViewQuery(settings).replace('?focus ?p1 ?v1 .', '?focus ?p1 ?v1 . # edited'))).toBe(false);
  });
});

describe('bylines', () => {
  const vocab = parseTurtle(read('../examples/dairy.ttl'));

  it('formats values: literals in the label language, IRIs as concept labels, three then +N', () => {
    expect(bylineOf(vocab, `${DY}cream`, [SKOS + 'definition'], 'en')).toBe('The fat-rich part of milk that rises to the top.');
    expect(bylineOf(vocab, `${DY}cream`, [SKOS + 'related'], 'en')).toBe('Butter');
    expect(bylineOf(vocab, `${DY}milk`, [SKOS + 'narrower'], 'en')).toMatch(/^[^·]+ · [^·]+ · [^·]+ \+4$/);
    expect(bylineOf(vocab, `${DY}cream`, [SKOS + 'notation'], 'en')).toBeUndefined();
  });

  it('puts skos:definition under each Browse row when the view shows it in Browse only', () => {
    const tree = buildTree(vocab);
    const view = viewResult({ fields: [{ path: [SKOS + 'definition'], role: 'card', show: ['browse'] }] });
    decorate(tree, vocab, view, 'en');
    const butter = tree.nodes.get(`${DY}butter`)!;
    expect(butter.byline).toBe('A solid made by churning cream.');
    expect(butter.note).toBeUndefined();
  });
});

describe('resource designs, run against a store', async () => {
  const runner = await storeRunner(read('../examples/dairy.ttl'));
  const run = async (d: ResourceDesign, iri = `${DY}cream`) =>
    quadsFromRows(await runner.selectText(resourceQuery(d), { tables: [table('resource', [iri])] }));
  const preds = (qs: { predicate: { value: string } }[]) => [...new Set(qs.map(q => q.predicate.value))].sort();
  const TRIPLES: ResourceDesign = { ...DEFAULT_RESOURCE_DESIGN, form: 'triples' };

  it('reads every property in the Triples form by default, as wrybill-resource does', async () => {
    expect(preds(await run(TRIPLES))).toContain(SKOS + 'exactMatch');
  });

  it('reads only the listed properties, or all but them', async () => {
    const only = await run({ ...TRIPLES, props: 'only', list: [SKOS + 'prefLabel', SKOS + 'definition'] });
    expect(preds(only)).toEqual([SKOS + 'definition', SKOS + 'prefLabel']);
    const except = await run({ ...TRIPLES, props: 'except', list: [SKOS + 'hiddenLabel', SKOS + 'related'] });
    expect(preds(except)).not.toContain(SKOS + 'hiddenLabel');
    expect(preds(except)).toContain(SKOS + 'prefLabel');
  });

  it('follows blank nodes to the chosen depth', async () => {
    // The ordered collection's member list is a chain of blank nodes.
    const at = (depth: number) => run({ ...TRIPLES, depth }, `${DY}by-fat`);
    const blanks = async (depth: number) => new Set((await at(depth)).filter(q => q.subject.termType === 'BlankNode').map(q => q.subject.value)).size;
    expect(await blanks(0)).toBe(0);
    expect(await blanks(1)).toBe(1);
    expect(await blanks(3)).toBe(3);
  });

  it('describes a resource with the default design', async () => {
    const quads = await runner.constructText(resourceQuery(DEFAULT_RESOURCE_DESIGN), { tables: [table('resource', [`${DY}cream`])] });
    expect(quads.some(q => q.predicate.value === SKOS + 'prefLabel')).toBe(true);
  });
});

describe('search designs, run against a store', async () => {
  const runner = await storeRunner(read('../examples/dairy.ttl'));
  const search = async (d: SearchDesign, q: string) => {
    const rows = await runner.selectText(searchQueries(d).hits, { tables: [{ vars: ['q'], rows: [{ q: lit(q) }] }], limits: { 1: 10 }, offsets: { 2: 0 } });
    // With no match, a grouped query can still answer one row without ?c.
    return rows.filter(r => r.c).map(r => ({ c: r.c!.value.slice(DY.length), score: Number(r.score!.value), matched: r.matched?.value }));
  };

  it('ranks a short exact label above longer ones that contain the text', async () => {
    const hits = await search(DEFAULT_SEARCH_DESIGN, 'milk');
    expect(hits[0].c).toBe('milk');
    expect(hits.length).toBe(8);
    expect(hits.every((h, i) => i === 0 || h.score <= hits[i - 1].score)).toBe(true);
  });

  it('matches a hidden label without returning it', async () => {
    const hits = await search(DEFAULT_SEARCH_DESIGN, 'skimed');
    expect(hits.map(h => h.c)).toEqual(['skim-milk']);
    expect(hits[0].matched).toBe('');
  });

  it('searches definitions only when they have a weight, and honours case', async () => {
    expect(await search(DEFAULT_SEARCH_DESIGN, 'churning')).toEqual([]);
    const withDefs = { ...DEFAULT_SEARCH_DESIGN, fields: DEFAULT_SEARCH_DESIGN.fields.map(f => (f.p === SKOS + 'definition' ? { ...f, weight: .5 } : f)) };
    expect((await search(withDefs, 'churning')).map(h => h.c)).toEqual(['butter']);
    expect(await search({ ...DEFAULT_SEARCH_DESIGN, ignoreCase: false }, 'MILK')).toEqual([]);
  });

  it('counts and groups by scheme', async () => {
    const qs = searchQueries(DEFAULT_SEARCH_DESIGN);
    const q = { tables: [{ vars: ['q'], rows: [{ q: lit('milk') }] }] };
    expect(Number((await runner.selectText(qs.count, q))[0].n!.value)).toBe(8);
    expect(Number((await runner.selectText(qs.schemes, q))[0].n!.value)).toBe(8);
    expect(isPristineSearch(qs.hits)).toBe(true);
  });

  it('ranks a concept by its best value with MAX, and by all its values with SUM', async () => {
    // skim-milk matches "m" in several labels; milk matches once, as a short prefLabel.
    expect((await search(DEFAULT_SEARCH_DESIGN, 'm'))[0].c).toBe('skim-milk');
    expect((await search({ ...DEFAULT_SEARCH_DESIGN, aggregate: 'max' }, 'm'))[0].c).toBe('milk');
  });

  it('leaves the length factor out of the text when its strength is 0', () => {
    expect(searchQueries(DEFAULT_SEARCH_DESIGN).hits).toMatch(/STRLEN\(\?v\)/);
    const flat = searchQueries({ ...DEFAULT_SEARCH_DESIGN, lengthWeight: 0 });
    expect(flat.hits).not.toMatch(/STRLEN/);
    expect(flat.hits).toMatch(/BIND\(\?w \* \?hit AS \?part\)/);
  });

  it('refuses a design with no property or no match kind on', () => {
    expect(() => searchQueries({ ...DEFAULT_SEARCH_DESIGN, fields: DEFAULT_SEARCH_DESIGN.fields.map(f => ({ ...f, weight: 0 })) })).toThrow();
    expect(() => searchQueries({ ...DEFAULT_SEARCH_DESIGN, matches: DEFAULT_SEARCH_DESIGN.matches.map(m => ({ ...m, score: 0 })) })).toThrow();
  });
});

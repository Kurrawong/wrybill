import { storeRunner } from './store.ts';
import {
  buildViewQuery, focusProblem, isPathKey, isPristineView, loadView, pathCoverage, pathField, pathKey, pathText, readViewSettings,
  suggestSteps, tracePath, type ViewSettings,
} from '@wrybill/core';
import { describe, expect, it } from 'vitest';

const BH = 'https://example.org/boreholes/';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const SKOS = 'http://www.w3.org/2004/02/skos/core#';

const DATA = `
@prefix bh: <${BH}> . @prefix rdfs: <${RDFS}> . @prefix skos: <${SKOS}> .
bh:BH-014 a bh:Borehole ; bh:name "BH-014" ; bh:atSite bh:marble .
bh:BH-015 a bh:Borehole ; bh:name "BH-015" ; bh:atSite bh:nullagine .
bh:marble a bh:Site ; bh:name "Marble Bar" .
bh:nullagine a bh:Site ; bh:name "Nullagine" .
bh:i1 a bh:Interval ; bh:alongBorehole bh:BH-014 ; bh:lithology bh:granite .
bh:i2 a bh:Interval ; bh:alongBorehole bh:BH-014 ; bh:lithology bh:basalt .
bh:granite a skos:Concept ; skos:prefLabel "Granite"@en .
bh:basalt a skos:Concept ; skos:prefLabel "Basalt"@en .
`;

const site = [{ p: BH + 'atSite' }, { p: BH + 'name' }];
const rocks = [{ p: BH + 'alongBorehole', inverse: true }, { p: BH + 'lithology' }, { p: SKOS + 'prefLabel' }];

const view: ViewSettings = {
  members: 'type',
  fields: [
    { path: [BH + 'name'], role: 'label', as: 'label', show: [] },
    pathField(site, 'Site', ['list']),
    pathField(rocks, 'Rock types logged', ['list', 'details']),
  ],
};

describe('path fields', () => {
  it('write each path as a branch of its own, keyed by an IRI that stands for the path', () => {
    expect(pathText(rocks)).toBe(`^<${BH}alongBorehole>/<${BH}lithology>/<${SKOS}prefLabel>`);
    expect(pathText([{ p: BH + 'part', mod: '+' }], p => `bh:${p.slice(BH.length)}`)).toBe('bh:part+');
    const key = pathKey(rocks);
    expect(isPathKey(key)).toBe(true);
    const q = buildViewQuery(view);
    expect(q).toContain(`?focus ${pathText(rocks)} ?v1 .`);
    expect(q).toContain(`<${key}>`);
    expect(q.split('\n', 1)[0]).toContain('"v":2');
  });

  it('read back their settings, and the query is pristine', () => {
    const q = buildViewQuery(view);
    expect(readViewSettings(q)).toEqual(view);
    expect(isPristineView(q)).toBe(true);
  });

  it('keep views without paths at settings version 1', () => {
    expect(buildViewQuery({ fields: [{ path: [SKOS + 'notation'], role: 'card' }] }).split('\n', 1)[0]).toContain('"v":1');
  });

  it('load the values each path reaches, as values of the key', async () => {
    const { quads, view: v } = await loadView(await storeRunner(DATA), BH + 'Borehole', buildViewQuery(view));
    const of = (s: string, p: string) => quads.filter(q => q.subject.value === BH + s && q.predicate.value === p).map(q => q.object.value).sort();
    expect(of('BH-014', pathKey(site))).toEqual(['Marble Bar']);
    expect(of('BH-014', pathKey(rocks))).toEqual(['Basalt', 'Granite']);
    expect(of('BH-015', pathKey(rocks))).toEqual([]);
    expect(v.list).toEqual([pathKey(site), pathKey(rocks)]);
  });

  it('refuse a key that does not match the steps', () => {
    expect(() => buildViewQuery({ fields: [{ ...pathField(site, 'Site', ['list']), path: [pathKey(rocks)] }] })).toThrow(/does not match/);
  });
});

describe('focus patterns', () => {
  const sites: ViewSettings = { members: 'type', focus: `?b a ?class ; <${BH}atSite> ?focus .`, fields: [{ path: [BH + 'name'], role: 'label', as: 'label', show: [] }] };

  it('choose the focus nodes in place of the class instances, with the class still a parameter', async () => {
    const q = buildViewQuery(sites);
    expect(q).toContain('VALUES ?class { UNDEF }');
    const { focus } = await loadView(await storeRunner(DATA), BH + 'Borehole', q);
    expect(focus.sort()).toEqual([BH + 'marble', BH + 'nullagine']);
  });

  it('are checked before they go into the query', () => {
    expect(focusProblem('?x a ?class')).toMatch(/\?focus/);
    expect(focusProblem('?focus a ?class } } DROP ALL { {')).toBeDefined();
    expect(focusProblem('?focus a ?class }')).toMatch(/braces/);
    expect(focusProblem('?focus <urn:x{> "a}" . { ?focus a ?class }')).toBeUndefined();
    expect(focusProblem('?focus a ?class . DELETE WHERE { ?s ?p ?o }')).toMatch(/graph pattern/);
    expect(focusProblem('?focus ex:create ?with')).toBeUndefined();
    expect(() => buildViewQuery({ ...sites, focus: '?x a ?y' })).toThrow(/Focus pattern/);
  });
});

describe('the path builder queries', () => {
  it('suggest next steps from the nodes reached, incoming ones as inverse steps', async () => {
    const r = await storeRunner(DATA);
    const first = await suggestSteps(r, [BH + 'BH-014', BH + 'BH-015'], []);
    expect(first.find(s => s.p === BH + 'atSite' && !s.inverse)?.nodes).toBe(2);
    expect(first.find(s => s.p === BH + 'alongBorehole')?.inverse).toBe(true);
    const next = await suggestSteps(r, [BH + 'BH-014'], [rocks[0]]);
    expect(next.find(s => s.p === BH + 'lithology')).toMatchObject({ inverse: false, nodes: 2 });
  });

  it('trace a path step by step from one focus node', async () => {
    const t = await tracePath(await storeRunner(DATA), BH + 'BH-014', rocks);
    expect(t.map(s => s.count)).toEqual([2, 2, 2]);
    expect(t[2].nodes.map(n => n.value).sort()).toEqual(['Basalt', 'Granite']);
  });

  it('count the focus nodes a path reaches', async () => {
    expect(await pathCoverage(await storeRunner(DATA), [BH + 'BH-014', BH + 'BH-015'], rocks)).toEqual({ reached: 1, sampled: 2 });
  });
});

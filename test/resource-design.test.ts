import { DEFAULT_RESOURCE_DESIGN, readDesign, resourceDesignOf, resourceQuery, resourceRunPlan, type ResourceDesign } from '@wrybill/core';
import { resourceTop } from '@wrybill/render';
import { beforeEach, describe, expect, it } from 'vitest';
import { designsFor, kindOfView, saveView } from '../packages/app/src/views.ts';

const SKOS = 'http://www.w3.org/2004/02/skos/core#';

/** A localStorage for views.ts, which keeps saved designs there. */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: k => m.get(k) ?? null,
    key: i => [...m.keys()][i] ?? null,
    removeItem: k => { m.delete(k); },
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}

describe('saved resource designs', () => {
  beforeEach(() => { Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage(), configurable: true }); });

  it('round-trip through readDesign', () => {
    const d: ResourceDesign = { form: 'triples', props: 'except', list: [SKOS + 'hiddenLabel', SKOS + 'related'], depth: 1, inbound: false };
    saveView({ name: 'Lean', kind: 'resource', endpoint: 'page:dairy', scheme: '', query: resourceQuery(d) });
    const [v] = designsFor('page:dairy', 'resource');
    expect(kindOfView(v)).toBe('resource');
    expect(readDesign<ResourceDesign>(v.query, 'resource')).toEqual(d);
    expect(resourceDesignOf(v.query)).toEqual({ design: d, edited: false });
    expect(designsFor('page:dairy', 'search')).toEqual([]);
  });

  it('start from Describe by default', () => {
    expect(DEFAULT_RESOURCE_DESIGN.form).toBe('describe');
    expect(resourceDesignOf(undefined).design.form).toBe('describe');
  });

  it('keep a saved Triples design as Triples', () => {
    const q = resourceQuery({ ...DEFAULT_RESOURCE_DESIGN, form: 'triples' });
    expect(resourceDesignOf(q).design.form).toBe('triples');
    expect(resourceRunPlan(q).describe).toBe(false);
  });

  it('start the designer from the default when edited outside wrybill', () => {
    const q = resourceQuery({ ...DEFAULT_RESOURCE_DESIGN, form: 'triples', depth: 0 }).replace('?o .', '?o . # edited');
    expect(resourceDesignOf(q)).toEqual({ design: DEFAULT_RESOURCE_DESIGN, edited: true });
    expect(resourceDesignOf(undefined).edited).toBe(false);
  });
});

describe('how the resource page runs a design', () => {
  it('reads the form and inbound references from the settings', () => {
    expect(resourceRunPlan(resourceQuery(DEFAULT_RESOURCE_DESIGN))).toEqual({ describe: true, inbound: true });
    expect(resourceRunPlan(resourceQuery({ ...DEFAULT_RESOURCE_DESIGN, form: 'triples', inbound: false }))).toEqual({ describe: false, inbound: false });
  });

  it('reads the form from the text of a query without settings', () => {
    expect(resourceRunPlan('PREFIX ex: <http://ex/>\nDESCRIBE ?resource WHERE { VALUES ?resource { UNDEF } }').describe).toBe(true);
    expect(resourceRunPlan('SELECT ?s ?p ?o WHERE { ?s ?p ?o }').describe).toBe(false);
  });
});

describe('the resource page top row', () => {
  it('draws the Design button only when asked, pressed while open', () => {
    expect(String(resourceTop(undefined, 'http://ex/a'))).not.toContain('data-design');
    expect(String(resourceTop(undefined, 'http://ex/a', { open: true }))).toMatch(/data-design aria-pressed="true"/);
  });
});

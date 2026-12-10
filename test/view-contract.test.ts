import { buildViewQuery, type ViewSettings } from '@wrybill/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { fieldSummary, queryContract } from '../packages/app/src/view-contract.ts';
import { createdIn, saveView, viewsFor } from '../packages/app/src/views.ts';

const SKOS = 'http://www.w3.org/2004/02/skos/core#';

const view: ViewSettings = {
  fields: [
    { path: [SKOS + 'prefLabel'], role: 'label' },
    { path: [SKOS + 'broader'], role: 'hierarchy' },
    { path: [SKOS + 'definition'], role: 'details' },
  ],
};

describe('queryContract', () => {
  it('lists each VALUES clause as one tuple of inputs', () => {
    const c = queryContract(`SELECT ?x ?y ?z WHERE {
  VALUES (?x ?y) { (UNDEF UNDEF) }
  VALUES ?z { UNDEF }
  VALUES ?data { <https://ex.org/a> }
}`);
    expect(c.inputs).toEqual([['?x', '?y'], ['?z']]);
    expect(c.pages).toEqual([]);
    expect(c.outputs).toEqual(['?x', '?y', '?z']);
  });

  it('lists LIMIT and OFFSET parameters apart from the inputs, once each, LIMIT first', () => {
    const c = queryContract(`SELECT ?s WHERE {
  { SELECT ?s WHERE { VALUES ?scheme { UNDEF } ?s ?p ?scheme } OFFSET 0002 LIMIT 0001 }
  { SELECT ?s WHERE { ?s a ?t } LIMIT 0001 }
} LIMIT 10`);
    expect(c.inputs).toEqual([['?scheme']]);
    expect(c.pages).toEqual(['LIMIT 0001', 'OFFSET 0002']);
  });

  it('ignores parameter-shaped text in comments', () => {
    expect(queryContract('# VALUES ?x { UNDEF }\nSELECT ?s WHERE { ?s ?p ?o }').inputs).toEqual([]);
  });

  it('reads outputs of SELECT expressions, DESCRIBE and CONSTRUCT', () => {
    expect(queryContract('SELECT ?s (COUNT(?o) AS ?n) WHERE { ?s ?p ?o } GROUP BY ?s').outputs).toEqual(['?s', '?n']);
    expect(queryContract('PREFIX ex: <https://ex.org/>\nDESCRIBE ?s WHERE { ?s a ex:T }').outputs).toEqual(['triples (DESCRIBE)']);
    expect(queryContract('CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }').outputs).toEqual(['triples (CONSTRUCT)']);
  });

  it("reads a scheme view's contract", () => {
    const c = queryContract(buildViewQuery(view));
    // The field table is a VALUES clause with data rows, so it is no input.
    expect(c.inputs).toEqual([['?scheme']]);
    expect(c.pages).toEqual(['LIMIT 0001', 'OFFSET 0002']);
    expect(c.outputs).toEqual(['?focus', '?p1', '?v1', '?n1', '?p2', '?v2']);
  });
});

describe('fieldSummary', () => {
  it('starts with the scheme pattern that binds ?focus, then the parts and surfaces', () => {
    const lines = fieldSummary(buildViewQuery(view))!;
    expect(lines[0].name).toBe('Focus');
    expect(lines[0].fields).toEqual(['?focus skos:inScheme|skos:topConceptOf ?scheme …']);
    expect(lines[0].code?.full).toContain('skos:hasTopConcept');
    expect(lines.find(l => l.name === 'Label')?.fields).toEqual(['skos:prefLabel']);
    expect(lines.find(l => l.name === 'Parent')?.fields).toEqual(['skos:broader']);
    expect(lines.find(l => l.name === 'Details')?.fields).toEqual(['skos:definition']);
  });

  it("shows a class view's pattern", () => {
    expect(fieldSummary(buildViewQuery({ ...view, members: 'type' }))![0].fields).toEqual(['?focus a ?class']);
  });

  it('shows a custom pattern with prefixed names, shortened', () => {
    const focus = `?focus <${SKOS}inScheme> ?scheme .\n  ?focus <${SKOS}notation> ?n .\n  FILTER(STRSTARTS(?n, "A"))`;
    const [line] = fieldSummary(buildViewQuery({ ...view, focus }))!;
    expect(line.code?.full).toBe('?focus skos:inScheme ?scheme . ?focus skos:notation ?n . FILTER(STRSTARTS(?n, "A"))');
    expect(line.fields[0]).toMatch(/^\?focus skos:inScheme \?scheme \. .* …$/);
  });

  it('shows an IRI no prefix fits as its local name, and keeps it in full for the tooltip', () => {
    const lines = fieldSummary(buildViewQuery({ fields: [{ path: ['https://example.org/birds/def/wingLength'], role: 'details' }] }))!;
    const details = lines.find(l => l.name === 'Details')!;
    expect(details.fields).toEqual(['wingLength']);
    expect(details.full).toEqual(['https://example.org/birds/def/wingLength']);
  });

  it('is undefined for a query with no field table', () => {
    expect(fieldSummary('SELECT * WHERE { ?s ?p ?o }')).toBeUndefined();
  });
});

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

describe('views for a scheme or class', () => {
  beforeEach(() => { Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage(), configurable: true }); });

  it('offers scheme views for any scheme and class views for any class, own ones first', () => {
    saveView({ name: 'B', kind: 'scheme', endpoint: 'https://a.org/sparql', scheme: 'https://ex.org/s1', query: buildViewQuery(view) });
    saveView({ name: 'A', kind: 'scheme', endpoint: 'page:birds', scheme: 'https://ex.org/s2', query: buildViewQuery(view) });
    saveView({ name: 'C', kind: 'scheme', endpoint: 'page:birds', scheme: 'https://ex.org/K', query: buildViewQuery({ ...view, members: 'type' }) });
    expect(viewsFor({ kind: 'scheme', iri: 'https://ex.org/s1' }).map(v => v.name)).toEqual(['B', 'A']);
    expect(viewsFor({ kind: 'scheme', iri: 'https://ex.org/other' }).map(v => v.name)).toEqual(['A', 'B']);
    expect(viewsFor({ kind: 'class', iri: 'https://ex.org/other' }).map(v => v.name)).toEqual(['C']);
  });

  it('records the page a view was created in and keeps it on a new version', () => {
    const v = saveView({ name: 'A', kind: 'scheme', endpoint: 'page:birds', scheme: 'https://ex.org/s', query: buildViewQuery(view), createdIn: 'list' })!;
    const again = saveView({ ...v, createdIn: 'canvas' })!;
    expect(createdIn(again)).toBe('list');
    const old = saveView({ name: 'Old', kind: 'scheme', endpoint: 'page:birds', scheme: 'https://ex.org/s', query: buildViewQuery(view) })!;
    expect(createdIn(old)).toBe('canvas');
  });
});

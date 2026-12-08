import { describe, expect, it } from 'vitest';
import { TripleGraph, filterParams, type SparqlSearchIndex } from '../packages/core/src/index.ts';
import { parseQuads } from '../packages/core/src/n3.ts';

/** The two ways the search page is answered in the page: JavaScript over the triples, and fixed SPARQL with parameters. */
describe('search in the page', () => {
  const F = 'https://x.test/field#';
  const ix: SparqlSearchIndex = {
    params: { [F + 'region']: 'place', [F + 'country']: 'place', [F + 'habitat']: 'habitat', [F + 'mass']: { min: 'massMin', max: 'massMax', datatype: 'http://www.w3.org/2001/XMLSchema#decimal' } },
    queries: {},
  };
  const prop = (f: string) => ({ property: F + f });

  it('puts the values of one list in one table and ranges in a pair', () => {
    const filter = JSON.stringify({ op: 'and', args: [
      { op: 'in', args: [prop('habitat'), ['https://x.test/forest', 'https://x.test/wetland']] },
      { op: '>=', args: [prop('mass'), 1000] },
    ] });
    expect(filterParams(ix, filter)).toEqual([
      { vars: ['habitat'], rows: [{ habitat: { type: 'uri', value: 'https://x.test/forest' } }, { habitat: { type: 'uri', value: 'https://x.test/wetland' } }] },
      { vars: ['massMin', 'massMax'], rows: [{ massMin: { type: 'literal', value: '1000', datatype: 'http://www.w3.org/2001/XMLSchema#decimal' } }] },
    ]);
  });

  it('keeps the last value of a drill-down path', () => {
    const filter = JSON.stringify({ op: 'or', args: [
      { op: 'in', args: [prop('region'), ['https://x.test/asia']] },
      { op: 'and', args: [{ op: '=', args: [prop('region'), 'https://x.test/oceania'] }, { op: '=', args: [prop('country'), 'https://x.test/nz'] }] },
    ] });
    expect(filterParams(ix, filter)[0].rows.map(r => r.place?.value)).toEqual(['https://x.test/asia', 'https://x.test/nz']);
  });

  it('refuses an or across lists and a field it has no parameter for', () => {
    expect(() => filterParams(ix, JSON.stringify({ op: 'or', args: [{ op: '=', args: [prop('region'), 'a://x'] }, { op: '=', args: [prop('habitat'), 'a://y'] }] }))).toThrow(/OR/);
    expect(() => filterParams(ix, JSON.stringify({ op: '=', args: [prop('colour'), 'red'] }))).toThrow(/no parameter/);
  });

  it('walks chains of predicates and back along them', () => {
    const g = new TripleGraph(parseQuads(`@prefix : <https://x.test/> .
      :occ a :Occurrence ; :country :nz . :nz :broader :anz . :anz :broader :oceania . :s :bird :b1 .`));
    expect(g.path('https://x.test/occ', 'https://x.test/country', 'https://x.test/broader', 'https://x.test/broader')).toEqual(['https://x.test/oceania']);
    expect(g.instances('https://x.test/Occurrence')).toEqual(['https://x.test/occ']);
    expect(g.subjects('https://x.test/bird', 'https://x.test/b1')).toEqual(['https://x.test/s']);
  });
});

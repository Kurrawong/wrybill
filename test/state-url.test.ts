import { describe, expect, it } from 'vitest';
import { readSearchParams, writeSearchParams, type SearchUrlState } from '@wrybill/core';

/** A Lucene search form's filters, order and page in the address. */

const F = 'urn:jena:lucene:field#';
const fields = ['state', 'commodity', 'year', 'title', 'depth'].map(name => ({ iri: F + name, name }));
const SEP = '\u001f';
const empty = (): SearchUrlState => ({ ticked: new Map(), pairs: new Map(), levels: new Map(), ranges: new Map(), typed: new Map(), sort: '', order: 'asc', searchIn: '', page: 0 });

describe('search state in the address', () => {
  const state: SearchUrlState = {
    ...empty(),
    ticked: new Map([[F + 'state', new Set(['http://example.org/state/WA', 'http://example.org/state/NT'])]]),
    pairs: new Map([[F + 'state', new Set([`http://example.org/state/QLD${SEP}http://example.org/commodity/Coal`])]]),
    levels: new Map([[F + 'state', new Set([`${F}commodity${SEP}http://example.org/commodity/Coal`, `${F}year${SEP}a b`])]]),
    ranges: new Map([[F + 'year', { from: '1990', to: '' }], [F + 'depth', { from: '', to: '' }]]),
    typed: new Map([[F + 'title', 'a=b c']]),
    sort: F + 'year', order: 'desc', searchIn: F + 'title', page: 2,
  };

  it('writes field names, not IRIs, and keeps other parameters', () => {
    const p = writeSearchParams(new URLSearchParams('scope=lucene&q=gold&f=old=x'), state, fields, SEP);
    expect(p.get('scope')).toBe('lucene');
    expect(p.get('q')).toBe('gold');
    expect(p.getAll('f')).toEqual(['state=http://example.org/state/WA', 'state=http://example.org/state/NT']);
    expect(p.getAll('p')).toEqual(['state=http://example.org/state/QLD http://example.org/commodity/Coal']);
    expect(p.getAll('l')).toEqual(['state=commodity http://example.org/commodity/Coal', 'state=year a b']);
    // An empty range is not written.
    expect(p.getAll('r')).toEqual(['year=1990..']);
    expect(p.get('t')).toBe('title=a=b c');
    expect([p.get('sort'), p.get('order'), p.get('in'), p.get('page')]).toEqual(['year', 'desc', 'title', '3']);
  });

  it('reads back what it wrote', () => {
    const back = readSearchParams(writeSearchParams(new URLSearchParams(), state, fields, SEP), fields, SEP);
    expect(back).toEqual({ ...state, ranges: new Map([[F + 'year', { from: '1990', to: '' }]]) });
  });

  it('writes nothing for an empty state', () => {
    expect(writeSearchParams(new URLSearchParams('scope=lucene'), empty(), fields, SEP).toString()).toBe('scope=lucene');
  });

  it('skips what names no field of the index, or is malformed', () => {
    const s = readSearchParams(new URLSearchParams('f=nope=1&f=state=&f=noequals&p=state=onlyone&l=state=nope%20x&l=state=commodity&r=year=1990&sort=nope&order=desc&page=0&page=x'), fields, SEP);
    expect(s).toEqual(empty());
  });
});

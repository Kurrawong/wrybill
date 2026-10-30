import { QUERIES, literal, loadScheme, namedNode, prefixesFor, quad, substitute, table, type Quad, type Row, type Runner } from '@wrybill/core';
import { describe, expect, it } from 'vitest';


describe('substitute', () => {
  it('fills a one-variable VALUES slot matched by name', () => {
    const q = substitute('SELECT * { VALUES ?scheme { UNDEF } ?c ?p ?scheme }', { tables: [table('scheme', ['https://ex.org/s'])] });
    expect(q).toBe('SELECT * { VALUES ?scheme { <https://ex.org/s> } ?c ?p ?scheme }');
  });

  it('fills a tuple slot, leaves missing cells UNDEF and escapes literals', () => {
    const q = substitute('VALUES (?a ?b) { (UNDEF UNDEF) }', {
      tables: [{ vars: ['b', 'a'], rows: [{ a: { type: 'literal', value: 'say "hi"\n', lang: 'en' } }, { b: { type: 'uri', value: 'https://ex.org/x' } }] }],
    });
    expect(q).toBe('VALUES (?a ?b) { ("say \\"hi\\"\\n"@en UNDEF) (UNDEF <https://ex.org/x>) }');
  });

  it('leaves a slot with no argument as it is, and refuses an unusable IRI', () => {
    expect(substitute('VALUES ?x { UNDEF }')).toBe('VALUES ?x { UNDEF }');
    expect(() => substitute('VALUES ?x { UNDEF }', { tables: [table('x', ['https://ex.org/a b'])] })).toThrow();
  });

  it('fills named LIMIT and OFFSET, and uses the literal when no value is given', () => {
    expect(substitute('LIMIT 0001 OFFSET 0002', { limits: { 1: 50 }, offsets: { 2: 100 } })).toBe('LIMIT 50 OFFSET 100');
    expect(substitute('LIMIT 00010')).toBe('LIMIT 10');
  });

  it('fills the backend search text and scheme, and leaves ?in open when no scheme is given', () => {
    const q = { vars: ['q'], rows: [{ q: { type: 'literal' as const, value: 'gr"a' } }] };
    const all = substitute(QUERIES['wrybill-search'], { tables: [q], limits: { 1: 25 }, offsets: { 2: 0 } });
    expect(all).toContain('VALUES ?q { "gr\\"a" }');
    expect(all).toContain('VALUES ?in { UNDEF }');
    const one = substitute(QUERIES['wrybill-search-count'], { tables: [q, table('in', ['https://ex.org/s'])] });
    expect(one).not.toMatch(/UNDEF/);
  });

  it('leaves no parameter placeholders in wrybill queries once arguments are given', () => {
    const q = substitute(QUERIES['wrybill-scheme-concepts'], { tables: [table('scheme', ['https://ex.org/s'])], limits: { 1: 10 }, offsets: { 2: 0 } });
    expect(q).not.toMatch(/UNDEF|000\d/);
  });
});

describe('loadScheme', () => {
  const S = 'https://ex.org/s';
  const concept = (i: number): Quad[] => [
    quad(namedNode(`${S}/c${i}`), namedNode('http://www.w3.org/2004/02/skos/core#prefLabel'), literal(`C${i}`)),
    quad(namedNode(`${S}/c${i}`), namedNode('http://www.w3.org/2004/02/skos/core#inScheme'), namedNode(S)),
  ];

  it('pages until a page has fewer concepts than the page size', async () => {
    const calls: { limit?: number; offset?: number }[] = [];
    // Closure queries answer with ?s ?p ?o rows.
    const rows = (quads: Quad[]): Row[] => quads.map(q => ({
      s: { type: 'uri', value: q.subject.value }, p: { type: 'uri', value: q.predicate.value },
      o: q.object.termType === 'Literal' ? { type: 'literal', value: q.object.value } : { type: 'uri', value: q.object.value },
    }));
    const runner: Runner = {
      select: async (name, params) => {
        if (name === 'wrybill-scheme') return rows([quad(namedNode(S), namedNode('http://www.w3.org/2004/02/skos/core#prefLabel'), literal('S'))]);
        const limit = params!.limits![1], offset = params!.offsets![2];
        calls.push({ limit, offset });
        const ids = Array.from({ length: Math.max(0, Math.min(limit, 5 - offset)) }, (_, i) => offset + i);
        return rows(ids.flatMap(concept));
      },
      selectText: async () => [],
      constructText: async () => [],
      construct: async () => [],
    };
    const progress: number[] = [];
    const { quads, focus } = await loadScheme(runner, S, { pageSize: 2, onProgress: n => progress.push(n) });
    expect(calls).toEqual([{ limit: 2, offset: 0 }, { limit: 2, offset: 2 }, { limit: 2, offset: 4 }]);
    expect(progress).toEqual([2, 4, 5]);
    expect(new Set(quads.map(q => q.subject.value)).size).toBe(6);
    expect(focus).toEqual([0, 1, 2, 3, 4].map(i => `${S}/c${i}`));
  });

  it('uses the empty prefix for the scheme namespace, and no prefix when concepts live elsewhere', () => {
    const own = [0, 1, 2].flatMap(concept);
    expect(prefixesFor(S, own)['']).toBe(`${S}/`);
    const elsewhere = [quad(namedNode('https://other.org/x'), namedNode('http://www.w3.org/2004/02/skos/core#inScheme'), namedNode(S))];
    expect(prefixesFor(S, elsewhere)['']).toBeUndefined();
  });
});

import {
  BUNDLE, QUERIES, RuntimeRunner, SqlibRunner, buildBundle, callText, facetQuery, hitsQuery, lookupQuery, lucConfigQuery, schemeValuesQuery, table, toWire, verifyBundleIntegrity,
} from '@wrybill/core';
import { parseQuads } from '@wrybill/core/n3';
import { describe, expect, it, vi } from 'vitest';

const results = (bindings: object[]) => new Response(JSON.stringify({ head: { vars: [] }, results: { bindings } }), { headers: { 'Content-Type': 'application/sparql-results+json' } });

describe('the generated bundle', () => {
  it('matches queries.ts; run `pnpm bundle` after changing a query', async () => {
    expect(await buildBundle(QUERIES)).toEqual(BUNDLE);
  });

  it('passes the runtime checks and its hashes match the text', async () => {
    expect(() => new RuntimeRunner('https://ex.org/sparql', BUNDLE)).not.toThrow();
    await expect(verifyBundleIntegrity(BUNDLE)).resolves.toBeUndefined();
  });

  it('records each slot and page parameter', () => {
    expect(BUNDLE.queries['wrybill-scheme-concepts'].inferredInputs).toEqual([['scheme']]);
    expect(BUNDLE.queries['wrybill-scheme-concepts'].limitParameters).toEqual(['1']);
    expect(BUNDLE.queries['wrybill-scheme-concepts'].offsetParameters).toEqual(['2']);
    expect(BUNDLE.queries['wrybill-lucene-config'].queryType).toBe('CONSTRUCT');
  });
});

describe('RuntimeRunner', () => {
  const calls = [
    hitsQuery({ index: 'instance', text: 'br"olga', filter: '', sort: { field: 'urn:f', order: 'desc' }, limit: 5, offset: 10, matches: true }),
    facetQuery('instance', 'brolga', '{"op":"=","args":[]}', ['urn:f']),
    lookupQuery('reference', undefined, 'lithium', 100),
    lucConfigQuery('instance'),
    schemeValuesQuery(['https://ex.org/s'], 50),
  ];

  it('sends the same text as local substitution when every parameter is given', () => {
    const r = new RuntimeRunner('https://ex.org/sparql', BUNDLE);
    for (const c of calls) if ('name' in c) expect(r.text(c.name, c.params)).toBe(callText(c));
  });

  it('runs a named query against the endpoint and returns its rows', async () => {
    const sent: string[] = [];
    const fetch = (async (_url: string, init: RequestInit) => { sent.push(new URLSearchParams(String(init.body)).get('query') ?? String(init.body)); return results([{ entity: { type: 'uri', value: 'https://ex.org/a' } }]); }) as typeof globalThis.fetch;
    const r = new RuntimeRunner('https://ex.org/sparql', BUNDLE, { fetch });
    const c = calls[0] as { name: 'wrybill-lucene-hits-matches'; params: object };
    expect(await r.select(c.name, c.params)).toEqual([{ entity: { type: 'uri', value: 'https://ex.org/a' } }]);
    expect(sent[0]).toContain('VALUES ?text { "br\\"olga" }');
  });
});

describe('SqlibRunner', () => {
  it('posts the stored query id with the arguments to /execute, and text to /sparql', async () => {
    const posts: { url: string; body: Record<string, unknown> }[] = [];
    const fetch = (async (url: string, init: RequestInit) => { posts.push({ url, body: JSON.parse(String(init.body)) }); return results([]); }) as typeof globalThis.fetch;
    const r = new SqlibRunner({ api: 'https://sqlib.ex.org/api/', queries: { 'wrybill-scheme-concepts': 'urn:sqlib:query:1' }, backendId: 'urn:sqlib:backend:b', fetch });
    await r.select('wrybill-scheme-concepts', { tables: [table('scheme', ['https://ex.org/s'])], limits: { 1: 10 }, offsets: { 2: 20 } });
    expect(posts[0]).toEqual({
      url: 'https://sqlib.ex.org/api/execute',
      body: {
        targetId: 'urn:sqlib:query:1',
        backendId: 'urn:sqlib:backend:b',
        arguments: [{ head: { vars: ['scheme'] }, results: { bindings: [{ scheme: { type: 'uri', value: 'https://ex.org/s' } }] } }],
        limits: [{ name: '1', value: 10 }],
        offsets: [{ name: '2', value: 20 }],
      },
    });
    await r.selectText('SELECT * { VALUES ?x { UNDEF } }', { tables: [table('x', ['https://ex.org/x'])] });
    expect(posts[1].url).toBe('https://sqlib.ex.org/api/sparql');
    expect(posts[1].body).toMatchObject({ query: 'SELECT * { VALUES ?x { UNDEF } }', arguments: [{ head: { vars: ['x'] } }] });
    await expect(r.select('wrybill-schemes')).rejects.toThrow(/No sqlib query is mapped/);
  });

  it('maps names to stored queries from a library export bundle', async () => {
    const fetch = (async (url: string) => {
      expect(url).toBe('https://sqlib.ex.org/api/libraries/urn%3Asqlib%3Alibrary%3Aw/export-bundle');
      return new Response(JSON.stringify({ ...BUNDLE, queries: { 'wrybill-schemes': { ...BUNDLE.queries['wrybill-schemes'], sourceQuery: 'urn:sqlib:query:7' } } }));
    }) as typeof globalThis.fetch;
    const r = await SqlibRunner.forLibrary('https://sqlib.ex.org/api', 'urn:sqlib:library:w', { fetch });
    expect(r).toBeInstanceOf(SqlibRunner);
  });

  it('writes literals with their language or datatype', () => {
    expect(toWire({ tables: [{ vars: ['l'], rows: [{ l: { type: 'literal', value: 'x', lang: 'en' } }, { l: { type: 'literal', value: '5', datatype: 'urn:int' } }, {}] }] }).arguments[0].results.bindings)
      .toEqual([{ l: { type: 'literal', value: 'x', 'xml:lang': 'en' } }, { l: { type: 'literal', value: '5', datatype: 'urn:int' } }, {}]);
  });
});

describe('parseQuads', () => {
  it('keeps the prefixes a response declares', () => {
    const q = parseQuads('@prefix ex: <http://e/> . PREFIX luc: <urn:jena:lucene:index#>\nex:a ex:b ex:c .', 'https://ex.org/sparql');
    expect(q).toHaveLength(1);
    expect(q.prefixes).toEqual({ ex: 'http://e/', luc: 'urn:jena:lucene:index#' });
  });
});

describe('a request that fails without a status', () => {
  const E = 'https://ex.org/sparql';
  // fetch fails as a browser reports a CORS refusal, a dropped connection or a cut-off response.
  const failing = (ms: number) => async () => {
    now += ms;
    throw new TypeError('Failed to fetch');
  };
  let now = 0;

  it('is reported as unreachable when it fails at once, and as a timeout after 20 s or more', async () => {
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      await expect(new RuntimeRunner(E, BUNDLE, { fetch: failing(300) }).select('wrybill-schemes')).rejects.toThrow(`Could not reach ${E}. Check the URL, and that it allows requests from this page (CORS).`);
      await expect(new RuntimeRunner(E, BUNDLE, { fetch: failing(65_000) }).select('wrybill-schemes')).rejects.toThrow(`${E} gave no complete answer after 65 s.`);
    } finally { spy.mockRestore(); }
  });
});

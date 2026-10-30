import { readFileSync } from 'node:fs';
import {
  ALL_CONCEPTS, BUNDLE, ParseError, RuntimeRunner, SparqlError, UNSCHEMED, buildClassTree, buildTree, discover, firstItem, holds, loadItem, loadResource,
  prefixesOf, quadKey, saveSqlibQuery, storeSource, toTurtle, vocabOf, literal, namedNode, blankNode, quad, type Tree,
} from '@wrybill/core';
import { parseQuads, parseTurtle } from '@wrybill/core/n3';
import { describe, expect, it } from 'vitest';
import { storeRunner } from './store.ts';

const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const PREFIX = `PREFIX skos: <${SKOS}>\nPREFIX owl: <http://www.w3.org/2002/07/owl#>\nPREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>\nPREFIX ex: <https://ex.org/>\n`;
const read = (f: string) => readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8');
const shape = (t: Tree) => t.order.map(id => { const n = t.nodes.get(id)!; return `${id} ${n.parent} ${n.label} ${n.sub}`; });

describe('a Turtle file read through the store', () => {
  for (const [file, style] of [['rock-types.ttl', 'skos'], ['land-cover.ttl', 'skos'], ['boreholes.ttl', 'owl']] as const) {
    it(`draws ${file} as the whole-document reader does`, async () => {
      const text = read(file);
      const s = await storeSource(file, [{ content: text, graph: `urn:test:${file}` }], BUNDLE);
      const loaded = await loadItem(s.runner, firstItem(await discover(s.runner)));
      for (const lang of ['en', 'fr']) {
        const a = parseTurtle(text, { style, lang }), b = vocabOf(loaded, prefixesOf(loaded, s.prefixes), lang);
        expect(shape(buildTree(b, loaded.item.iri))).toEqual(shape(buildTree(a, loaded.item.iri)));
        if (style === 'owl') expect(shape(buildClassTree(b, loaded.item.iri))).toEqual(shape(buildClassTree(a, loaded.item.iri)));
      }
    });
  }
});

describe('discovery', () => {
  it('reads an ontology as the graph that declares it, beside schemes from other documents', async () => {
    const s = await storeSource('two', [
      { content: `${PREFIX}ex:s a skos:ConceptScheme . ex:a skos:inScheme ex:s ; skos:prefLabel "A" .`, graph: 'urn:test:vocab' },
      { content: `${PREFIX}ex:o a owl:Ontology . ex:C a owl:Class ; rdfs:subClassOf [ a owl:Restriction ; owl:onProperty ex:p ; owl:someValuesFrom ex:D ] .`, graph: 'urn:test:onto' },
    ], BUNDLE);
    const c = await discover(s.runner);
    expect(c.schemes.map(x => x.iri)).toEqual(['https://ex.org/s']);
    expect(c.ontologies.map(x => x.iri)).toEqual(['https://ex.org/o']);
    const onto = await loadItem(s.runner, { kind: 'ontology', iri: 'https://ex.org/o' });
    expect(onto.quads.some(q => q.subject.value === 'https://ex.org/a')).toBe(false);
    // The restriction's blank node and its triples hold together in one response.
    const restriction = onto.quads.find(q => q.predicate.value.endsWith('subClassOf'))!.object;
    expect(onto.quads.filter(q => q.subject.value === restriction.value)).toHaveLength(3);
  });

  it('opens the concepts in no scheme when a source has no schemes or ontologies', async () => {
    const runner = await storeRunner(`${PREFIX}ex:a a skos:Concept ; skos:prefLabel "A" . ex:b skos:broader ex:a ; skos:prefLabel "B" .`);
    const c = await discover(runner);
    expect(firstItem(c)).toEqual(UNSCHEMED);
    expect(holds(c, UNSCHEMED)).toBe(true);
    const loaded = await loadItem(runner, UNSCHEMED);
    expect(loaded.focus!.sort()).toEqual(['https://ex.org/a', 'https://ex.org/b']);
    const t = buildTree(vocabOf(loaded, prefixesOf(loaded), 'en'));
    expect(t.root).toBe(ALL_CONCEPTS);
    expect(t.nodes.get('https://ex.org/b')!.parent).toBe('https://ex.org/a');
  });

  it('takes a scheme\'s members from the closure query, including a concept reached through skos:broader that names another scheme', async () => {
    const runner = await storeRunner(`${PREFIX}ex:s1 a skos:ConceptScheme ; skos:hasTopConcept ex:a .
      ex:s2 a skos:ConceptScheme .
      ex:a skos:prefLabel "A" .
      ex:b skos:broader ex:a ; skos:inScheme ex:s2 ; skos:prefLabel "B" .`);
    const loaded = await loadItem(runner, { kind: 'scheme', iri: 'https://ex.org/s1' });
    const t = buildTree(vocabOf(loaded, prefixesOf(loaded), 'en'), 'https://ex.org/s1');
    expect(t.nodes.get('https://ex.org/b')?.parent).toBe('https://ex.org/a');
    // Concepts only named as the object of a link are not read as members.
    expect(vocabOf(loaded, {}, 'en').concepts.size).toBe(2);
  });
});

describe('loadResource', () => {
  it('reads a resource and the blank nodes under it, two deep', async () => {
    const runner = await storeRunner(`${PREFIX}ex:a skos:prefLabel "A" ; ex:addr [ ex:street "1 High St" ; ex:geo [ ex:lat 1 ] ] .`);
    const quads = await loadResource(runner, 'https://ex.org/a');
    expect(quads.map(q => q.predicate.value.replace('https://ex.org/', '')).sort()).toEqual(['addr', 'geo', 'lat', 'street', `${SKOS}prefLabel`].sort());
  });
});

describe('toTurtle', () => {
  it('writes Turtle that parses back to the same triples', () => {
    const s = namedNode('https://ex.org/a'), b = blankNode('x1');
    const quads = [
      quad(s, namedNode(`${SKOS}prefLabel`), literal('say "hi"\n\tnow\\', 'en')),
      quad(s, namedNode(`${SKOS}notation`), literal('7', namedNode('http://www.w3.org/2001/XMLSchema#integer'))),
      quad(s, namedNode('https://ex.org/odd'), namedNode('https://ex.org/x#y?z=1')),
      quad(s, namedNode('https://ex.org/local.'), literal('trailing dot')),
      quad(s, namedNode('https://ex.org/addr'), b),
      quad(b, namedNode('https://ex.org/street'), literal('1 High St')),
    ];
    const ttl = toTurtle(quads, { skos: SKOS, ex: 'https://ex.org/' });
    expect(ttl).toMatch(/^@prefix ex: <https:\/\/ex\.org\/> \.$/m);
    expect(ttl).not.toMatch(/ex:local\./);
    const back = parseQuads(ttl);
    // Blank node labels differ between the two, so each is compared as one placeholder.
    const blank = blankNode('_');
    const keys = (qs: typeof quads) => qs.map(q => quadKey(quad(
      q.subject.termType === 'BlankNode' ? blank : q.subject, q.predicate, q.object.termType === 'BlankNode' ? blank : q.object))).sort();
    expect(keys(back)).toEqual(keys(quads));
  });
});

describe('storeSource', () => {
  it('reports a Turtle error with its line', async () => {
    const e = await storeSource('bad', [{ content: `${PREFIX}ex:a ex:b ex:c .\nex:d ex:e .`, graph: 'urn:test:bad' }], BUNDLE).catch(x => x);
    expect(e).toBeInstanceOf(ParseError);
    expect((e as ParseError).line).toBe(6);
  });
});

describe('RuntimeRunner against an endpoint', () => {
  it('sends queries as a form POST, which needs no CORS preflight', async () => {
    const sent: { type: string | null; body: string }[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      sent.push({ type: new Headers(init.headers).get('content-type'), body: String(init.body) });
      return new Response(JSON.stringify({ head: { vars: [] }, results: { bindings: [] } }), { headers: { 'Content-Type': 'application/sparql-results+json' } });
    }) as typeof globalThis.fetch;
    const r = new RuntimeRunner('https://ex.org/sparql', BUNDLE, { fetch });
    await r.select('wrybill-schemes');
    await r.selectText('SELECT * { ?s ?p ?o } LIMIT 1');
    expect(sent.map(s => s.type)).toEqual(['application/x-www-form-urlencoded', 'application/x-www-form-urlencoded']);
    expect(new URLSearchParams(sent[1].body).get('query')).toBe('SELECT * { ?s ?p ?o } LIMIT 1');
  });

  it('reports an unreachable endpoint as a SparqlError', async () => {
    const fetch = (async () => { throw new TypeError('Failed to fetch'); }) as typeof globalThis.fetch;
    const e = await new RuntimeRunner('https://ex.org/sparql', BUNDLE, { fetch }).select('wrybill-schemes').catch(x => x);
    expect(e).toBeInstanceOf(SparqlError);
    expect((e as Error).message).toMatch(/^Could not reach https:\/\/ex\.org\/sparql/);
  });
});

describe('saveSqlibQuery', () => {
  it('creates a query in the library, then a version with the text; an existing query gets a version only', async () => {
    const posts: { url: string; body: unknown }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(url.endsWith('/queries') ? { id: 'urn:sqlib:query:9' } : { queryVersion: { id: 'urn:v' } }));
    }) as typeof globalThis.fetch;
    const o = { api: 'https://sqlib.ex.org/api/', library: 'urn:sqlib:library:w', name: 'Minimal', fetch };
    expect(await saveSqlibQuery('SELECT 1', o)).toBe('urn:sqlib:query:9');
    expect(posts).toEqual([
      { url: 'https://sqlib.ex.org/api/queries', body: { name: 'Minimal', isPartOf: ['urn:sqlib:library:w'] } },
      { url: 'https://sqlib.ex.org/api/queries/urn%3Asqlib%3Aquery%3A9/versions', body: { queryVersion: { queryString: 'SELECT 1' } } },
    ]);
    posts.length = 0;
    await saveSqlibQuery('SELECT 2', { ...o, queryId: 'urn:sqlib:query:9' });
    expect(posts.map(p => p.url)).toEqual(['https://sqlib.ex.org/api/queries/urn%3Asqlib%3Aquery%3A9/versions']);
  });
});

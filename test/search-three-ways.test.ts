import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUNDLE, InPageLucene, SparqlLucene, TripleGraph, storeSource, type SparqlSearch } from '../packages/core/src/index.ts';
import { parseQuads } from '../packages/core/src/n3.ts';
// @ts-expect-error: the demo's plain JavaScript module has no types.
import { documents } from '../demo/birds/search/birds.js';

/**
 * The birds search answered in JavaScript and in SPARQL, on a few triples whose answers can be
 * counted by hand: two occurrences, one in Australia and one in New Zealand; a resighting at an
 * Australian site; and a species recorded in both countries, which has a country but, as in the
 * birds index configuration, no subregion or region.
 */
const DATA = `@prefix bird: <https://example.org/birds/def/> .
@prefix skos: <http://www.w3.org/2004/02/skos/core#> .
@prefix r: <https://example.org/birds/vocab/region/> .
@prefix : <https://x.test/> .
r:au skos:broader r:anz . r:nz skos:broader r:anz . r:anz skos:broader r:oceania .
:occ1 a bird:Occurrence ; bird:country r:au .
:occ2 a bird:Occurrence ; bird:country r:nz .
:site1 a bird:Site ; bird:country r:au .
:band1 a bird:BandedBird ; bird:bandedAt :site1 .
:res1 a bird:Resighting ; bird:bird :band1 ; bird:site :site1 .
:sp1 a bird:Species ; bird:recordedIn r:au, r:nz .
`;

const F = 'https://example.org/birds/index/field#';
const R = 'https://example.org/birds/vocab/region/';
const CONFIG = `@prefix idx: <urn:jena:lucene:index#> .
@prefix text: <http://jena.apache.org/text#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix field: <${F}> .
@prefix dim: <https://example.org/birds/index/dimension#> .
@prefix bird: <https://example.org/birds/def/> .
<urn:birds> a text:TextIndexShacl ; text:indexId "birds" ; text:shapes ( <urn:s> ) .
<urn:s> sh:targetClass bird:Species, bird:Occurrence, bird:Site, bird:Resighting, bird:BandedBird ;
  idx:facetHierarchy dim:geography ;
  sh:property [ idx:field field:region ; sh:path bird:x ], [ idx:field field:subregion ; sh:path bird:x ], [ idx:field field:country ; sh:path bird:x ] .
field:region idx:fieldName "region" ; idx:fieldType idx:KeywordField ; idx:facetable true ; idx:multiValued true .
field:subregion idx:fieldName "subregion" ; idx:fieldType idx:KeywordField ; idx:facetable true ; idx:multiValued true .
field:country idx:fieldName "country" ; idx:fieldType idx:KeywordField ; idx:facetable true ; idx:multiValued true .
dim:geography idx:levels ( field:region field:subregion field:country ) .
`;

const eq = (field: string, v: string) => ({ op: '=', args: [{ property: F + field }, R + v] });
/** The filter the page sends for ticked countries under Oceania > Australia and New Zealand. */
const ticked = (...countries: string[]) => {
  const paths = countries.map(c => ({ op: 'and', args: [eq('region', 'oceania'), eq('subregion', 'anz'), eq('country', c)] }));
  return JSON.stringify(paths.length > 1 ? { op: 'or', args: paths } : paths[0]);
};

async function runners() {
  const store = await storeSource('t', [{ content: DATA, graph: 'urn:t' }], BUNDLE);
  const config = parseQuads(CONFIG);
  const queries = JSON.parse(readFileSync(new URL('../demo/birds/search/queries.json', import.meta.url), 'utf8')) as SparqlSearch;
  const graph = new TripleGraph(parseQuads(DATA));
  return {
    javascript: new InPageLucene(store.runner, config, async () => graph, documents),
    sparql: new SparqlLucene(store.runner, config, queries),
  };
}

const lit = (value: string) => ({ type: 'literal' as const, value });
const args = (o: Record<string, string>) => ({ tables: Object.entries(o).map(([k, v]) => ({ vars: [k], rows: [{ [k]: lit(v) }] })) });

async function hits(r: InPageLucene | SparqlLucene, filter: string): Promise<string[]> {
  const rows = await r.select('wrybill-lucene-hits', args({ index: 'birds', fields: 'default', text: '', filter, sort: '', limit: '100', offset: '0' }));
  return [...new Set(rows.map(x => x.entity!.value.replace('https://x.test/', '')))].sort();
}

async function facet(r: InPageLucene | SparqlLucene, filter: string): Promise<Record<string, number>> {
  const rows = await r.select('wrybill-lucene-facets', args({ index: 'birds', fields: 'default', text: '', facets: JSON.stringify(['https://example.org/birds/index/dimension#geography']), filter, maxValues: '0' }));
  return Object.fromEntries(rows.map(x => [x.value!.value.replace(R, ''), Number(x.count!.value)]));
}

describe('the birds search, by hand-countable data', () => {
  it.each(['javascript', 'sparql'] as const)('%s: Australia alone is the occurrence, the site and the two records at that site', async way => {
    const r = (await runners())[way];
    expect(await hits(r, ticked('au'))).toEqual(['band1', 'occ1', 'res1', 'site1']);
  });

  it.each(['javascript', 'sparql'] as const)('%s: Australia or New Zealand adds the other occurrence, and no more than the Oceania count', async way => {
    const r = (await runners())[way];
    expect(await hits(r, ticked('au', 'nz'))).toEqual(['band1', 'occ1', 'occ2', 'res1', 'site1']);
    expect(await facet(r, '')).toEqual({ oceania: 5 });
  });

  it.each(['javascript', 'sparql'] as const)('%s: counts under Australia and New Zealand', async way => {
    const r = (await runners())[way];
    expect(await facet(r, JSON.stringify({ op: 'and', args: [eq('region', 'oceania'), eq('subregion', 'anz')] }))).toEqual({ au: 4, nz: 1 });
  });
});

/**
 * Writes a sqlib library manifest for the birds demo's sqlib site: wrybill's named queries, the
 * search page's SPARQL scope queries (demo/birds/search/queries.json) under searchQueryName, each
 * with a default argument set, the birds data as data graphs, and one in-memory Oxigraph backend
 * over them. sqlib's demo/scripts/seed-library.mjs reads it.
 *
 * Usage: node manifest.ts <site-dir> <out-dir>
 *
 * The data files are the ones the site's wrybill.json lists, read from the site. They all go into
 * the backend's default graph, so a query sees them together, as it does in the page.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUERIES } from '../../../packages/core/src/sparql/queries.ts';
import { searchQueryName } from '../../../packages/core/src/facet/sparql-search.ts';

const [site, out] = process.argv.slice(2);
if (!site || !out) { console.error('usage: node manifest.ts <site-dir> <out-dir>'); process.exit(2); }

const LIBRARY = 'urn:sqlib:library:wrybill';
const BACKEND = 'urn:sqlib:backend:wrybill-birds';

const data: string[] = JSON.parse(readFileSync(join(site, 'wrybill.json'), 'utf8')).data;
mkdirSync(join(out, 'graphs'), { recursive: true });
mkdirSync(join(out, 'queries'), { recursive: true });

const dataGraphs = data.map((file, i) => {
  const name = file.replace(/^birds\//, '');
  const local = `graphs/${i}-${name.replace(/\//g, '-')}`;
  writeFileSync(join(out, local), readFileSync(join(site, file)));
  return { key: `g${i}`, name, description: `The birds dataset's ${name}.`, file: local, contentFormat: file.endsWith('.nt') ? 'application/n-triples' : 'text/turtle' };
});

const queries = Object.entries(QUERIES).map(([name, text]) => {
  const file = `queries/${name}.rq`;
  writeFileSync(join(out, file), text);
  return { id: `urn:sqlib:query:${name}`, name, description: `The query wrybill runs as ${name}.`, file, defaultBackend: BACKEND };
});

/** A table argument of one variable, for an argument set. */
const tuple = (variable: string, type: 'uri' | 'literal', values: string[]) => ({ variables: [variable], rows: values.map(value => ({ values: { [variable]: { type, value } } })) });
const FIRST_PAGE = [{ parameterKind: 'limit', parameterName: '1', numericValue: 10 }, { parameterKind: 'offset', parameterName: '2', numericValue: 0 }];
const OCEANIA = 'https://example.org/birds/vocab/region/m49-009';
const argumentSets: object[] = [];

// Each search query opens in sqlib's web app with an argument set that gives rows: records in
// Oceania for the birds index, the text "kiwi" for its matches and for the vocab index.
const search = JSON.parse(readFileSync(new URL('../search/queries.json', import.meta.url), 'utf8')) as Record<string, { queries: Record<string, string> }>;
for (const [index, { queries: byRole }] of Object.entries(search)) {
  for (const [role, text] of Object.entries(byRole)) {
    const name = searchQueryName(index, role);
    const file = `queries/${name}.rq`;
    writeFileSync(join(out, file), text);
    const paged = role === 'hits' || role.startsWith('sort:');
    const kiwi = index !== 'birds' || role === 'matches';
    argumentSets.push({
      key: `${name}-default`,
      name: kiwi ? 'Text "kiwi"' : 'Oceania',
      description: kiwi ? 'Values that hold "kiwi".' : paged ? 'Records in Oceania, ten to a page.' : 'Records in Oceania.',
      targetId: `urn:sqlib:query:${name}`,
      scope: 'query',
      tupleBindings: [kiwi ? tuple('text', 'literal', ['kiwi']) : tuple('place', 'uri', [OCEANIA])],
      scalarBindings: paged ? FIRST_PAGE : [],
    });
    queries.push({ id: `urn:sqlib:query:${name}`, name, description: `The search page's ${role.replace(/https:\/\/example\.org\/birds\/index\/field#/, '')} query on the ${index} index, in the SPARQL scope.`, file, defaultBackend: BACKEND, browserDefaultArgumentSet: `${name}-default` });
  }
}

const seed = {
  library: { id: LIBRARY, name: 'wrybill', slug: 'wrybill', publishAll: true, description: 'The named queries wrybill runs, and the birds search page\'s queries, over the birds dataset.', defaultBackend: BACKEND },
  dataGraphs,
  backends: [{
    id: BACKEND,
    name: 'Birds',
    description: 'An in-process Oxigraph store with the birds dataset in the default graph.',
    backendType: 'oxigraphMemory',
    oxigraphConfig: { storeType: 'ephemeral', mode: 'ephemeral', sources: dataGraphs.map(g => ({ dataGraphId: g.key })) },
  }],
  queries,
  argumentSets,
};
writeFileSync(join(out, 'seed.json'), JSON.stringify(seed, null, 2) + '\n');
console.log(`manifest: ${queries.length} queries, ${dataGraphs.length} data graphs in ${out}`);

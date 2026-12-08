/**
 * Writes a sqlib library manifest for the birds demo's sqlib site: wrybill's named queries, the
 * birds data as data graphs, and one in-memory Oxigraph backend over them. sqlib's
 * demo/scripts/seed-library.mjs reads it.
 *
 * Usage: node manifest.ts <site-dir> <out-dir>
 *
 * The data files are the ones the site's wrybill.json lists, read from the site. They all go into
 * the backend's default graph, so a query sees them together, as it does in the page.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUERIES } from '../../../packages/core/src/sparql/queries.ts';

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

const seed = {
  library: { id: LIBRARY, name: 'wrybill', slug: 'wrybill', publishAll: true, description: 'The named queries wrybill runs, over the birds dataset.', defaultBackend: BACKEND },
  dataGraphs,
  backends: [{
    id: BACKEND,
    name: 'Birds',
    description: 'An in-process Oxigraph store with the birds dataset in the default graph.',
    backendType: 'oxigraphMemory',
    oxigraphConfig: { storeType: 'ephemeral', mode: 'ephemeral', sources: dataGraphs.map(g => ({ dataGraphId: g.key })) },
  }],
  queries,
};
writeFileSync(join(out, 'seed.json'), JSON.stringify(seed, null, 2) + '\n');
console.log(`manifest: ${queries.length} queries, ${dataGraphs.length} data graphs in ${out}`);

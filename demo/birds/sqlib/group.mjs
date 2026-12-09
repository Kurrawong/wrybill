/**
 * Adds the birds search query group to the seeded wrybill library, over a sqlib API with writes
 * open: a router query that names the search query for a role, and a dynamic query node that runs
 * it with the page's filters. Also gives the group and each birds search query a default argument
 * set, which sqlib's web app selects when it opens one.
 *
 * Usage: node group.mjs <api>
 *
 * The router reads only its own VALUES table, so it runs on an empty in-memory store. Its table
 * names query versions, which exist only once the library is seeded, so this runs after
 * demo/scripts/seed-library.mjs.
 */
import { readFileSync } from 'node:fs';

const api = process.argv[2]?.replace(/\/$/, '');
if (!api) { console.error('usage: node group.mjs <api>'); process.exit(2); }
const enc = encodeURIComponent;
async function call(method, path, body) {
  const r = await fetch(api + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${(await r.text()).slice(0, 400)}`);
  return r.status === 204 ? null : r.json();
}

const LIBRARY = 'urn:sqlib:library:wrybill';
const BIRDS = 'urn:sqlib:backend:wrybill-birds';
const EMPTY = 'urn:sqlib:backend:empty';
const GROUP = 'urn:sqlib:query-group:birds-search';
const F = 'https://example.org/birds/index/field#';
const OCEANIA = 'https://example.org/birds/vocab/region/m49-009';
const roleSlug = role => role.replaceAll(F, '').replace(/:/g, '-');
const queryId = (index, role) => `urn:sqlib:query:birds-search-${index}-${roleSlug(role)}`;
const roles = Object.keys(JSON.parse(readFileSync(new URL('../search/queries.json', import.meta.url), 'utf8')).birds.queries);

async function current(id) {
  const q = await call('GET', `/queries/${enc(id)}`);
  const v = await call('GET', `/queries/${enc(id)}/versions/${q.currentVersionNumber}`);
  return { id: q.currentVersion, outputs: v.queryVersion.inferredOutputs ?? [] };
}

await call('POST', '/backends', {
  id: EMPTY, name: 'Empty store', description: 'An in-memory Oxigraph store with no data, for queries that read only their own VALUES.',
  backendType: 'oxigraphMemory', oxigraphConfig: JSON.stringify({ storeType: 'ephemeral', mode: 'ephemeral', sources: [] }),
});

const versions = Object.fromEntries(await Promise.all(roles.map(async r => [roleSlug(r), (await current(queryId('birds', r))).id])));
const ROUTER = 'urn:sqlib:query:birds-search-router';
await call('POST', '/queries', { id: ROUTER, name: 'birds-search-router', description: 'The birds search query for a role (?role, such as count, hits, sort-mass-desc or facet-region), as a query version IRI. It reads only its own table, so it runs on the empty store.', isPartOf: [LIBRARY], defaultBackend: EMPTY });
await call('POST', `/queries/${enc(ROUTER)}/versions`, { queryVersion: { comment: 'One row per role of the birds index.', queryString: `SELECT ?q WHERE {
  VALUES ?role { UNDEF }
  VALUES (?role ?q) {
${Object.entries(versions).map(([r, v]) => `    ("${r}" <${v}>)`).join('\n')}
  }
}
` } });

const router = await current(ROUTER);
const hits = await current(queryId('birds', 'hits'));
await call('POST', '/query-groups', { id: GROUP, name: 'Birds search', description: 'The birds search page through one target: ?role picks the query, and the filter tables go to it. The dynamic node is declared with the hits query, whose filter slots every search query shares.', isPartOf: LIBRARY });
const T = 'urn:ui-temp:';
const v = await call('POST', `/query-groups/${enc(GROUP)}/versions`, {
  queryGroupVersion: { comment: 'Router on the empty store, then the chosen search query on the birds store.' },
  endNode: { mediaType: 'application/sparql-results+json' },
  executionNodes: [
    { id: `${T}router`, nodeType: 'QueryNode', queryId: router.id, backendId: EMPTY },
    { id: `${T}search`, nodeType: 'DynamicQueryNode', queryId: hits.id, backendId: BIRDS, inputs: [`${T}query`] },
  ],
  queryIdInputs: [{ id: `${T}query`, name: 'query' }],
  edges: [
    { id: `${T}e1`, sourceNodeId: 'urn:__START__', targetNodeId: `${T}router`, dataFlowType: 'CONTROL_FLOW' },
    { id: `${T}e2`, sourceNodeId: `${T}router`, targetNodeId: `${T}search`, dataFlowType: 'QUERY_ID', sourceOutputId: router.outputs[0], targetInputId: `${T}query` },
    { id: `${T}e3`, sourceNodeId: `${T}search`, targetNodeId: 'urn:__END__', dataFlowType: 'VARIABLE_BINDINGS', sourceOutputId: hits.outputs[0], targetInputId: hits.outputs[0] },
  ],
});
await call('PUT', `/query-groups/${enc(GROUP)}`, { name: 'Birds search', isPartOf: LIBRARY, currentVersion: v.queryGroupVersion.id });

/** One default argument set for a query or the group, selected when sqlib's web app opens it. */
async function defaults(targetId, scope, name, description, tuples, page) {
  const bindings = {
    tupleBindings: tuples.map(([variable, type, values]) => ({ variables: [variable], rows: values.map(value => ({ values: { [variable]: { type, value } } })) })),
    scalarBindings: page ? [{ parameterKind: 'limit', parameterName: '1', numericValue: 10 }, { parameterKind: 'offset', parameterName: '2', numericValue: 0 }] : [],
  };
  const set = await call('POST', '/argument-sets', { name, description, libraryId: LIBRARY, targetId, scope, ...bindings });
  await call('POST', `/argument-sets/${enc(set.id)}/versions`, bindings);
  await call('PUT', `/${scope === 'queryGroup' ? 'query-groups' : 'queries'}/${enc(targetId)}/browser-defaults`, { argumentSet: set.id, dataGraphs: [] });
}

const place = ['place', 'uri', [OCEANIA]];
await defaults(GROUP, 'queryGroup', 'Oceania, first page', 'Hits in Oceania, ten to a page.', [['role', 'literal', ['hits']], place], true);
for (const role of roles) {
  const r = roleSlug(role);
  if (r === 'matches') await defaults(queryId('birds', role), 'query', 'Text "kiwi"', 'Values that hold "kiwi", of any entity.', [['text', 'literal', ['kiwi']]]);
  else await defaults(queryId('birds', role), 'query', 'Oceania', r === 'hits' || r.startsWith('sort') ? 'Oceania, ten to a page.' : 'Records in Oceania.', [place], r === 'hits' || r.startsWith('sort'));
}
for (const role of ['hits', 'count']) await defaults(queryId('vocab', role), 'query', 'Text "kiwi"', 'Concepts whose labels or definition hold "kiwi".', [['text', 'literal', ['kiwi']]], role === 'hits');
console.log(`group ${GROUP}: router over ${roles.length} roles; default argument sets for the group and ${roles.length + 2} queries`);

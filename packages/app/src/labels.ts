import { createLabelClient, type LabelClient, type LabelDoc } from '@rdf-label-cache/client';
import { table, type Runner } from '@wrybill/core';
import { runnerFor } from './runner.ts';

/**
 * Labels for IRIs, following the RDF Label Cache pattern: one cacheable request per IRI, at most
 * a few in flight, with language fallback and label-property order done by
 * @rdf-label-cache/client.
 *
 * The client's `fetch` is answered here, per IRI, in this order:
 * 1. the browser's Cache API;
 * 2. the current SPARQL endpoint, with one query for that IRI's labels, so labels the data defines
 *    win;
 * 3. a deployed label cache (LABEL_CACHE), which holds labels for common vocabularies such as
 *    SKOS, DCTERMS, DCAT and schema.org that endpoints rarely hold themselves.
 * Answers from both are kept in the Cache API, so each IRI is looked up once per browser.
 */

/** The label cache used when the endpoint has no label. Set it to '' to use the endpoint only. */
export let LABEL_CACHE = 'https://label-cache-demo.dhabgood.workers.dev';
export const setLabelCache = (base: string) => { LABEL_CACHE = base.replace(/\/+$/, ''); };

const CACHE = 'wrybill-labels-v2';
// Version 1 cached misses before the label-cache fallback existed; drop it.
if ('caches' in globalThis) caches.delete('wrybill-labels-v1').catch(() => {});
const FOUND_TTL = 7 * 24 * 3600 * 1000;
const MISSING_TTL = 24 * 3600 * 1000;
const STAMP = 'x-wrybill-cached-at';

/** Label-cache term aliases for the predicates the label query asks for. */
const TERMS: Record<string, string> = {
  'http://www.w3.org/2004/02/skos/core#prefLabel': 'prefLabel',
  'http://www.w3.org/2000/01/rdf-schema#label': 'label',
  'http://purl.org/dc/terms/title': 'title',
  'https://schema.org/name': 'name',
  'http://www.w3.org/2004/02/skos/core#definition': 'definition',
};

async function fromCache(key: string): Promise<Response | undefined> {
  if (!('caches' in globalThis)) return undefined;
  try {
    const res = await (await caches.open(CACHE)).match(key);
    if (!res) return undefined;
    const age = Date.now() - Number(res.headers.get(STAMP) ?? 0);
    return age < (res.ok ? FOUND_TTL : MISSING_TTL) ? res : undefined;
  } catch { return undefined; }
}

/** Stores a document, or a miss when `doc` is null, and returns it as a Response. */
async function store(key: string, doc: LabelDoc | null): Promise<Response> {
  const headers = { 'content-type': 'application/ld+json', [STAMP]: String(Date.now()) };
  const res = doc ? new Response(JSON.stringify(doc), { status: 200, headers }) : new Response(null, { status: 404, headers });
  if ('caches' in globalThis) {
    try { await (await caches.open(CACHE)).put(key, res.clone()); } catch { /* storage unavailable: just uncached */ }
  }
  return res;
}

const docOf = async (res: Response): Promise<LabelDoc | null> => (res.ok ? res.json() as Promise<LabelDoc> : null);

type LabelRow = Awaited<ReturnType<Runner['select']>>[number];
/** IRIs waiting for their label rows, by runner, until the next batch is sent. */
const waiting = new Map<Runner, Map<string, { resolve: (rows: LabelRow[]) => void; reject: (e: unknown) => void }[]>>();
/** The most IRIs one label query asks about. */
const BATCH = 200;

/**
 * An IRI's rows of the wrybill-labels query. The IRIs asked for within one turn of the event loop
 * go to the source in one query, in batches of BATCH: a page that draws hundreds of names sends a
 * few queries, not one per name, which matters most for a store in the page, whose queries run on
 * the page's own thread.
 */
function labelRows(runner: Runner, iri: string): Promise<LabelRow[]> {
  return new Promise((resolve, reject) => {
    let queue = waiting.get(runner);
    if (!queue) {
      waiting.set(runner, (queue = new Map()));
      setTimeout(() => void flush(runner), 10);
    }
    queue.set(iri, [...(queue.get(iri) ?? []), { resolve, reject }]);
  });
}

async function flush(runner: Runner) {
  const queue = waiting.get(runner);
  waiting.delete(runner);
  if (!queue) return;
  const iris = [...queue.keys()];
  for (let i = 0; i < iris.length; i += BATCH) {
    const part = iris.slice(i, i + BATCH);
    try {
      const by = new Map<string, LabelRow[]>(part.map(x => [x, []]));
      for (const r of await runner.select('wrybill-labels', { tables: [table('resource', part)] })) by.get(r.resource?.value ?? '')?.push(r);
      for (const x of part) for (const w of queue.get(x)!) w.resolve(by.get(x)!);
    } catch (e) {
      for (const x of part) for (const w of queue.get(x)!) w.reject(e);
    }
  }
}

/**
 * The endpoint's labels for an IRI, in every language, as a label-cache document. The answer does
 * not depend on the requested language, so it is cached per IRI and the client's language
 * fallback costs no second query. Throws when the endpoint fails, so the failure is not cached.
 */
async function endpointDoc(runner: Runner, key: string, iri: string): Promise<LabelDoc | null> {
  const hit = await fromCache(key);
  if (hit) return docOf(hit);
  let doc: LabelDoc | null = null;
  for (const r of await labelRows(runner, iri)) {
    const term = r.p && TERMS[r.p.value];
    if (!term || !r.label) continue;
    doc ??= { '@id': iri };
    const map = (doc[term] ??= {}) as Record<string, string | string[]>;
    const lang = r.label['xml:lang'] || '@none';
    const prev = map[lang];
    map[lang] = prev === undefined ? r.label.value : ([] as string[]).concat(prev, r.label.value);
  }
  await store(key, doc);
  return doc;
}

/** The label cache's document for one (IRI, language) request, or null. Network failures are misses. */
async function labelCacheDoc(search: string): Promise<LabelDoc | null> {
  if (!LABEL_CACHE) return null;
  const url = `${LABEL_CACHE}/label${search}`;
  const hit = await fromCache(url);
  if (hit) return docOf(hit);
  let res: Response;
  try { res = await fetch(url, { headers: { Accept: 'application/ld+json' } }); } catch { return null; }
  if (!res.ok && res.status !== 404) return null;
  const doc = res.ok ? await res.json() as LabelDoc : null;
  await store(url, doc);
  return doc;
}

/** Answers one label-cache request, `{base}/label?iri=…&lang=…`. */
function labelFetch(endpoint: string | undefined): typeof fetch {
  const runner = endpoint ? runnerFor(endpoint) : undefined;
  return async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const iri = url.searchParams.get('iri');
    if (!iri) return new Response(null, { status: 404 });
    let doc: LabelDoc | null = null;
    if (runner) {
      try {
        doc = await endpointDoc(runner, `${url.origin}${url.pathname.replace(/\/label$/, '')}/endpoint?iri=${encodeURIComponent(iri)}`, iri);
      } catch {
        doc = null; // The endpoint failed; the label cache can still answer.
      }
    }
    doc ??= await labelCacheDoc(url.search);
    return doc
      ? new Response(JSON.stringify(doc), { status: 200, headers: { 'content-type': 'application/ld+json' } })
      : new Response(null, { status: 404 });
  };
}

const clients = new Map<string, LabelClient>();

/** A label client for an endpoint, or for the label cache alone when there is none. Requests are keyed under a base made from the endpoint URL. */
export function labelClient(endpoint?: string): LabelClient {
  const id = endpoint ?? '';
  let c = clients.get(id);
  if (!c) {
    c = createLabelClient({
      base: `https://labels.wrybill.invalid/${encodeURIComponent(id)}`,
      fetch: labelFetch(endpoint),
      // Endpoint lookups are batched (labelRows), so many can be asked for at once.
      concurrency: 64,
      cache: false,
    });
    clients.set(id, c);
  }
  return c;
}

/** Answers labelsFor has given in this page load, by endpoint, language and IRI: a label, or null for none. */
const answered = new Map<string, string | null>();
const answerKey = (endpoint: string | undefined, lang: string, iri: string) => `${endpoint ?? ''}\u0000${lang}\u0000${iri}`;

/**
 * The label labelsFor already found for an IRI in this page load: the label, null when it found
 * none, undefined when it has not been asked. A page draws a known label at once with this, and
 * waits only for the IRIs it has not seen.
 */
export const labelNow = (endpoint: string | undefined, iri: string, lang: string): string | null | undefined => answered.get(answerKey(endpoint, lang, iri));

/** Labels for many IRIs in one language, falling back as the label cache does. Missing ones are absent. */
export async function labelsFor(endpoint: string | undefined, iris: string[], lang: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(iris)];
  if (!unique.length) return out;
  const found = await labelClient(endpoint).resolveMany(unique, { lang });
  for (const [iri, label] of Object.entries(found)) if (label) out.set(iri, label);
  for (const iri of unique) answered.set(answerKey(endpoint, lang, iri), out.get(iri) ?? null);
  return out;
}

/** Empties the label cache, for when labels have changed at the endpoint. */
export async function clearLabels(): Promise<void> {
  answered.clear();
  if ('caches' in globalThis) await caches.delete(CACHE);
}

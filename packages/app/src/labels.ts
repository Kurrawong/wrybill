import { createLabelClient, type LabelClient, type LabelDoc } from '@rdf-label-cache/client';
import { EndpointRunner, table } from '@wrybill/core';

/**
 * Labels for IRIs, following the RDF Label Cache pattern: one cacheable request per IRI, at most
 * a few in flight, language fallback and label-property order done by @rdf-label-cache/client.
 *
 * There is no label-cache deployment yet, so the client's `fetch` is answered here instead: each
 * request becomes one SPARQL query for that IRI's labels against the current endpoint, and the
 * answer is shaped like a label-cache document. Answers are kept in the browser's Cache API, so a
 * later request for the same IRI does not reach the endpoint. Pointing `base` at a deployed label
 * cache and dropping the custom `fetch` would serve the same calls from the CDN.
 */

const CACHE = 'wrybill-labels-v1';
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

async function cached(url: string): Promise<Response | undefined> {
  if (!('caches' in globalThis)) return undefined;
  try {
    const res = await (await caches.open(CACHE)).match(url);
    if (!res) return undefined;
    const age = Date.now() - Number(res.headers.get(STAMP) ?? 0);
    return age < (res.ok ? FOUND_TTL : MISSING_TTL) ? res : undefined;
  } catch { return undefined; }
}

async function remember(url: string, res: Response): Promise<void> {
  if (!('caches' in globalThis)) return;
  try { await (await caches.open(CACHE)).put(url, res); } catch { /* storage unavailable: just uncached */ }
}

/** Answers one label-cache request, `{base}/label?iri=…`, with a SPARQL query. */
function sparqlFetch(endpoint: string): typeof fetch {
  const runner = new EndpointRunner(endpoint);
  return async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const hit = await cached(url);
    if (hit) return hit;
    const iri = new URL(url).searchParams.get('iri');
    if (!iri) return new Response(null, { status: 404 });
    let doc: LabelDoc | null = null;
    try {
      const rows = await runner.select('wrybill-labels', { tables: [table('resource', [iri])] });
      for (const r of rows) {
        const term = r.p && TERMS[r.p.value];
        if (!term || !r.label) continue;
        doc ??= { '@id': iri };
        const map = (doc[term] ??= {}) as Record<string, string | string[]>;
        const key = r.label['xml:lang'] || '@none';
        const prev = map[key];
        map[key] = prev === undefined ? r.label.value : ([] as string[]).concat(prev, r.label.value);
      }
    } catch {
      // The endpoint failed: answer a miss without caching it, so a later request retries.
      return new Response(null, { status: 503 });
    }
    const headers = { 'content-type': 'application/ld+json', [STAMP]: String(Date.now()) };
    const res = doc ? new Response(JSON.stringify(doc), { status: 200, headers }) : new Response(null, { status: 404, headers });
    await remember(url, res.clone());
    return res;
  };
}

const clients = new Map<string, LabelClient>();

/** A label client for an endpoint. Requests are keyed under a base made from the endpoint URL. */
export function labelClient(endpoint: string): LabelClient {
  let c = clients.get(endpoint);
  if (!c) {
    c = createLabelClient({
      base: `https://labels.wrybill.invalid/${encodeURIComponent(endpoint)}`,
      fetch: sparqlFetch(endpoint),
      concurrency: 6,
      cache: false,
    });
    clients.set(endpoint, c);
  }
  return c;
}

/** Labels for many IRIs in one language, falling back as the label cache does. Missing ones are absent. */
export async function labelsFor(endpoint: string, iris: string[], lang: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(iris)];
  if (!unique.length) return out;
  const found = await labelClient(endpoint).resolveMany(unique, { lang });
  for (const [iri, label] of Object.entries(found)) if (label) out.set(iri, label);
  return out;
}

/** Empties the label cache, for when labels have changed at the endpoint. */
export async function clearLabels(): Promise<void> {
  if ('caches' in globalThis) await caches.delete(CACHE);
}

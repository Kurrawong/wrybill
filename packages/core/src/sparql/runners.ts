import { fromBundle, httpExecutor, type ExportBundle, type Executor, type QueryLibrary, type RdfPayload, type SparqlSelectResults, type TermValue, type WireArgumentSet } from '@sparql-query-lib/runtime';
import { SparqlError, parseRdf, type ParsedQuads, type Row, type Runner } from './client.ts';
import { substitute, type Parameters, type Term } from './params.ts';
import { parseTsvResults } from './tabular.ts';

/**
 * The runners. Each implements `Runner`, so a page takes any of them:
 *
 * - `RuntimeRunner` applies arguments with `@sparql-query-lib/runtime` from an export bundle,
 *   and hands the query to an executor: a SPARQL endpoint over HTTP, or a store in the page
 *   (see store.ts).
 * - `SqlibRunner` sends the query name and arguments to a sqlib server, which runs its stored
 *   query against one of its backends.
 *
 * The queries whose text is not in the bundle or the library (see "Queries that are not in the
 * library" in docs/architecture.md) go through `selectText` and `constructText`: substituted by
 * wrybill's `substitute` for `RuntimeRunner`, and sent to sqlib's `POST /sparql` by `SqlibRunner`.
 */

/** wrybill's parameters in the form sqlib's API and runtime take: SPARQL Results JSON per slot, and named page values. */
export function toWire(params: Parameters = {}): { arguments: WireArgumentSet[]; limits: { name: string; value: number }[]; offsets: { name: string; value: number }[] } {
  const term = (t: Term): TermValue => (t.type === 'uri'
    ? { type: 'uri', value: t.value }
    : { type: 'literal', value: t.value, ...(t.lang ? { 'xml:lang': t.lang } : t.datatype ? { datatype: t.datatype } : {}) });
  const named = (m: Record<string, number> = {}) => Object.entries(m).map(([name, value]) => ({ name, value }));
  return {
    arguments: (params.tables ?? []).map(a => ({
      head: { vars: a.vars },
      results: { bindings: a.rows.map(r => Object.fromEntries(Object.entries(r).flatMap(([k, t]) => (t ? [[k, term(t)]] : [])))) },
    })),
    limits: named(params.limits),
    offsets: named(params.offsets),
  };
}

const RDF_ACCEPT = 'text/turtle, application/n-triples;q=0.9';

/**
 * A request that fails without an HTTP status after this many milliseconds is reported as a
 * timeout. A CORS refusal or an unreachable host fails within a few seconds; an endpoint that
 * stops a long query drops the connection or cuts off a response it has started.
 */
const TIMED_OUT_MS = 20_000;

/** The message for a request that failed without an HTTP status, from how long it ran. */
function unreachable(where: string, started?: number): string {
  const ms = started === undefined ? 0 : performance.now() - started;
  return ms >= TIMED_OUT_MS
    ? `${where} gave no complete answer after ${Math.round(ms / 1000)} s. The query probably ran past the endpoint's time limit.`
    : `Could not reach ${where}. Check the URL, and that it allows requests from this page (CORS).`;
}

/**
 * Errors from the runtime, an endpoint or a sqlib server, as the SparqlError pages report.
 * Aborts pass through. `started` is the `performance.now()` at which the request was sent.
 */
function asSparqlError(e: unknown, where: string, started?: number): never {
  const err = e as Error & { status?: number; body?: string; cause?: unknown };
  if (err?.name === 'AbortError' || e instanceof SparqlError) throw e;
  if (err?.cause && err.cause !== e) return asSparqlError(err.cause, where, started);
  // Network failures and CORS refusals look the same from a browser: fetch throws a TypeError.
  if (e instanceof TypeError) throw new SparqlError(unreachable(where, started));
  // A response cut off part way through cannot be parsed.
  if (e instanceof SyntaxError && started !== undefined && performance.now() - started >= TIMED_OUT_MS) throw new SparqlError(unreachable(where, started));
  if (typeof err?.status === 'number') {
    const body = (err.body ?? '').slice(0, 300).trim();
    throw new SparqlError(`${where} answered ${err.status}${body ? `: ${body}` : ''}`, err.status);
  }
  throw new SparqlError(`${where}: ${err?.message ?? String(e)}`);
}

/**
 * A fetch that sends a POSTed query as an HTML form (`query=…`) instead of an
 * `application/sparql-query` body. A form POST is a CORS simple request, so the browser sends it
 * without a preflight; some endpoints answer queries but not preflight requests.
 */
function formPost(base: typeof globalThis.fetch): typeof globalThis.fetch {
  return (input, init) => {
    const type = new Headers(init?.headers).get('content-type');
    if (init?.method !== 'POST' || type !== 'application/sparql-query' || typeof init.body !== 'string') return base(input, init);
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/x-www-form-urlencoded');
    return base(input, { ...init, headers, body: new URLSearchParams({ query: init.body }) });
  };
}

/** An executor for a SPARQL endpoint: every query is a form POST, as the SPARQL 1.1 Protocol allows. */
export function endpointExecutor(endpoint: string, options: { fetch?: typeof globalThis.fetch } = {}): Executor {
  const base = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  return httpExecutor(endpoint, { method: 'POST', rdfAccept: RDF_ACCEPT, fetch: formPost(base) });
}

/** Where a `RuntimeRunner` sends its queries: an endpoint URL, or a named executor such as a store in the page. */
export type RuntimeTarget = string | { name: string; executor: Executor };

/** Runs named queries from an export bundle with `@sparql-query-lib/runtime`, through an executor. */
export class RuntimeRunner implements Runner {
  /** The endpoint URL, or the executor's name, for messages and for showing where queries go. */
  readonly target: string;
  readonly #lib: QueryLibrary;
  readonly #ex: Executor;

  constructor(target: RuntimeTarget, bundle: ExportBundle, options: { fetch?: typeof globalThis.fetch } = {}) {
    if (typeof target === 'string') {
      this.target = target;
      this.#ex = endpointExecutor(target, options);
    } else {
      this.target = target.name;
      this.#ex = target.executor;
    }
    this.#lib = fromBundle(bundle, { executor: this.#ex });
  }

  /** The text the runtime sends for a named query, for showing or copying. */
  text(name: string, params?: Parameters): string {
    return this.#lib.query(name).text(toWire(params));
  }

  async select(name: string, params?: Parameters, signal?: AbortSignal): Promise<Row[]> {
    const started = performance.now();
    try {
      return (await this.#lib.query(name).select({ ...toWire(params), signal })).results.bindings as Row[];
    } catch (e) { return asSparqlError(e, this.target, started); }
  }

  async construct(name: string, params?: Parameters, signal?: AbortSignal): Promise<ParsedQuads> {
    let rdf;
    const started = performance.now();
    try {
      rdf = await this.#lib.query(name).construct({ ...toWire(params), signal });
    } catch (e) { return asSparqlError(e, this.target, started); }
    return parseRdf(rdf.data, rdf.contentType, this.target);
  }

  async selectText(query: string, params?: Parameters, signal?: AbortSignal): Promise<Row[]> {
    const started = performance.now();
    try {
      const res = await this.#ex.execute({ queryText: substitute(query, params), queryType: 'SELECT', signal }) as SparqlSelectResults;
      return res.results.bindings as Row[];
    } catch (e) { return asSparqlError(e, this.target, started); }
  }

  async constructText(query: string, params?: Parameters, signal?: AbortSignal): Promise<ParsedQuads> {
    let rdf: RdfPayload;
    const started = performance.now();
    try {
      rdf = await this.#ex.execute({ queryText: substitute(query, params), queryType: 'CONSTRUCT', signal }) as RdfPayload;
    } catch (e) { return asSparqlError(e, this.target, started); }
    return parseRdf(rdf.data, rdf.contentType, this.target);
  }

  async updateText(query: string, params?: Parameters, signal?: AbortSignal): Promise<void> {
    if (!this.#ex.update) throw new SparqlError(`${this.target} takes no updates`);
    const started = performance.now();
    try {
      await this.#ex.update({ updateText: substitute(query, params), signal });
    } catch (e) { return asSparqlError(e, this.target, started); }
  }
}

export interface SqlibOptions {
  /** Base URL of the sqlib API, such as `https://sqlib.example.org/api`. */
  api: string;
  /** The stored query to run for each wrybill query name: a sqlib query IRI. */
  queries: Record<string, string>;
  /** The sqlib backend to run against. Without one, each query's or its library's default backend. */
  backendId?: string;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
  /**
   * How SELECT results travel: `tsv` (SPARQL TSV, a fraction of the size of SPARQL JSON and
   * quicker to parse, read into the same rows) or `json`. Defaults to `json`.
   */
  selectFormat?: 'json' | 'tsv';
}

/** Runs named queries stored in a sqlib library, through a sqlib server's `POST /execute`. */
export class SqlibRunner implements Runner {
  readonly #o: SqlibOptions;

  constructor(options: SqlibOptions) {
    this.#o = { ...options, api: options.api.replace(/\/+$/, '') };
  }

  /** The sqlib API the queries go to. */
  get api(): string { return this.#o.api; }
  /** The backend they run against, when one is fixed. */
  get backendId(): string | undefined { return this.#o.backendId; }

  /**
   * A runner for the queries of one sqlib library, matched by name. The names and query IRIs
   * come from the library's export bundle, whose keys are the query names.
   */
  static async forLibrary(api: string, libraryId: string, options: Omit<SqlibOptions, 'api' | 'queries'> = {}): Promise<SqlibRunner> {
    const base = api.replace(/\/+$/, '');
    const res = await (options.fetch ?? fetch)(`${base}/libraries/${encodeURIComponent(libraryId)}/export-bundle`, { headers: { Accept: 'application/json', ...options.headers } });
    if (!res.ok) throw new SparqlError(`${base} answered ${res.status} for library ${libraryId}`, res.status);
    const bundle = await res.json() as ExportBundle;
    const queries = Object.fromEntries(Object.entries(bundle.queries).flatMap(([name, q]) => (q.sourceQuery ? [[name, q.sourceQuery]] : [])));
    return new SqlibRunner({ ...options, api: base, queries });
  }

  async #post(path: string, body: object, accept: string, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    const started = performance.now();
    try {
      res = await (this.#o.fetch ?? fetch)(`${this.#o.api}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: accept, ...this.#o.headers },
        body: JSON.stringify({ ...body, ...(this.#o.backendId ? { backendId: this.#o.backendId } : {}) }),
        signal,
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new SparqlError(unreachable(this.#o.api, started));
    }
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300).trim();
      throw new SparqlError(`${this.#o.api} answered ${res.status}${text ? `: ${text}` : ''}`, res.status);
    }
    return res;
  }

  #target(name: string): string {
    const id = this.#o.queries[name];
    if (!id) throw new SparqlError(`No sqlib query is mapped to ${name}`);
    return id;
  }

  async select(name: string, params?: Parameters, signal?: AbortSignal): Promise<Row[]> {
    const tsv = this.#o.selectFormat === 'tsv';
    const res = await this.#post('/execute', { targetId: this.#target(name), ...toWire(params) },
      tsv ? 'text/tab-separated-values' : 'application/sparql-results+json', signal);
    if (tsv) return parseTsvResults(await res.text());
    return ((await res.json()) as { results?: { bindings?: Row[] } }).results?.bindings ?? [];
  }

  async construct(name: string, params?: Parameters, signal?: AbortSignal): Promise<ParsedQuads> {
    const res = await this.#post('/execute', { targetId: this.#target(name), ...toWire(params) }, RDF_ACCEPT, signal);
    return parseRdf(await res.text(), res.headers.get('content-type') ?? '', this.#o.api);
  }

  async selectText(query: string, params?: Parameters, signal?: AbortSignal): Promise<Row[]> {
    const res = await this.#post('/sparql', { query, ...toWire(params) }, 'application/sparql-results+json', signal);
    return ((await res.json()) as { results?: { bindings?: Row[] } }).results?.bindings ?? [];
  }

  async constructText(query: string, params?: Parameters, signal?: AbortSignal): Promise<ParsedQuads> {
    const res = await this.#post('/sparql', { query, ...toWire(params) }, RDF_ACCEPT, signal);
    return parseRdf(await res.text(), res.headers.get('content-type') ?? '', this.#o.api);
  }

  /** Runs update text through `POST /sparql`, which takes updates by POST; sqlib fills `?authUser` from the sign-in. */
  async updateText(query: string, params?: Parameters, signal?: AbortSignal): Promise<void> {
    await this.#post('/sparql', { query, ...toWire(params) }, 'application/json', signal);
  }
}

export interface SqlibSaveOptions {
  /** Base URL of the sqlib API. */
  api: string;
  /** The library the query belongs to. */
  library: string;
  name: string;
  description?: string;
  /** The stored query to add a version to; a new query when absent. */
  queryId?: string;
  /** Recorded on the version. */
  comment?: string;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
}

/**
 * Saves query text as a query in a sqlib library: `POST /queries` when it is new, then
 * `POST /queries/{id}/versions` with the text, which becomes the query's current version.
 * Returns the stored query's id.
 */
export async function saveSqlibQuery(text: string, o: SqlibSaveOptions): Promise<string> {
  const api = o.api.replace(/\/+$/, '');
  const post = async (path: string, body: object) => {
    let res: Response;
    try {
      res = await (o.fetch ?? fetch)(`${api}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...o.headers },
        body: JSON.stringify(body),
      });
    } catch (e) { return asSparqlError(e, api); }
    if (!res.ok) {
      const msg = (await res.text()).slice(0, 300).trim();
      throw new SparqlError(`${api} answered ${res.status}${msg ? `: ${msg}` : ''}`, res.status);
    }
    return res.json() as Promise<{ id?: string }>;
  };
  let id = o.queryId;
  if (!id) {
    id = (await post('/queries', { name: o.name, isPartOf: [o.library], ...(o.description ? { description: o.description } : {}) })).id;
    if (!id) throw new SparqlError(`${api} created a query without returning its id`);
  }
  await post(`/queries/${encodeURIComponent(id)}/versions`, { queryVersion: { queryString: text, ...(o.comment ? { comment: o.comment } : {}) } });
  return id;
}

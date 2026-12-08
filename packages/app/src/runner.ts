import { BUNDLE, InPageLucene, RuntimeRunner, STORE_PAGE_SIZE, SqlibRunner, storeSource, type ParsedQuads, type Runner, type StoreDocument, type StoreSource } from '@wrybill/core';

/**
 * Where the app's queries go. Every page asks `runnerFor` for the runner of the current source,
 * by its key, and never branches on the kind of source. The three ways a query runs are the
 * deployment options in docs/architecture.md:
 *
 * - An endpoint URL as the key: `RuntimeRunner` applies the arguments in this page and sends the
 *   query to that endpoint ("Direct").
 * - A key starting `page:` or `url:`: `RuntimeRunner` over an Oxigraph store in this page, holding
 *   Turtle pasted, opened or fetched ("In page"). Oxigraph is downloaded when the first store is made.
 * - The key `sqlib:`: `SqlibRunner`, through the sqlib server at VITE_SQLIB_API, running the
 *   queries of library VITE_SQLIB_LIBRARY by name on backend VITE_SQLIB_BACKEND ("sqlib"). The
 *   server decides which endpoint the queries reach.
 */

export const SQLIB = import.meta.env.VITE_SQLIB_API && import.meta.env.VITE_SQLIB_LIBRARY
  ? { api: import.meta.env.VITE_SQLIB_API.replace(/\/+$/, ''), library: import.meta.env.VITE_SQLIB_LIBRARY, backend: import.meta.env.VITE_SQLIB_BACKEND || undefined }
  : undefined;

export const SQLIB_KEY = 'sqlib:';

export type SourceKind = 'page' | 'direct' | 'sqlib';

export const kindOf = (key: string): SourceKind =>
  key.startsWith(IN_PAGE_LUCENE) ? kindOf(key.slice(IN_PAGE_LUCENE.length))
    : key.startsWith('page:') || key.startsWith('url:') ? 'page' : key.startsWith(SQLIB_KEY) ? 'sqlib' : 'direct';

/**
 * The prefix of a source key whose Jena-Lucene calls are answered in the page (InPageLucene in
 * @wrybill/core), from the source the rest of the key names, with the indexes the deployment's
 * `lucene.config` describes.
 */
export const IN_PAGE_LUCENE = 'lucene-in:';

let inPageConfig: Promise<ParsedQuads> | undefined;
const inPage = new Map<string, Runner>();

/** Sets the jena-text configuration that search in the page reads, as Turtle parsed into quads. */
export function setInPageLuceneConfig(config: Promise<ParsedQuads> | undefined) {
  inPageConfig = config;
  inPage.clear();
}

/** Whether search in the page has a configuration to read. */
export const inPageLuceneReady = () => !!inPageConfig;

/** Concepts per closure query: one query for a store in the page, the loaders' default otherwise. */
export const pageSizeFor = (key: string): number | undefined => (kindOf(key) === 'page' ? STORE_PAGE_SIZE : undefined);

/**
 * Writes each named query a page runs to the console, with its arguments, so a reader can see
 * which sqlib query ran: a query that runs in the page leaves nothing in the network panel. The
 * arguments shown are those of the first call.
 */
const pending = new Map<string, { count: number; params: unknown }>();

class Logged implements Runner {
  readonly #r: Runner;
  readonly #via: string;
  constructor(r: Runner, via: string) { this.#r = r; this.#via = via; }
  #log(name: string, params: unknown) {
    // Calls of one query within a short time, such as label lookups, are written as one line with a count.
    const key = `${name} · ${this.#via}`;
    const seen = pending.get(key);
    if (seen) { seen.count++; return; }
    pending.set(key, { count: 1, params: params ?? {} });
    setTimeout(() => {
      const p = pending.get(key);
      pending.delete(key);
      if (p) console.info(`sqlib ${key}${p.count > 1 ? ` ×${p.count}` : ''}`, p.params);
    }, 500);
  }
  select(...a: Parameters<Runner['select']>) { this.#log(a[0], a[1]); return this.#r.select(...a); }
  construct(...a: Parameters<Runner['construct']>) { this.#log(a[0], a[1]); return this.#r.construct(...a); }
  selectText(...a: Parameters<Runner['selectText']>) { return this.#r.selectText(...a); }
  constructText(...a: Parameters<Runner['constructText']>) { return this.#r.constructText(...a); }
  updateText(...a: Parameters<Runner['updateText']>) { return this.#r.updateText(...a); }
}

/** Defers each call until a runner is ready. */
class Deferred implements Runner {
  readonly #r: () => Promise<Runner>;
  constructor(r: () => Promise<Runner>) { this.#r = r; }
  async select(...a: Parameters<Runner['select']>) { return (await this.#r()).select(...a); }
  async construct(...a: Parameters<Runner['construct']>) { return (await this.#r()).construct(...a); }
  async selectText(...a: Parameters<Runner['selectText']>) { return (await this.#r()).selectText(...a); }
  async constructText(...a: Parameters<Runner['constructText']>) { return (await this.#r()).constructText(...a); }
  async updateText(...a: Parameters<Runner['updateText']>) { return (await this.#r()).updateText(...a); }
}

let sqlib: Promise<SqlibRunner> | undefined;
const stores = new Map<string, { promise: Promise<StoreSource>; source?: StoreSource }>();
const direct = new Map<string, RuntimeRunner>();

/**
 * Loads documents into a new store for an in-page source, replacing any store held under the
 * same key. Rejects with a ParseError when a document cannot be read.
 */
export function openStore(key: string, documents: StoreDocument[] | Promise<StoreDocument[]>): Promise<StoreSource> {
  const entry: { promise: Promise<StoreSource>; source?: StoreSource } = { promise: Promise.resolve(documents).then(d => storeSource(key, d, BUNDLE)) };
  entry.promise.then(s => { entry.source = s; }, () => { if (stores.get(key) === entry) stores.delete(key); });
  stores.set(key, entry);
  return entry.promise;
}

/** The prefixes an in-page source's documents declare. */
export const declaredFor = (key: string): Record<string, string> => stores.get(key)?.source?.prefixes ?? {};

export function runnerFor(key: string): Runner {
  return new Logged(rawRunnerFor(key), sourceInfo(key).via);
}

function rawRunnerFor(key: string): Runner {
  if (key.startsWith(IN_PAGE_LUCENE)) {
    // One per source, so the indexes it builds are kept while the page is open.
    let r = inPage.get(key);
    if (!r) {
      const base = rawRunnerFor(key.slice(IN_PAGE_LUCENE.length));
      const config = inPageConfig;
      const ready = config ? config.then(c => new InPageLucene(base, c)) : Promise.reject(new Error('No jena-text configuration for search in the page'));
      inPage.set(key, (r = new Deferred(() => ready)));
    }
    return r;
  }
  const kind = kindOf(key);
  if (kind === 'page') {
    return new Deferred(() => {
      const s = stores.get(key);
      if (!s) return Promise.reject(new Error(`No data loaded for ${key}`));
      return s.promise.then(x => x.runner);
    });
  }
  if (kind === 'sqlib') {
    if (!SQLIB) throw new Error('No sqlib server is configured: set VITE_SQLIB_API and VITE_SQLIB_LIBRARY');
    const { api, library, backend } = SQLIB;
    return new Deferred(() => (sqlib ??= SqlibRunner.forLibrary(api, library, { backendId: backend })));
  }
  let r = direct.get(key);
  if (!r) direct.set(key, (r = new RuntimeRunner(key, BUNDLE)));
  return r;
}

export interface SourceInfo {
  /** Short name of the source, for the source indicator. */
  name: string;
  /** How queries run, for the indicator's tag: "In page", "Direct" or "sqlib". */
  via: string;
  /** Where the data is and how queries reach it, for the indicator's tooltip. */
  detail: string;
}

/** A URL without its scheme and without a trailing slash. */
const shortUrl = (u: string) => u.replace(/^https?:\/\//, '').replace(/\/+$/, '');

export function sourceInfo(key: string, name?: string): SourceInfo {
  if (key.startsWith(IN_PAGE_LUCENE)) {
    const inner = sourceInfo(key.slice(IN_PAGE_LUCENE.length), name);
    return { ...inner, detail: `${inner.detail}\nJena-Lucene calls answered in this page` };
  }
  const kind = kindOf(key);
  if (kind === 'page') {
    const where = key.startsWith('url:') ? key.slice(4) : name ?? key.slice(5);
    return { name: name ?? shortUrl(where).split('/').pop() ?? where, via: 'In page', detail: `${where}\nsqlib runtime · Oxigraph in this page` };
  }
  if (kind === 'sqlib') {
    const s = SQLIB;
    return {
      name: s?.backend ?? 'sqlib',
      via: 'sqlib',
      detail: s ? `sqlib server ${s.api}\nlibrary ${s.library}${s.backend ? `\nbackend ${s.backend}` : ''}` : 'sqlib server',
    };
  }
  return { name: shortUrl(key), via: 'Direct', detail: `${key}\nsqlib runtime in this page · sent to the endpoint` };
}

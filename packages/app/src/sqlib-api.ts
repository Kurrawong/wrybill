/**
 * A sqlib server's libraries, read through its REST API, and their queries run by name through
 * the tool routes sqlib publishes for each library (`/tools/{slug}/{name}`). The page never
 * writes query text: it sends a query's name and its arguments, and sqlib substitutes them into
 * the stored query.
 *
 * Example arguments are the query's browser defaults in sqlib: the argument set that the
 * query's `browser-defaults` names.
 */

export interface ToolParam {
  kind: string;
  required?: boolean;
  list?: boolean;
  description?: string;
  enum?: string[];
}

export interface Tool {
  name: string;
  description?: string;
  params?: Record<string, ToolParam>;
  refusals?: Record<string, string>;
}

export interface Library { id: string; name: string; description?: string; slug: string }

export interface LibraryQuery {
  id: string;
  name: string;
  description?: string;
  currentVersionNumber?: number;
}

export interface QueryDetail extends LibraryQuery {
  text: string;
  /** select, construct, describe, ask or update. */
  type: string;
  tool?: Tool;
}

/** A parameter's values: one string per value, so a list parameter has several. */
export type Args = Record<string, string[]>;

export type SparqlTerm = { type: string; value: string; datatype?: string; 'xml:lang'?: string };
export interface SelectResult { vars: string[]; rows: Record<string, SparqlTerm | undefined>[] }

export type RunResult =
  | { kind: 'select'; result: SelectResult }
  | { kind: 'ask'; value: boolean }
  | { kind: 'turtle'; text: string }
  | { kind: 'update' }
  | { kind: 'refused'; messages: string[] }
  | { kind: 'error'; message: string };

const enc = encodeURIComponent;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${url}`.trim());
  return res.json() as Promise<T>;
}

/** The kind of a query from sqlib's query-type IRI. */
export const queryKind = (typeIri: string | undefined): string => (typeIri ?? '').replace(/.*\//, '') || 'select';

export class SqlibApi {
  readonly api: string;
  #libraries?: Promise<Library[]>;
  #queries?: Promise<(LibraryQuery & { isPartOf?: string[] })[]>;
  readonly #details = new Map<string, Promise<QueryDetail>>();

  constructor(api: string) { this.api = api.replace(/\/+$/, ''); }

  libraries(): Promise<Library[]> {
    return (this.#libraries ??= getJson<Library[]>(`${this.api}/libraries`)
      .then(ls => ls.filter(l => l.slug))
      .catch(e => { this.#libraries = undefined; throw e; }));
  }

  /** The library with this slug, or undefined when the server has none. */
  async library(slug: string): Promise<Library | undefined> {
    return (await this.libraries()).find(l => l.slug === slug);
  }

  /** A library's queries, ordered by name. */
  async queries(slug: string): Promise<LibraryQuery[]> {
    const lib = await this.library(slug);
    if (!lib) return [];
    const all = await (this.#queries ??= getJson<(LibraryQuery & { isPartOf?: string[] })[]>(`${this.api}/queries`)
      .catch(e => { this.#queries = undefined; throw e; }));
    return all.filter(q => (q.isPartOf ?? []).includes(lib.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  /** A query's current text, kind and tool definition. */
  query(slug: string, name: string): Promise<QueryDetail | undefined> {
    const key = `${slug}/${name}`;
    let p = this.#details.get(key);
    if (!p) {
      p = (async () => {
        const q = (await this.queries(slug)).find(x => x.name === name);
        if (!q) throw new Error('not found');
        const v = await getJson<{ queryVersion: { queryString: string; queryType?: string; tool?: Tool | null } }>(
          `${this.api}/queries/${enc(q.id)}/versions/${q.currentVersionNumber ?? 1}`);
        return { ...q, text: v.queryVersion.queryString, type: queryKind(v.queryVersion.queryType), tool: v.queryVersion.tool ?? undefined };
      })();
      this.#details.set(key, p);
      p.catch(() => this.#details.delete(key));
    }
    return p.catch(() => undefined);
  }

  /** The query's example arguments: its browser-default argument set, or none. */
  async exampleArgs(query: { id: string }): Promise<Args> {
    try {
      const d = await getJson<{ argumentSet?: string | null }>(`${this.api}/queries/${enc(query.id)}/browser-defaults`);
      if (!d.argumentSet) return {};
      return argsFromArgumentSet(await getJson<ArgumentSetDetail>(`${this.api}/argument-sets/${enc(d.argumentSet)}`));
    } catch {
      return {};
    }
  }

  /** Runs a library's query by name with these arguments, through its published tool. */
  async run(slug: string, q: QueryDetail, args: Args): Promise<RunResult> {
    const url = `${this.api}/tools/${enc(slug)}/${enc(q.name)}`;
    const params = q.tool?.params ?? {};
    let res: Response;
    try {
      if (q.type === 'update') {
        res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(toolBody(params, args)) });
      } else {
        const accept = q.type === 'construct' || q.type === 'describe' ? 'text/turtle' : 'application/sparql-results+json';
        const qs = toolQuery(params, args);
        res = await fetch(qs ? `${url}?${qs}` : url, { headers: { accept } });
      }
    } catch (e) {
      return { kind: 'error', message: (e as Error).message };
    }
    return readRun(res, q.type);
  }
}

interface ArgumentSetDetail {
  tupleBindings?: { variables: string[]; rows: { values: Record<string, SparqlTerm> }[] }[];
  scalarBindings?: { parameterKind: string; parameterName: string; numericValue: number }[];
}

/** An argument set's bindings as values per parameter. A LIMIT or OFFSET parameter is named by its number. */
export function argsFromArgumentSet(set: ArgumentSetDetail): Args {
  const out: Args = {};
  for (const t of set.tupleBindings ?? []) {
    for (const row of t.rows) {
      for (const v of t.variables) {
        const term = row.values[v];
        if (term) (out[v] ??= []).push(term.value);
      }
    }
  }
  for (const s of set.scalarBindings ?? []) out[s.parameterName] = [String(s.numericValue)];
  return out;
}

/** The values the form sends: blanks dropped, a single value for a parameter that is not a list. */
function sent(param: ToolParam | undefined, values: string[] | undefined): string[] {
  const vs = (values ?? []).map(v => v.trim()).filter(Boolean);
  return param?.list ? vs : vs.slice(0, 1);
}

/** The query string for a tool's GET route. A list parameter repeats its key. */
export function toolQuery(params: Record<string, ToolParam>, args: Args): string {
  const u = new URLSearchParams();
  for (const name of Object.keys(params)) for (const v of sent(params[name], args[name])) u.append(name, v);
  return u.toString();
}

/** The JSON body for a tool's POST route, with numbers and booleans typed. */
export function toolBody(params: Record<string, ToolParam>, args: Args): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const typed = (p: ToolParam, v: string): unknown =>
    p.kind === 'integer' || p.kind === 'decimal' || p.kind === 'number' ? Number(v) : p.kind === 'boolean' ? v === 'true' : v;
  for (const [name, p] of Object.entries(params)) {
    const vs = sent(p, args[name]);
    if (!vs.length) continue;
    body[name] = p.list ? vs.map(v => typed(p, v)) : typed(p, vs[0]);
  }
  return body;
}

/** The names of required parameters that have no value. */
export function missingArgs(params: Record<string, ToolParam>, args: Args): string[] {
  return Object.entries(params).filter(([n, p]) => p.required && !sent(p, args[n]).length).map(([n]) => n);
}

async function readRun(res: Response, type: string): Promise<RunResult> {
  const text = await res.text();
  if (res.status === 409) {
    try {
      const j = JSON.parse(text) as { error?: string; refused?: { message: string }[] };
      return { kind: 'refused', messages: j.refused?.length ? j.refused.map(r => r.message) : [j.error ?? 'Refused'] };
    } catch { return { kind: 'refused', messages: [text || 'Refused'] }; }
  }
  if (!res.ok) {
    let message = text;
    try { message = (JSON.parse(text) as { error?: string; message?: string }).error ?? message; } catch { /* plain text */ }
    return { kind: 'error', message: `${res.status} ${message}`.trim() };
  }
  if (type === 'update') return { kind: 'update' };
  if (type === 'construct' || type === 'describe') return { kind: 'turtle', text };
  try {
    const j = JSON.parse(text) as { boolean?: boolean; head?: { vars?: string[] }; results?: { bindings: Record<string, SparqlTerm>[] } };
    if (typeof j.boolean === 'boolean') return { kind: 'ask', value: j.boolean };
    return { kind: 'select', result: { vars: j.head?.vars ?? [], rows: j.results?.bindings ?? [] } };
  } catch {
    return { kind: 'error', message: 'The server did not return SPARQL results' };
  }
}

/** Arguments in a page address: each parameter as its own key, a list parameter repeated. */
export function argsFromSearch(params: Record<string, ToolParam>, search: URLSearchParams): Args | undefined {
  const names = Object.keys(params).filter(n => search.has(n));
  if (!names.length) return undefined;
  return Object.fromEntries(names.map(n => [n, search.getAll(n)]));
}

/** Writes arguments into a page address, keeping its other keys. */
export function writeArgs(params: Record<string, ToolParam>, args: Args, search: URLSearchParams) {
  for (const n of Object.keys(params)) {
    search.delete(n);
    // A blank stays in the address, so a reload does not bring the example value back.
    const vs = (args[n] ?? []).filter(v => v.trim());
    for (const v of vs.length ? vs : ['']) search.append(n, v);
  }
}

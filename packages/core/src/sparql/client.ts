import { Parser, Store, type Quad } from 'n3';
import { substitute, table, type Parameters } from './params.ts';
import { QUERIES, type QueryName } from './queries.ts';
import { missingFields, readViewSettings, viewConstruct, viewResult, viewRowsToQuads, type ViewResult } from '../view.ts';

export interface Binding { type: 'uri' | 'literal' | 'bnode'; value: string; 'xml:lang'?: string; datatype?: string }
export type Row = Record<string, Binding | undefined>;

/**
 * Runs wrybill's named queries. `EndpointRunner` substitutes parameters locally and sends the
 * query to a SPARQL endpoint; a runner backed by sqlib (its API, or an exported bundle run with
 * @sparql-query-lib/runtime) would take the same names and parameters.
 */
export interface Runner {
  select(name: QueryName, params?: Parameters, signal?: AbortSignal): Promise<Row[]>;
  construct(name: QueryName, params?: Parameters, signal?: AbortSignal): Promise<Quad[]>;
  /** Runs SELECT text that is not one of the named queries, such as a saved view. */
  selectText(query: string, params?: Parameters, signal?: AbortSignal): Promise<Row[]>;
  /** Runs CONSTRUCT text that is not one of the named queries, such as a view's RDF export. */
  constructText(query: string, params?: Parameters, signal?: AbortSignal): Promise<Quad[]>;
}

export class SparqlError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'SparqlError';
    this.status = status;
  }
}

export class EndpointRunner implements Runner {
  readonly endpoint: string;
  constructor(endpoint: string) {
    this.endpoint = endpoint;
  }

  async #post(query: string, accept: string, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: accept },
        body: new URLSearchParams({ query }),
        signal,
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      // Network failures and CORS refusals look the same from a browser.
      throw new SparqlError(`Could not reach ${this.endpoint}. Check the URL, and that the endpoint allows requests from this page (CORS).`);
    }
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300).trim();
      throw new SparqlError(`${this.endpoint} answered ${res.status}${body ? `: ${body}` : ''}`, res.status);
    }
    return res;
  }

  select(name: QueryName, params?: Parameters, signal?: AbortSignal): Promise<Row[]> {
    return this.selectText(QUERIES[name], params, signal);
  }

  /** Runs SELECT text that is not one of the named queries, such as a jena-facet search. */
  async selectText(query: string, params?: Parameters, signal?: AbortSignal): Promise<Row[]> {
    const res = await this.#post(substitute(query, params), 'application/sparql-results+json', signal);
    const json = await res.json() as { results?: { bindings?: Row[] } };
    return json.results?.bindings ?? [];
  }

  construct(name: QueryName, params?: Parameters, signal?: AbortSignal): Promise<Quad[]> {
    return this.constructText(QUERIES[name], params, signal);
  }

  async constructText(query: string, params?: Parameters, signal?: AbortSignal): Promise<Quad[]> {
    const res = await this.#post(substitute(query, params), 'text/turtle, application/n-triples;q=0.9', signal);
    const text = await res.text();
    try {
      return new Parser({ baseIRI: this.endpoint }).parse(text);
    } catch (e) {
      throw new SparqlError(`${this.endpoint} returned RDF that could not be parsed: ${(e as Error).message}`);
    }
  }
}

export interface SchemeSummary {
  iri: string;
  /** Label in the preferred language when there is one; the full IRI when there is no label. */
  label: string;
  unlabelled: boolean;
  /** Concepts that name the scheme with skos:inScheme. Concepts reached only through top concepts are not counted. */
  concepts: number;
}

function pickLabel(rows: Row[], lang: string): string | undefined {
  const labels = rows.map(r => r.label).filter((l): l is Binding => !!l && l.type === 'literal');
  if (!labels.length) return undefined;
  labels.sort((a, b) => a.value.localeCompare(b.value));
  const tag = (l: Binding) => l['xml:lang'] ?? '';
  return (labels.find(l => tag(l) === lang) ?? labels.find(l => tag(l).split('-')[0] === lang) ?? labels.find(l => !tag(l)) ?? labels[0]).value;
}

export async function listSchemes(runner: Runner, lang = 'en', signal?: AbortSignal): Promise<SchemeSummary[]> {
  const rows = await runner.select('wrybill-schemes', {}, signal);
  const byScheme = new Map<string, Row[]>();
  for (const r of rows) {
    const s = r.scheme;
    if (!s || s.type !== 'uri') continue;
    byScheme.set(s.value, [...(byScheme.get(s.value) ?? []), r]);
  }
  return [...byScheme].map(([iri, rs]) => {
    const label = pickLabel(rs, lang);
    return { iri, label: label ?? iri, unlabelled: label === undefined, concepts: Number(rs[0].concepts?.value ?? 0) };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

export interface LoadOptions {
  /** Concepts per request. Defaults to 1000. */
  pageSize?: number;
  onProgress?: (concepts: number) => void;
  signal?: AbortSignal;
}

/** All triples about a scheme and its concepts, fetched a page of concepts at a time. */
export async function loadScheme(runner: Runner, scheme: string, opts: LoadOptions = {}): Promise<Quad[]> {
  const pageSize = opts.pageSize ?? 1000;
  const arg = { tables: [table('scheme', [scheme])] };
  const quads = await runner.construct('wrybill-scheme', arg, opts.signal);
  let loaded = 0;
  for (let offset = 0; ; offset += pageSize) {
    const params = { ...arg, limits: { 1: pageSize }, offsets: { 2: offset } };
    const page = await runner.construct('wrybill-scheme-concepts', params, opts.signal);
    const subjects = new Set(page.map(q => q.subject.value)).size;
    quads.push(...page);
    loaded += subjects;
    opts.onProgress?.(loaded);
    if (subjects < pageSize) break;
  }
  return quads;
}

/**
 * A scheme loaded through a view's SELECT query (see view.ts): the scheme's own triples, the
 * triples the view's rows describe, and how to show them, a page of focus nodes at a time.
 */
export async function loadView(runner: Runner, scheme: string, query: string, opts: LoadOptions = {}): Promise<{ quads: Quad[]; view: ViewResult }> {
  const settings = readViewSettings(query) ?? { fields: [] };
  const pageSize = opts.pageSize ?? 1000;
  const arg = { tables: [table('scheme', [scheme])] };
  const quads = await runner.construct('wrybill-scheme', arg, opts.signal);
  const focus: string[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const rows = await runner.selectText(query, { ...arg, limits: { 1: pageSize }, offsets: { 2: offset } }, opts.signal);
    const page = viewRowsToQuads(rows);
    quads.push(...page.quads);
    focus.push(...page.focus);
    opts.onProgress?.(focus.length);
    if (page.focus.length < pageSize) break;
  }
  return { quads, view: { ...viewResult(settings), missing: missingFields(settings, quads, focus) } };
}

/** The source triples a view selects, from its CONSTRUCT form (see `viewConstruct`), a page at a time. */
export async function exportView(runner: Runner, scheme: string, query: string, opts: LoadOptions = {}): Promise<Quad[]> {
  const construct = viewConstruct(query);
  const pageSize = opts.pageSize ?? 1000;
  const arg = { tables: [table('scheme', [scheme])] };
  const quads = await runner.construct('wrybill-scheme', arg, opts.signal);
  for (let offset = 0, loaded = 0; ; offset += pageSize) {
    const page = await runner.constructText(construct, { ...arg, limits: { 1: pageSize }, offsets: { 2: offset } }, opts.signal);
    // A focus node with no values contributes no triples, so a short page is not proof of the
    // last one; an empty page is.
    if (!page.length) break;
    quads.push(...page);
    loaded += new Set(page.filter(q => q.subject.termType === 'NamedNode').map(q => q.subject.value)).size;
    opts.onProgress?.(loaded);
  }
  // Each row of a two-step field yields the step to its intermediate node again, and stores
  // differ on whether a CONSTRUCT removes duplicates. A store holds each triple once, by subject.
  return new Store(quads).getQuads(null, null, null, null);
}

export interface PropertyProfile {
  property: string;
  /** Sampled concepts with at least one value. */
  concepts: number;
  values: number;
  /** Value kinds: "IRI", "blank", "@en", or a datatype IRI. */
  kinds: string[];
}

export interface Profile {
  /** Concepts sampled; at most the sample size. */
  sampled: number;
  sampleSize: number;
  properties: PropertyProfile[];
}

/** Which properties a scheme's concepts use, over a sample of up to `sampleSize` concepts. */
export async function profileScheme(runner: Runner, scheme: string, sampleSize = 1000, signal?: AbortSignal): Promise<Profile> {
  const params = { tables: [table('scheme', [scheme])], limits: { 1: sampleSize } };
  const [rows, size] = await Promise.all([
    runner.select('wrybill-profile', params, signal),
    runner.select('wrybill-sample-size', params, signal),
  ]);
  const properties = rows.filter(r => r.p?.type === 'uri').map(r => ({
    property: r.p!.value,
    concepts: Number(r.concepts?.value ?? 0),
    values: Number(r.values?.value ?? 0),
    kinds: (r.kinds?.value ?? '').split(' ').filter(Boolean).sort(),
  })).sort((a, b) => b.concepts - a.concepts || a.property.localeCompare(b.property));
  return { sampled: Number(size[0]?.n?.value ?? 0), sampleSize, properties };
}

const WELL_KNOWN: Record<string, string> = {
  skos: 'http://www.w3.org/2004/02/skos/core#',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  owl: 'http://www.w3.org/2002/07/owl#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  dcterms: 'http://purl.org/dc/terms/',
  schema: 'https://schema.org/',
  prov: 'http://www.w3.org/ns/prov#',
  dcat: 'http://www.w3.org/ns/dcat#',
};

/**
 * Prefixes for data that arrived without any (SPARQL results carry none): well-known
 * vocabularies, plus the empty prefix for the scheme's own namespace when its concepts' IRIs
 * start with the scheme IRI followed by "/" or "#". Nothing is named after part of an IRI.
 */
export const wellKnownPrefixes = (): Record<string, string> => ({ ...WELL_KNOWN });

export function prefixesFor(scheme: string, quads: Quad[]): Record<string, string> {
  const prefixes = { ...WELL_KNOWN };
  const subjects = new Set(quads.map(q => q.subject.value));
  subjects.delete(scheme);
  for (const sep of ['/', '#']) {
    const ns = scheme.endsWith(sep) ? scheme : scheme + sep;
    let n = 0;
    for (const s of subjects) if (s.startsWith(ns)) n++;
    if (subjects.size && n / subjects.size >= .5) { prefixes[''] = ns; break; }
  }
  return prefixes;
}

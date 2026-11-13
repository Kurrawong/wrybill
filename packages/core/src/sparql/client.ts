import { substitute, table, type Parameters } from './params.ts';
import { QUERIES, type QueryName } from './queries.ts';
import { dedupe, quadsFromRows, termReader, type Binding, type Quad, type Row } from '../term.ts';
import type { ParsedQuads } from '../n3.ts';
import { missingFields, readViewSettings, viewResult, viewRowsToQuads, type ViewResult } from '../view.ts';

export type { Binding, ParsedQuads, Row };

/**
 * Runs wrybill's named queries. Every runner takes the same names and parameters (see
 * runners.ts): `RuntimeRunner` applies them with @sparql-query-lib/runtime and sends the query to
 * an endpoint or to a store in the page; `SqlibRunner` sends them to a sqlib server.
 */
export interface Runner {
  select(name: QueryName, params?: Parameters, signal?: AbortSignal): Promise<Row[]>;
  /** Runs a named CONSTRUCT query. Only the Lucene index queries are CONSTRUCT; the RDF parser loads on first use. */
  construct(name: QueryName, params?: Parameters, signal?: AbortSignal): Promise<ParsedQuads>;
  /** Runs SELECT text that is not one of the named queries, such as a saved view. */
  selectText(query: string, params?: Parameters, signal?: AbortSignal): Promise<Row[]>;
  /** Runs CONSTRUCT text that is not one of the named queries. */
  constructText(query: string, params?: Parameters, signal?: AbortSignal): Promise<ParsedQuads>;
  /**
   * Runs SPARQL UPDATE text, such as a form's write query. Rejects with a SparqlError when the
   * source takes no updates: an endpoint opened as Direct has no update URL.
   */
  updateText(query: string, params?: Parameters, signal?: AbortSignal): Promise<void>;
}

/**
 * A query with its arguments: a named query, or the text of one whose text depends on an
 * index's configuration (see boundsQuery and suggestQuery).
 */
export type QueryCall = { name: QueryName; params: Parameters } | { text: string; params: Parameters };

/** The text a call sends, with its arguments substituted, for showing or copying. */
export const callText = (c: QueryCall): string => substitute('name' in c ? QUERIES[c.name] : c.text, c.params);

export const selectCall = (r: Runner, c: QueryCall, signal?: AbortSignal): Promise<Row[]> =>
  'name' in c ? r.select(c.name, c.params, signal) : r.selectText(c.text, c.params, signal);

export const constructCall = (r: Runner, c: QueryCall, signal?: AbortSignal): Promise<ParsedQuads> =>
  'name' in c ? r.construct(c.name, c.params, signal) : r.constructText(c.text, c.params, signal);

export class SparqlError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'SparqlError';
    this.status = status;
  }
}

/** Parses a CONSTRUCT response as Turtle or N-Triples, loading n3 on first use. */
export async function parseRdf(data: string, contentType: string, base: string): Promise<ParsedQuads> {
  const { parseQuads } = await import('../n3.ts');
  const format = /n-triples/i.test(contentType) ? 'application/n-triples' : 'text/turtle';
  try {
    return parseQuads(data, base, format);
  } catch (e) {
    throw new SparqlError(`${base} returned RDF that could not be parsed: ${(e as Error).message}`);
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

export interface OntologySummary {
  iri: string;
  /** Label in the preferred language when there is one; the full IRI when there is no label. */
  label: string;
  unlabelled: boolean;
  /** Classes and properties typed in the graph that declares the ontology. */
  terms: number;
}

function pickLabel(rows: Row[], lang: string): string | undefined {
  const labels = rows.map(r => r.label).filter((l): l is Binding => !!l && l.type === 'literal');
  if (!labels.length) return undefined;
  labels.sort((a, b) => a.value.localeCompare(b.value));
  const tag = (l: Binding) => l['xml:lang'] ?? '';
  return (labels.find(l => tag(l) === lang) ?? labels.find(l => tag(l).split('-')[0] === lang) ?? labels.find(l => !tag(l)) ?? labels[0]).value;
}

/** Rows grouped by the IRI in `key`, labelled and sorted by label. */
function summaries(rows: Row[], key: string, count: string, lang: string) {
  const by = new Map<string, Row[]>();
  for (const r of rows) {
    const s = r[key];
    if (!s || s.type !== 'uri') continue;
    by.set(s.value, [...(by.get(s.value) ?? []), r]);
  }
  return [...by].map(([iri, rs]) => {
    const label = pickLabel(rs, lang);
    return { iri, label: label ?? iri, unlabelled: label === undefined, n: Math.max(...rs.map(r => Number(r[count]?.value ?? 0))) };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

export async function listSchemes(runner: Runner, lang = 'en', signal?: AbortSignal): Promise<SchemeSummary[]> {
  return summaries(await runner.select('wrybill-schemes', {}, signal), 'scheme', 'concepts', lang)
    .map(({ n, ...s }) => ({ ...s, concepts: n }));
}

export async function listOntologies(runner: Runner, lang = 'en', signal?: AbortSignal): Promise<OntologySummary[]> {
  return summaries(await runner.select('wrybill-ontologies', {}, signal), 'ontology', 'terms', lang)
    .map(({ n, ...s }) => ({ ...s, terms: n }));
}

export interface ClassSummary {
  iri: string;
  /** Named instances. */
  instances: number;
}

/** Classes with named instances, most instances first. Labels come from the label cache. */
export async function listClasses(runner: Runner, signal?: AbortSignal): Promise<ClassSummary[]> {
  return (await runner.select('wrybill-classes', {}, signal))
    .filter(r => r.class?.type === 'uri')
    .map(r => ({ iri: r.class!.value, instances: Number(r.instances?.value ?? 0) }))
    .sort((a, b) => b.instances - a.instances || a.iri.localeCompare(b.iri));
}

/** What a source holds that wrybill can show: its concept schemes, its ontologies, and the classes of everything else. */
export interface Contents {
  schemes: SchemeSummary[];
  ontologies: OntologySummary[];
  classes: ClassSummary[];
}

/**
 * Runs the discover queries, 'wrybill-schemes', 'wrybill-ontologies' and 'wrybill-classes'.
 * A source that cannot answer the class query, which counts every typed resource, still lists
 * its schemes and ontologies.
 */
export async function discover(runner: Runner, lang = 'en', signal?: AbortSignal): Promise<Contents> {
  const [schemes, ontologies, classes] = await Promise.all([
    listSchemes(runner, lang, signal), listOntologies(runner, lang, signal),
    listClasses(runner, signal).catch(e => { if ((e as Error).name === 'AbortError') throw e; return []; }),
  ]);
  return { schemes, ontologies, classes };
}

/**
 * The triples a closure query returned, and the resources it was about: the concepts of a scheme,
 * or the focus nodes of a view. `buildVocab` reads the focus nodes as the concepts.
 */
export interface Closure {
  quads: Quad[];
  focus: string[];
}

export interface LoadOptions {
  /** Concepts per request. Defaults to 1000. */
  pageSize?: number;
  onProgress?: (concepts: number) => void;
  signal?: AbortSignal;
}

const rowsToQuads = async (rows: Promise<Row[]>) => quadsFromRows(await rows);

/** Appends without spreading, which overflows the call stack for a page of more than about 100,000 triples. */
function append<T>(to: T[], items: T[]) {
  for (const x of items) to.push(x);
}

/** Pages through a closure query of ?s ?p ?o rows until a page has fewer subjects than the page size. */
async function pages(run: (limit: number, offset: number) => Promise<Row[]>, opts: LoadOptions, into: Closure): Promise<Closure> {
  const pageSize = opts.pageSize ?? 1000;
  for (let offset = 0; ; offset += pageSize) {
    const page = quadsFromRows(await run(pageSize, offset), termReader());
    const subjects = [...new Set(page.filter(q => q.subject.termType === 'NamedNode').map(q => q.subject.value))];
    append(into.quads, page);
    append(into.focus, subjects);
    opts.onProgress?.(into.focus.length);
    if (subjects.length < pageSize) break;
  }
  return into;
}

/**
 * A scheme's triples, its collections' triples and its concepts' triples, from 'wrybill-scheme',
 * 'wrybill-scheme-collections' and 'wrybill-scheme-concepts', a page of concepts at a time. The
 * collections are not focus nodes: `buildVocab` reads them from the quads by type.
 */
export async function loadScheme(runner: Runner, scheme: string, opts: LoadOptions = {}): Promise<Closure> {
  const arg = { tables: [table('scheme', [scheme])] };
  const [own, collections] = await Promise.all([
    rowsToQuads(runner.select('wrybill-scheme', arg, opts.signal)),
    rowsToQuads(runner.select('wrybill-scheme-collections', arg, opts.signal)),
  ]);
  return pages((limit, offset) => runner.select('wrybill-scheme-concepts', { ...arg, limits: { 1: limit }, offsets: { 2: offset } }, opts.signal), opts, { quads: [...own, ...collections], focus: [] });
}

/** The instances of a class, from 'wrybill-class-members', a page at a time. */
export function loadClass(runner: Runner, cls: string, opts: LoadOptions = {}): Promise<Closure> {
  const arg = { tables: [table('class', [cls])] };
  return pages((limit, offset) => runner.select('wrybill-class-members', { ...arg, limits: { 1: limit }, offsets: { 2: offset } }, opts.signal), opts, { quads: [], focus: [] });
}

/** The concepts in no scheme, from 'wrybill-unscheme-concepts', a page at a time. */
export function loadUnschemed(runner: Runner, opts: LoadOptions = {}): Promise<Closure> {
  return pages((limit, offset) => runner.select('wrybill-unscheme-concepts', { limits: { 1: limit }, offsets: { 2: offset } }, opts.signal), opts, { quads: [], focus: [] });
}

/** Every triple in the graph that declares an ontology, from 'wrybill-ontology', in one response. */
export function loadOntology(runner: Runner, ontology: string, signal?: AbortSignal): Promise<Quad[]> {
  return rowsToQuads(runner.select('wrybill-ontology', { tables: [table('ontology', [ontology])] }, signal));
}

/** The triples about one resource and the blank nodes under it, from 'wrybill-resource'. */
export function loadResource(runner: Runner, iri: string, signal?: AbortSignal): Promise<Quad[]> {
  return rowsToQuads(runner.select('wrybill-resource', { tables: [table('resource', [iri])] }, signal));
}

/**
 * A scheme loaded through a view's SELECT query (see view.ts): the scheme's own triples, the
 * triples the view's rows describe, and how to show them, a page of focus nodes at a time.
 */
export async function loadView(runner: Runner, scheme: string, query: string, opts: LoadOptions = {}): Promise<Closure & { view: ViewResult }> {
  const settings = readViewSettings(query) ?? { fields: [] };
  const pageSize = opts.pageSize ?? 1000;
  // A view of a class pages through its instances; it has no scheme triples or collections to read.
  if (settings.members === 'type') {
    const quads: Quad[] = [], focus: string[] = [];
    const targ = { tables: [table('class', [scheme])] };
    for (let offset = 0; ; offset += pageSize) {
      const page = viewRowsToQuads(await runner.selectText(query, { ...targ, limits: { 1: pageSize }, offsets: { 2: offset } }, opts.signal));
      append(quads, page.quads);
      append(focus, page.focus);
      opts.onProgress?.(focus.length);
      if (page.focus.length < pageSize) break;
    }
    return { quads, focus, view: { ...viewResult(settings), missing: missingFields(settings, quads, focus) } };
  }
  const arg = { tables: [table('scheme', [scheme])] };
  // The scheme's collections are read as with the plain closure, so arrays stay whatever the view fetches.
  const [own, collections] = await Promise.all([
    rowsToQuads(runner.select('wrybill-scheme', arg, opts.signal)),
    rowsToQuads(runner.select('wrybill-scheme-collections', arg, opts.signal)),
  ]);
  const quads = [...own, ...collections];
  const focus: string[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const rows = await runner.selectText(query, { ...arg, limits: { 1: pageSize }, offsets: { 2: offset } }, opts.signal);
    const page = viewRowsToQuads(rows);
    append(quads, page.quads);
    append(focus, page.focus);
    opts.onProgress?.(focus.length);
    if (page.focus.length < pageSize) break;
  }
  return { quads, focus, view: { ...viewResult(settings), missing: missingFields(settings, quads, focus) } };
}

/**
 * The source triples a view selects, for RDF export: the triples its rows describe, each once.
 * These are the triples the view's CONSTRUCT form (see `viewConstruct`) returns.
 */
export async function exportView(runner: Runner, scheme: string, query: string, opts: LoadOptions = {}): Promise<Quad[]> {
  return dedupe((await loadView(runner, scheme, query, opts)).quads);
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

/**
 * Which properties a scheme's concepts use, over a sample of up to `sampleSize` concepts; or,
 * with `members` 'type', which properties a class's instances use.
 */
export async function profileScheme(runner: Runner, scheme: string, sampleSize = 1000, signal?: AbortSignal, members: 'scheme' | 'type' = 'scheme'): Promise<Profile> {
  const params = { tables: [table(members === 'type' ? 'class' : 'scheme', [scheme])], limits: { 1: sampleSize } };
  const [rows, size] = await Promise.all([
    runner.select(members === 'type' ? 'wrybill-class-profile' : 'wrybill-profile', params, signal),
    runner.select(members === 'type' ? 'wrybill-class-sample-size' : 'wrybill-sample-size', params, signal),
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

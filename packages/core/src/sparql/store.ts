import type { ExportBundle } from '@sparql-query-lib/runtime';
import type { OxigraphStore } from '@sparql-query-lib/runtime-oxigraph';
import { ParseError } from '../parse.ts';
import { RuntimeRunner } from './runners.ts';

/**
 * A runner over an Oxigraph store in the page: deployment option 2 in docs/architecture.md.
 *
 * Oxigraph and the adapter that makes it a runtime executor, @sparql-query-lib/runtime-oxigraph,
 * are imported when the first store is made, so a page that never opens a local source never
 * downloads Oxigraph's WebAssembly.
 *
 * Each document is loaded into its own named graph, so that 'wrybill-ontology' can read an
 * ontology's closure as the graph that declares it. Queries see the union of the graphs as their
 * default graph, so the scheme queries read every document at once, as they read an endpoint.
 */

/**
 * The page size for closure queries against a store in the page: large enough that every closure
 * is one query. Paging keeps an endpoint's responses small, but each page re-evaluates the
 * membership pattern over the whole store, so against a store it only adds time: 20,000 concepts
 * took 3.6 s in 21 pages and 0.75 s in one, in Node (see docs/architecture.md).
 */
export const STORE_PAGE_SIZE = 1_000_000;

/**
 * The named graph that holds what updates write to the default graph. Queries read the union of
 * the named graphs as their default graph, and the real default graph is not part of that union,
 * so triples left there would be invisible to every query. `storeSource` moves this graph into the
 * default graph for the length of each update and back afterwards, so an update reads and writes
 * the default graph as it would on an endpoint.
 */
export const EDITS_GRAPH = 'urn:wrybill:edits';

export interface StoreDocument {
  content: string;
  /** Media type; Turtle when absent. */
  format?: string;
  /** The named graph to load the document into, such as the URL it came from. */
  graph: string;
  /** Base IRI for relative IRIs in the document. */
  baseIri?: string;
  /** A name for the document, such as its file name, put before its parse errors. */
  label?: string;
}

export interface StoreSource {
  runner: RuntimeRunner;
  /** Prefixes the documents declare, for showing IRIs as prefixed names. */
  prefixes: Record<string, string>;
  /** Triples loaded, over all documents. */
  triples: number;
}

/**
 * The prefixes declared in Turtle or TriG text, read with a pattern rather than a parser. They are
 * used only to show IRIs as prefixed names, so a declaration the pattern misses costs nothing but
 * a longer IRI on screen.
 */
export function declaredPrefixes(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/^\s*@?prefix\s+([\p{L}\p{N}_.-]*):\s*<([^>\s]*)>/gimu)) out[m[1]] ??= m[2];
  return out;
}

type Oxigraph = typeof import('oxigraph');
let oxigraph: Promise<Oxigraph> | undefined;

/** Oxigraph, with its WebAssembly initialised in a browser. Its Node build has no initialiser and is ready on import. */
export function loadOxigraph(): Promise<Oxigraph> {
  return oxigraph ??= import('oxigraph').then(async ox => {
    const init = (ox as { default?: unknown }).default;
    if (typeof init === 'function') await (init as () => Promise<unknown>)();
    return ox;
  });
}

/** Turns Oxigraph's parse error, such as "Parser error at line 3 column 5: …", into a ParseError with the line. */
function parseError(e: unknown): ParseError {
  const msg = e instanceof Error ? e.message : String(e);
  const m = msg.match(/line (\d+)/i);
  return new ParseError(msg.replace(/^.*?(?:line \d+ column \d+|line \d+)\s*:?\s*/i, '').replace(/\.$/, '') || msg, m ? Number(m[1]) : undefined);
}

/** Loads the documents into a new store and returns a runner for wrybill's queries over it. Throws ParseError when a document cannot be read. */
export async function storeSource(name: string, documents: StoreDocument[], bundle: ExportBundle): Promise<StoreSource> {
  const [ox, { oxigraphExecutor }] = await Promise.all([loadOxigraph(), import('@sparql-query-lib/runtime-oxigraph')]);
  const store = new ox.Store();
  const prefixes: Record<string, string> = {};
  for (const d of documents) {
    try {
      store.load(d.content, { format: d.format ?? 'text/turtle', to_graph_name: ox.namedNode(d.graph), ...(d.baseIri ? { base_iri: d.baseIri } : {}) });
    } catch (e) {
      const err = parseError(e);
      throw d.label ? new ParseError(`${d.label}: ${err.message}`, err.line) : err;
    }
    Object.assign(prefixes, declaredPrefixes(d.content));
  }
  const union: OxigraphStore = {
    query: (query, options) => store.query(query, { ...options, use_default_graph_as_union: true }) as ReturnType<OxigraphStore['query']>,
    load: (input, options) => store.load(input, options),
    update: (text, options) => {
      const edits = `<${EDITS_GRAPH}>`;
      store.update(`INSERT { ?s ?p ?o } WHERE { GRAPH ${edits} { ?s ?p ?o } } ; DROP SILENT GRAPH ${edits}`);
      try { store.update(text, options); } finally {
        store.update(`INSERT { GRAPH ${edits} { ?s ?p ?o } } WHERE { ?s ?p ?o } ; DROP SILENT DEFAULT`);
      }
    },
    get size() { return store.size; },
  };
  const executor = await oxigraphExecutor({ store: union });
  return { runner: new RuntimeRunner({ name, executor }, bundle), prefixes, triples: store.size };
}

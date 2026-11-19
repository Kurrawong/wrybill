import { fromBundle, type ExportBundle, type QueryLibrary, type RdfPayload, type SparqlSelectResults } from '@sparql-query-lib/runtime';
import { loadOxigraph } from '../sparql/store.ts';
import { toWire } from '../sparql/runners.ts';
import type { Parameters, Term as ParamTerm } from '../sparql/params.ts';
import { blankNode, literal, namedNode, type Quad, type Row, type Term } from '../term.ts';
import { toNTriples } from './roundtrip.ts';

/**
 * An index definition, with the Fuseki configuration around it, held in an Oxigraph store in the
 * page and edited by a sqlib library run with @sparql-query-lib/runtime: the library's updates
 * change the store, and its queries read it. The library is given as an export bundle with its
 * updates (`sqlib export --updates`); jena-lucene-demo's index-config library is the one the
 * index builder expects, with the update and query names in INDEX_CONFIG.
 */

/** The names the index builder calls in the index-config library. */
export const INDEX_CONFIG = {
  putIndex: 'put-index', addShape: 'add-shape', addTargetClass: 'add-target-class', removeShape: 'remove-shape',
  putField: 'put-field', removeField: 'remove-field', bindField: 'bind-field', unbindField: 'unbind-field',
  assembler: 'export-assembler', checkPrefix: 'check-', combinedCheck: 'check-definition',
} as const;

/** An argument: an IRI as `{ iri }`, a string, a boolean or a number as a typed literal, or undefined for none. */
export type Arg = { iri: string } | string | boolean | number | undefined;

const XSD = 'http://www.w3.org/2001/XMLSchema#';

function param(v: Exclude<Arg, undefined>): ParamTerm {
  if (typeof v === 'object') return { type: 'uri', value: v.iri };
  if (typeof v === 'boolean') return { type: 'literal', value: String(v), datatype: XSD + 'boolean' };
  if (typeof v === 'number') return { type: 'literal', value: String(v), datatype: XSD + (Number.isInteger(v) ? 'integer' : 'decimal') };
  return { type: 'literal', value: v };
}

/** Named arguments as one table argument per parameter; undefined ones are left out, so they stay UNDEF. */
export function args(a: Record<string, Arg>): Parameters {
  return { tables: Object.entries(a).filter(([, v]) => v !== undefined).map(([k, v]) => ({ vars: [k], rows: [{ [k]: param(v as Exclude<Arg, undefined>) }] })) };
}

export interface Breach {
  /** The check query's name, such as check-field-name-missing. */
  check: string;
  rule: string;
  focus: string;
  detail: string;
}

/**
 * What the index builder needs from a definition store. `DefinitionStore` implements it in the
 * thread that creates it; `DefinitionClient` (definition-client.ts) implements it by messages to a
 * `DefinitionStore` in a Web Worker, so that Oxigraph's queries and updates and the checks do not
 * run on the page's main thread.
 */
export interface DefinitionApi {
  /** The names of the check queries `check` runs. */
  readonly checks: string[];
  quads(): Promise<Quad[]>;
  dump(): Promise<string>;
  replace(quads: Quad[]): Promise<void>;
  add(quads: Quad[]): Promise<void>;
  update(name: string, a: Record<string, Arg>): Promise<boolean>;
  select(name: string, a?: Record<string, Arg>): Promise<Row[]>;
  addConstructed(name: string, a: Record<string, Arg>): Promise<void>;
  check(): Promise<Breach[]>;
}

type Ox = Awaited<ReturnType<typeof loadOxigraph>>;
type OxStore = InstanceType<Ox['Store']>;

export class DefinitionStore implements DefinitionApi {
  readonly #ox: Ox;
  readonly #store: OxStore;
  readonly #lib: QueryLibrary;
  readonly checks: string[];

  private constructor(ox: Ox, store: OxStore, lib: QueryLibrary, bundle: ExportBundle) {
    this.#ox = ox;
    this.#store = store;
    this.#lib = lib;
    this.checks = Object.keys(bundle.queries).filter(n => n.startsWith(INDEX_CONFIG.checkPrefix) && n !== INDEX_CONFIG.combinedCheck).sort();
  }

  /** A store over the bundle's library, holding `ntriples` when given. */
  static async create(bundle: ExportBundle, ntriples = ''): Promise<DefinitionStore> {
    const [ox, { oxigraphExecutor }] = await Promise.all([loadOxigraph(), import('@sparql-query-lib/runtime-oxigraph')]);
    const store = new ox.Store();
    if (ntriples.trim()) store.load(ntriples, { format: 'application/n-triples' });
    const executor = await oxigraphExecutor({ store: store as never });
    return new DefinitionStore(ox, store, fromBundle(bundle, { executor }), bundle);
  }

  get size(): number { return this.#store.size; }

  /** Every triple, as core terms. */
  async quads(): Promise<Quad[]> {
    const term = (t: { termType: string; value: string; language?: string; datatype?: { value: string } }): Term =>
      t.termType === 'NamedNode' ? namedNode(t.value) : t.termType === 'BlankNode' ? blankNode(t.value)
        : literal(t.value, t.language ? t.language : t.datatype ? namedNode(t.datatype.value) : undefined);
    return this.#store.match(null, null, null, this.#ox.defaultGraph()).map(q => ({
      subject: term(q.subject) as Quad['subject'], predicate: namedNode(q.predicate.value), object: term(q.object),
    }));
  }

  /** The triples as N-Triples, to keep in local storage. */
  async dump(): Promise<string> { return this.#dump(); }

  #dump(): string { return this.#store.dump({ format: 'application/n-triples', from_graph_name: this.#ox.defaultGraph() }); }

  /** Replaces every triple with these. */
  async replace(quads: Quad[]): Promise<void> {
    this.#store.update('CLEAR DEFAULT');
    await this.add(quads);
  }

  async add(quads: Quad[]): Promise<void> {
    if (quads.length) this.#store.load(toNTriples(quads), { format: 'application/n-triples' });
  }

  /**
   * Runs one of the library's updates. Returns false when the store did not change: the update's
   * own checks refused its arguments, or it had nothing to do.
   */
  async update(name: string, a: Record<string, Arg>): Promise<boolean> {
    const before = this.#dump();
    await this.#lib.update(name).run(toWire(args(a)));
    return this.#dump() !== before;
  }

  async select(name: string, a: Record<string, Arg> = {}): Promise<Row[]> {
    const res = await this.#lib.query(name).select(toWire(args(a))) as SparqlSelectResults;
    return res.results.bindings as Row[];
  }

  /** Runs one of the library's CONSTRUCT queries and adds its triples to the store. */
  async addConstructed(name: string, a: Record<string, Arg>): Promise<void> {
    const rdf = await this.#lib.query(name).construct(toWire(args(a))) as RdfPayload;
    this.#store.load(rdf.data, { format: rdf.contentType.split(';')[0].trim() || 'text/turtle' });
  }

  /** Runs every check-* query of the library, each with no arguments, and returns their rows. */
  async check(): Promise<Breach[]> {
    const out: Breach[] = [];
    for (const name of this.checks) {
      for (const r of await this.select(name)) out.push({ check: name, rule: r.rule?.value ?? name, focus: r.focus?.value ?? '', detail: r.detail?.value ?? '' });
    }
    return out;
  }
}

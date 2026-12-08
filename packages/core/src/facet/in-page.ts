import MiniSearch from 'minisearch';
import { SparqlError, type Runner } from '../sparql/client.ts';
import { table, type Parameters } from '../sparql/params.ts';
import type { QueryName } from '../sparql/queries.ts';
import type { ParsedQuads } from '../n3.ts';
import type { Binding, Quad, Row } from '../term.ts';
import { indexFromLucConfig, type IndexField, type TextIndexConfig } from './config.ts';

/**
 * Jena-Lucene search answered in the page, in plain JavaScript. A runner that takes the calls the
 * Jena-Lucene search page makes (luc:config, luc:query, luc:facet and luc:match, through the
 * wrybill-lucene-* queries) and answers them from documents that code in the page builds: one per
 * searchable entity, with its values by field. Every other call goes to another runner, such as
 * a store in the page. So the search page, its form and its cards run unchanged with no Lucene
 * index and no SPARQL for the search.
 *
 * The documents come from a `SearchDocuments` function, which a deployment writes for its data
 * (see demo/birds/search/birds.js); it reads the triples through a `TripleGraph`. The
 * configuration given to the constructor names the fields, their types and hierarchies, as
 * luc:config would; its paths are not read.
 *
 * Differences from jena-facet:
 * - The query string is matched with MiniSearch: all words, by prefix, with one typo allowed in
 *   words of five letters or more. Lucene operators, field prefixes and phrases are read as words.
 * - Fields in an idx:nested block are matched as values of the entity, not per child record.
 * - luc:stats, cursor paging and luc:facet's count mode are refused, so the page uses its
 *   fallbacks: no figures, offset paging, and one facet call per selected list.
 * - Scores are MiniSearch's.
 */

/** One searchable entity: its IRI, its classes and its values by field IRI. */
export interface SearchDocument {
  id: string;
  types: string[];
  values: Record<string, (string | number)[]>;
}

/** The documents of the index named `index`, read from `graph`. */
export type SearchDocuments = (index: string, graph: TripleGraph) => SearchDocument[] | Promise<SearchDocument[]>;

/** Triples indexed by subject and by object, for code that walks them. Values are IRIs or literal values as strings. */
export class TripleGraph {
  #out = new Map<string, Map<string, string[]>>();
  #in = new Map<string, Map<string, string[]>>();

  constructor(quads: Iterable<Quad>) {
    const add = (m: Map<string, Map<string, string[]>>, a: string, p: string, b: string) => {
      let byP = m.get(a);
      if (!byP) m.set(a, (byP = new Map()));
      const vs = byP.get(p);
      if (!vs) byP.set(p, [b]);
      else if (!vs.includes(b)) vs.push(b);
    };
    for (const q of quads) {
      if (q.subject.termType === 'BlankNode' || q.object.termType === 'BlankNode') continue;
      add(this.#out, q.subject.value, q.predicate.value, q.object.value);
      if (q.object.termType === 'NamedNode') add(this.#in, q.object.value, q.predicate.value, q.subject.value);
    }
  }

  /** The values at the end of a chain of predicates from `s`. */
  path(s: string, ...predicates: string[]): string[] {
    let at = [s];
    for (const p of predicates) at = [...new Set(at.flatMap(x => this.#out.get(x)?.get(p) ?? []))];
    return at;
  }

  /** The subjects with `o` as a value of `p`. */
  subjects(p: string, o: string): string[] { return this.#in.get(o)?.get(p) ?? []; }

  /** The instances of a class. */
  instances(cls: string): string[] { return this.subjects('http://www.w3.org/1999/02/22-rdf-syntax-ns#type', cls); }
}

type Value = string | number;

interface Doc {
  id: string;
  types: string[];
  /** Values by field IRI. */
  values: Map<string, Value[]>;
}

interface Built {
  ix: TextIndexConfig;
  docs: Doc[];
  byId: Map<string, Doc>;
  text: MiniSearch<{ id: number } & Record<string, string>>;
  /** MiniSearch field names by field IRI. */
  slot: Map<string, string>;
}

const NUMERIC = new Set<IndexField['type']>(['INT', 'LONG', 'DOUBLE']);

const lit = (value: string): Binding => ({ type: 'literal', value });
const int = (n: number): Binding => ({ type: 'literal', value: String(n), datatype: 'http://www.w3.org/2001/XMLSchema#integer' });
const uri = (value: string): Binding => ({ type: 'uri', value });

/** The value of a one-variable literal parameter. */
function arg(params: Parameters | undefined, name: string): string | undefined {
  for (const t of params?.tables ?? []) {
    const i = t.vars.indexOf(name);
    if (i >= 0) return t.rows[0]?.[name]?.value;
  }
  return undefined;
}

/** The values of a one-variable parameter, every row. */
function args(params: Parameters | undefined, name: string): string[] {
  for (const t of params?.tables ?? []) if (t.vars.includes(name)) return t.rows.map(r => r[name]?.value).filter((v): v is string => v !== undefined);
  return [];
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Whether `typed` matches `value` as a field's own text query: every word a prefix of a word of the value, or the value's start for an edge-n-gram value field. */
function textMatches(f: IndexField | undefined, value: Value, typed: string): boolean {
  const v = String(value);
  if (f?.prefix === 'value') return fold(v).startsWith(fold(typed.trim()));
  const have = words(v);
  return words(typed).every(w => have.some(h => h.startsWith(w)));
}

const compare = (a: Value, b: Value) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);

/** A filter value in the field's kind: a number for a numeric field. */
const asValue = (f: IndexField | undefined, v: unknown): Value => (f && NUMERIC.has(f.type) ? Number(v) : String(v));

export class InPageLucene implements Runner {
  #base: Runner;
  #config: ParsedQuads;
  #graph: () => Promise<TripleGraph>;
  #documents: SearchDocuments;
  #built = new Map<string, Promise<Built>>();

  /**
   * `config`: the fields of every index, as luc:config would return them. `graph`: the triples
   * the documents are read from. `documents`: the code that reads them.
   */
  constructor(base: Runner, config: ParsedQuads, graph: () => Promise<TripleGraph>, documents: SearchDocuments) {
    this.#base = base;
    this.#config = config;
    this.#graph = graph;
    this.#documents = documents;
  }

  // ---------- building an index ----------

  #index(selector: string): Promise<Built> {
    let p = this.#built.get(selector);
    if (!p) {
      p = this.#build(selector);
      p.catch(() => this.#built.delete(selector));
      this.#built.set(selector, p);
    }
    return p;
  }

  async #build(selector: string): Promise<Built> {
    const ix = indexFromLucConfig(this.#config, selector);
    if (!ix) throw new SparqlError(`No index ${selector} in the configuration`);
    const found = await this.#documents(selector, await this.#graph());
    const docs: Doc[] = found.map(d => {
      const values = new Map<string, Value[]>();
      for (const [field, vs] of Object.entries(d.values)) {
        const f = ix.fields.find(x => x.iri === field);
        const kept = [...new Set(vs.map(v => asValue(f, v)))].filter(v => !(typeof v === 'number' && Number.isNaN(v)));
        if (kept.length) values.set(field, kept);
      }
      return { id: d.id, types: d.types, values };
    });
    const byId = new Map(docs.map(d => [d.id, d]));
    const textFields = ix.fields.filter(f => f.type === 'TEXT' || f.type === 'KEYWORD');
    const slot = new Map(textFields.map((f, i) => [f.iri, `f${i}`]));
    const text = new MiniSearch<{ id: number } & Record<string, string>>({
      fields: [...slot.values()],
      storeFields: [],
      processTerm: t => fold(t),
      tokenize: s => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean),
      searchOptions: { prefix: true, fuzzy: t => (t.length >= 5 ? 1 : 0), combineWith: 'AND' },
    });
    text.addAll(docs.map((d, id) => {
      const doc: { id: number } & Record<string, string> = { id } as never;
      for (const f of textFields) {
        // An IRI value is searched by its last segment, so a keyword field of IRIs adds no noise.
        const vs = (d.values.get(f.iri) ?? []).map(v => (f.type === 'KEYWORD' && /^\w+:\/\//.test(String(v)) ? '' : String(v)));
        doc[slot.get(f.iri)!] = vs.join(' \n ');
      }
      return doc;
    }));
    return { ix, docs, byId, text, slot };
  }

  // ---------- luc:query ----------

  /** The fields a query string searches: "default" for the index's default-search fields, or a JSON list of field IRIs. */
  #searched(b: Built, spec: string | undefined): IndexField[] {
    if (spec && spec !== 'default') {
      try {
        const list = JSON.parse(spec) as string[];
        return b.ix.fields.filter(f => list.includes(f.iri));
      } catch { /* a single field name */ return b.ix.fields.filter(f => f.iri === spec); }
    }
    const defaults = b.ix.fields.filter(f => f.defaultSearch);
    return defaults.length ? defaults : b.ix.fields.filter(f => f.type === 'TEXT');
  }

  /** The documents the query string matches, with scores; every document when the string is blank or "*". */
  #matchText(b: Built, text: string, fields: IndexField[]): Map<Doc, number> {
    const q = text.replace(/\b(AND|OR|NOT)\b/g, ' ').replace(/[+\-!(){}[\]^"~*?:\\/]/g, ' ').trim();
    if (!q) return new Map(b.docs.map(d => [d, 1]));
    const names = fields.map(f => b.slot.get(f.iri)).filter((s): s is string => !!s);
    if (!names.length) return new Map();
    return new Map(b.text.search(q, { fields: names }).map(h => [b.docs[h.id as number], h.score]));
  }

  /** Whether a document passes a CQL2-JSON filter; `skip` leaves out the clauses on some fields (sideways counting). */
  #passes(b: Built, d: Doc, node: unknown, skip?: Set<string>): boolean {
    const n = node as { op?: string; args?: unknown[] } | undefined;
    if (!n || !n.op) return true;
    const a = n.args ?? [];
    switch (n.op) {
      case 'and': return a.every(x => this.#passes(b, d, x, skip));
      case 'or': return a.some(x => this.#passes(b, d, x, skip));
      case 'not': return !this.#passes(b, d, a[0], skip);
    }
    const field = (a[0] as { property?: string } | undefined)?.property;
    if (!field) return true;
    if (skip?.has(field)) return true;
    const f = b.ix.fields.find(x => x.iri === field);
    const vs = d.values.get(field) ?? [];
    switch (n.op) {
      case '=': { const want = asValue(f, a[1]); return vs.some(v => compare(v, want) === 0); }
      case 'in': { const want = (a[1] as unknown[]).map(x => asValue(f, x)); return vs.some(v => want.some(w => compare(v, w) === 0)); }
      case 'text_query': return vs.some(v => textMatches(f, v, String(a[1])));
      case 'between': { const lo = asValue(f, a[1]), hi = asValue(f, a[2]); return vs.some(v => compare(v, lo) >= 0 && compare(v, hi) <= 0); }
      case '>=': { const lo = asValue(f, a[1]); return vs.some(v => compare(v, lo) >= 0); }
      case '<=': { const hi = asValue(f, a[1]); return vs.some(v => compare(v, hi) <= 0); }
      case '>': { const lo = asValue(f, a[1]); return vs.some(v => compare(v, lo) > 0); }
      case '<': { const hi = asValue(f, a[1]); return vs.some(v => compare(v, hi) < 0); }
      // A spatial clause matches every document: the index keeps no geometry.
      default: return true;
    }
  }

  /** The documents a search matches, ranked: by score, or by the sort spec. */
  #search(b: Built, spec: string | undefined, text: string, filter: string, sort?: string, skip?: Set<string>): { doc: Doc; score: number }[] {
    const scored = this.#matchText(b, text, this.#searched(b, spec));
    const cql = filter ? JSON.parse(filter) : undefined;
    const hits = [...scored].filter(([d]) => this.#passes(b, d, cql, skip)).map(([doc, score]) => ({ doc, score }));
    const s = sort ? (JSON.parse(sort) as { field: string; order?: 'asc' | 'desc' }) : undefined;
    if (s) {
      const dir = s.order === 'desc' ? -1 : 1;
      const key = (d: Doc) => { const vs = d.values.get(s.field) ?? []; return vs.length ? [...vs].sort(compare)[dir > 0 ? 0 : vs.length - 1] : undefined; };
      hits.sort((x, y) => {
        const kx = key(x.doc), ky = key(y.doc);
        if (kx === undefined) return ky === undefined ? 0 : 1;
        if (ky === undefined) return -1;
        return dir * compare(kx, ky);
      });
    } else if (text.trim()) hits.sort((x, y) => y.score - x.score);
    return hits;
  }

  #hits(b: Built, params: Parameters | undefined, matches: boolean): Row[] {
    const text = arg(params, 'text') ?? '';
    const hits = this.#search(b, arg(params, 'fields'), text, arg(params, 'filter') ?? '', arg(params, 'sort') || undefined);
    const limit = Number(arg(params, 'limit') ?? 10), offset = Number(arg(params, 'offset') ?? 0);
    const rows: Row[] = [];
    const searched = this.#searched(b, arg(params, 'fields'));
    hits.slice(offset, offset + limit).forEach((h, i) => {
      const base: Row = { entity: uri(h.doc.id), score: lit(String(h.score)), totalHits: int(hits.length), rank: int(offset + i + 1) };
      const types = h.doc.types.length ? h.doc.types : [undefined];
      // luc:match: the searched fields whose values hold the query's words.
      const found = matches && text.trim() ? searched.flatMap(f => (h.doc.values.get(f.iri) ?? []).filter(v => textMatches(undefined, v, text) || words(text).some(w => words(String(v)).some(x => x.startsWith(w)))).map(v => [f, v] as const)) : [];
      for (const t of types) {
        const row = { ...base, ...(t ? { type: uri(t) } : {}) };
        if (found.length) for (const [f, v] of found) rows.push({ ...row, matchField: uri(f.iri), matchValue: lit(String(v)) });
        else rows.push(row);
      }
    });
    return rows;
  }

  // ---------- luc:facet ----------

  #facets(b: Built, params: Parameters | undefined): Row[] {
    const filter = arg(params, 'filter') ?? '';
    const requests = JSON.parse(arg(params, 'facets') ?? '[]') as (string | { field: string; ranges: (number | string | null)[] })[];
    const hits = this.#search(b, arg(params, 'fields'), arg(params, 'text') ?? '', filter);
    const max = Number(arg(params, 'maxValues') ?? 0);
    const cql = filter ? JSON.parse(filter) : undefined;
    const rows: Row[] = [];
    for (const req of requests) {
      if (typeof req !== 'string') {
        const f = b.ix.fields.find(x => x.iri === req.field);
        for (let i = 0; i + 1 < req.ranges.length; i++) {
          const lo = req.ranges[i], hi = req.ranges[i + 1];
          const n = hits.filter(h => (h.doc.values.get(req.field) ?? []).some(v => (lo === null || compare(v, asValue(f, lo)) >= 0) && (hi === null || compare(v, asValue(f, hi)) < 0))).length;
          rows.push({ field: lit(req.field), ...(lo !== null ? { low: lit(String(lo)) } : {}), ...(hi !== null ? { high: lit(String(hi)) } : {}), count: int(n) });
        }
        continue;
      }
      // A hierarchy's dimension: the values of the level below those its `=` clauses drill down to.
      const tree = b.ix.hierarchies.find(h => h.dimension === req);
      let field = req;
      if (tree) {
        const drilled = (lvl: string) => JSON.stringify(cql ?? {}).includes(`{"op":"=","args":[{"property":${JSON.stringify(lvl)}}`);
        let depth = 0;
        while (depth < tree.levels.length - 1 && drilled(tree.levels[depth])) depth++;
        field = tree.levels[depth];
      }
      const counts = new Map<string, number>();
      for (const h of hits) for (const v of new Set((h.doc.values.get(field) ?? []).map(String))) counts.set(v, (counts.get(v) ?? 0) + 1);
      const sorted = [...counts].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
      for (const [v, n] of max ? sorted.slice(0, max) : sorted) rows.push({ field: lit(req), value: lit(v), count: int(n) });
    }
    return rows;
  }

  // ---------- the runner ----------

  async select(name: QueryName, params?: Parameters, signal?: AbortSignal): Promise<Row[]> {
    switch (name) {
      case 'wrybill-lucene-hits': return this.#hits(await this.#index(arg(params, 'index')!), params, false);
      case 'wrybill-lucene-hits-matches': return this.#hits(await this.#index(arg(params, 'index')!), params, true);
      case 'wrybill-lucene-facets': return this.#facets(await this.#index(arg(params, 'index')!), params);
      case 'wrybill-lucene-hits-after':
      case 'wrybill-lucene-hits-matches-after':
      case 'wrybill-lucene-facets-mode':
        throw new SparqlError(`${name} is not answered in the page`);
      case 'wrybill-lucene-entities': {
        const b = await this.#index(arg(params, 'index')!);
        const hits = this.#search(b, 'default', arg(params, 'text') ?? '', arg(params, 'filter') ?? '');
        return hits.slice(0, Number(arg(params, 'limit') ?? 10)).map(h => ({ value: uri(h.doc.id), totalHits: int(hits.length) }));
      }
      case 'wrybill-lucene-coverage':
      case 'wrybill-lucene-coverage-nodes': {
        const b = await this.#index(arg(params, 'index')!);
        const sample = b.docs.slice(0, Number(arg(params, 'sample') ?? 200)).map(d => d.id);
        const rows = await this.#base.select('wrybill-coverage-of', { tables: [table('s', sample)] }, signal);
        return rows.map(r => ({ ...r, total: int(b.docs.length) }));
      }
      case 'wrybill-lucene-coverage-next': {
        const b = await this.#index(arg(params, 'index')!);
        const sample = b.docs.slice(0, Number(arg(params, 'sample') ?? 200)).map(d => d.id);
        return this.#base.select('wrybill-coverage-next-of', { tables: [table('s', sample), table('p1', args(params, 'p1'))] }, signal);
      }
    }
    return this.#base.select(name, params, signal);
  }

  async construct(name: QueryName, params?: Parameters, signal?: AbortSignal): Promise<ParsedQuads> {
    if (name === 'wrybill-lucene-config') {
      const ix = indexFromLucConfig(this.#config, arg(params, 'selector') ?? '');
      if (!ix) return Object.assign([] as Quad[], { prefixes: this.#config.prefixes });
      return this.#config;
    }
    if (name === 'wrybill-lucene-stats') throw new SparqlError('luc:stats is not answered in the page');
    return this.#base.construct(name, params, signal);
  }

  /**
   * Text that calls luc:query: the search page's typeahead and a sortable field's bounds. Both
   * read the field's values for the hits; the page reads its rows by ?entity, ?value and ?rank,
   * or ?end and ?value.
   */
  async selectText(query: string, params?: Parameters, signal?: AbortSignal): Promise<Row[]> {
    if (!/luc:query/.test(query)) return this.#base.selectText(query, params, signal);
    const b = await this.#index(arg(params, 'index')!);
    if (/\?end/.test(query)) {
      const sort = params?.tables?.find(t => t.vars.includes('sort'))?.rows[0]?.sort?.value;
      const field = sort ? (JSON.parse(sort) as { field: string }).field : '';
      const all = b.docs.flatMap(d => d.values.get(field) ?? []).sort(compare);
      return all.length ? [{ end: lit('min'), value: lit(String(all[0])) }, { end: lit('max'), value: lit(String(all[all.length - 1])) }] : [];
    }
    const fieldIri = args(params, 'field')[0];
    const hits = this.#search(b, arg(params, 'fields'), arg(params, 'text') ?? '', arg(params, 'filter') ?? '');
    const limit = Number(arg(params, 'limit') ?? 10);
    return hits.slice(0, limit).flatMap((h, i) => (h.doc.values.get(fieldIri ?? '') ?? [undefined]).map(v => ({ entity: uri(h.doc.id), rank: int(i + 1), ...(v !== undefined ? { value: lit(String(v)) } : {}) })));
  }

  constructText(query: string, params?: Parameters, signal?: AbortSignal): Promise<ParsedQuads> { return this.#base.constructText(query, params, signal); }
  updateText(query: string, params?: Parameters, signal?: AbortSignal): Promise<void> { return this.#base.updateText(query, params, signal); }
}

/** The index ids a jena-text configuration declares (text:indexId). */
export function indexIds(config: Quad[]): string[] {
  return [...new Set(config.filter(q => q.predicate.value === 'http://jena.apache.org/text#indexId').map(q => q.object.value))];
}


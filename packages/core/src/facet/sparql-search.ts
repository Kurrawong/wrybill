import { SparqlError, type Runner } from '../sparql/client.ts';
import { table, type Parameters, type TableArgument, type Term } from '../sparql/params.ts';
import type { QueryName } from '../sparql/queries.ts';
import type { ParsedQuads } from '../n3.ts';
import type { Binding, Quad, Row } from '../term.ts';
import { indexFromLucConfig, type TextIndexConfig } from './config.ts';

/**
 * Jena-Lucene search answered by SPARQL. A runner that takes the calls the Jena-Lucene search
 * page makes (luc:config, luc:query, luc:facet and luc:match, through the wrybill-lucene-*
 * queries) and answers each with fixed SPARQL that a deployment writes for its data (see
 * demo/birds/search/queries.mjs), run on another runner, such as a store in the page. Every other
 * call goes to that runner.
 *
 * The search's filter, a CQL2-JSON tree, becomes the queries' parameters: each field the
 * deployment maps names the VALUES variable its values go in, or a pair of variables for a range.
 * Values of one variable are OR'd and variables are AND'd, which is the shape of a search form's
 * filter: an `or` across fields that map to different variables is refused. An `and` of clauses
 * that all set one variable, such as a drill-down path in a hierarchy, keeps its last value.
 *
 * The page's other calls: luc:stats, cursor paging, luc:facet's count mode and the coverage
 * queries are refused, so the page uses its fallbacks; typeahead suggestions are empty.
 */

/** A field's parameter: a variable for its values, a pair for a range, or a variable for typed text. */
export type SearchParam = string | { min: string; max: string; datatype?: string } | { text: string };

/** The SPARQL search of one index. */
export interface SparqlSearchIndex {
  /** The parameter each filterable field sets, by field IRI. */
  params: Record<string, SearchParam>;
  /**
   * Queries by role: `hits` (?entity ?type, with LIMIT 0001 and OFFSET 0002), `count` (?n),
   * optional `matches` (?entity ?field ?value for VALUES ?entity and ?text), `facets`
   * (?field ?value ?count, for the fields in VALUES ?field) and `sort:<field IRI>:asc|desc`
   * (as hits).
   */
  queries: Record<string, string>;
  /**
   * The variable that takes the fields the search box searches, when luc:query's field spec names
   * them (a JSON array of field IRIs). Without it, or with the spec "default", the queries search
   * their own default fields.
   */
  searchIn?: string;
  /** The variable that takes the search text as a regular expression, as `textPattern` writes it. */
  pattern?: string;
  /**
   * The variable that takes a part of the text that every match of the pattern holds, in lower
   * case (`patternPart`). A query can test it with CONTAINS before REGEX: Oxigraph compiles a
   * pattern that is a variable again for each value it tests, which costs tens of times more.
   */
  part?: string;
}

/** The longest run of letters and digits in the text, in lower case: every match of `textPattern` holds it. */
export function patternPart(text: string): string {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).reduce((a, w) => (w.length > a.length ? w : a), '');
}

/**
 * The search box's text as a regular expression, for a query to test with REGEX(…, "i"). Each word
 * matches a whole word; `*` stands for any run of letters or digits, so `kn*` matches words that
 * start with "kn", `*ed` words that end with "ed" and `*red*` any word with "red" in it; `?` stands
 * for one. Several words match as a phrase: in order, with only spaces or punctuation between them.
 * Every other character matches itself.
 */
export function textPattern(text: string): string {
  const words = text.trim().split(/\s+/).filter(w => w.replace(/[*?]/g, ''));
  return words.map(w => {
    const body = w.replace(/^\*+|\*+$/g, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '\\w*').replace(/\?/g, '\\w');
    return `${w.startsWith('*') ? '\\w*' : '\\b'}${body}${w.endsWith('*') ? '\\w*' : '\\b'}`;
  }).join('\\W+');
}

/** The SPARQL search of each index, by index id. */
export type SparqlSearch = Record<string, SparqlSearchIndex>;

/** One query the SPARQL search ran: the index, the query's role and its arguments. */
export interface SparqlSearchRun {
  index: string;
  role: string;
  params: Parameters;
}

/**
 * The name a SPARQL search query is stored under in a query library: `search-<index>-<role>`,
 * with the field IRI in a role shortened to its local name and `:` written as `-`, such as
 * `search-birds-facet-region` or `search-birds-sort-mass-desc`.
 */
export function searchQueryName(index: string, role: string): string {
  const m = /^(facet|sort):(.*?)(?::(asc|desc))?$/.exec(role);
  const local = (iri: string) => /[^#/]*$/.exec(iri)![0];
  return `search-${index}-${m ? [m[1], local(m[2]), ...(m[3] ? [m[3]] : [])].join('-') : role}`;
}

const lit = (value: string): Binding => ({ type: 'literal', value });
const int = (n: number): Binding => ({ type: 'literal', value: String(n), datatype: 'http://www.w3.org/2001/XMLSchema#integer' });
const uri = (value: string): Binding => ({ type: 'uri', value });

function arg(params: Parameters | undefined, name: string): string | undefined {
  for (const t of params?.tables ?? []) if (t.vars.includes(name)) return t.rows[0]?.[name]?.value;
  return undefined;
}

const term = (v: unknown, datatype?: string): Term =>
  typeof v === 'string' && /^\w[\w+.-]*:\/\//.test(v) ? { type: 'uri', value: v } : { type: 'literal', value: String(v), ...(datatype ? { datatype } : {}) };

type Clause = { op?: string; args?: unknown[] };
const fieldOf = (c: Clause) => (c.args?.[0] as { property?: string } | undefined)?.property;

/** The parameters a CQL2-JSON filter sets, by variable. */
export function filterParams(ix: SparqlSearchIndex, filter: string): TableArgument[] {
  const values = new Map<string, Term[]>();
  const ranges = new Map<string, { min: string; max: string; lo?: Term; hi?: Term }>();
  const add = (v: string, t: Term) => { const vs = values.get(v) ?? []; if (!vs.some(x => x.value === t.value)) vs.push(t); values.set(v, vs); };
  const param = (field: string | undefined) => {
    const p = field ? ix.params[field] : undefined;
    if (!p) throw new SparqlError(`The SPARQL search has no parameter for ${field ?? 'this filter'}`);
    return p;
  };
  const varsOf = (c: Clause): string[] => {
    if (c.op === 'and' || c.op === 'or') return [...new Set((c.args as Clause[]).flatMap(varsOf))];
    const p = param(fieldOf(c));
    return [typeof p === 'string' ? p : 'text' in p ? p.text : p.min];
  };
  const leaf = (c: Clause) => {
    const p = param(fieldOf(c));
    const a = c.args ?? [];
    if (typeof p === 'string') {
      if (c.op === 'in') for (const v of a[1] as unknown[]) add(p, term(v));
      else if (c.op === '=') add(p, term(a[1]));
      else throw new SparqlError(`The SPARQL search cannot apply ${c.op} to ${fieldOf(c)}`);
      return;
    }
    if ('text' in p) { add(p.text, { type: 'literal', value: String(a[1]) }); return; }
    const r = ranges.get(p.min) ?? { min: p.min, max: p.max };
    const t = (v: unknown) => term(v, p.datatype);
    if (c.op === 'between') { r.lo = t(a[1]); r.hi = t(a[2]); }
    else if (c.op === '>=' || c.op === '>') r.lo = t(a[1]);
    else if (c.op === '<=' || c.op === '<') r.hi = t(a[1]);
    else throw new SparqlError(`The SPARQL search cannot apply ${c.op} to ${fieldOf(c)}`);
    ranges.set(p.min, r);
  };
  const walk = (c: Clause) => {
    if (!c?.op) return;
    if (c.op === 'and') {
      const parts = c.args as Clause[];
      // A drill-down path: clauses on the levels of one hierarchy, which share a variable. Its
      // last clause is the most specific value, and implies the others.
      if (parts.length > 1 && parts.every(x => x.op === '=' || x.op === 'in') && varsOf(c).length === 1) walk(parts.at(-1)!);
      else parts.forEach(walk);
      return;
    }
    if (c.op === 'or') {
      if (varsOf(c).length > 1) throw new SparqlError('The SPARQL search cannot OR filters on different fields');
      (c.args as Clause[]).forEach(walk);
      return;
    }
    if (c.op === 'not') throw new SparqlError('The SPARQL search cannot apply not');
    leaf(c);
  };
  if (filter) walk(JSON.parse(filter) as Clause);
  const out: TableArgument[] = [...values].map(([v, ts]) => ({ vars: [v], rows: ts.map(t => ({ [v]: t })) }));
  for (const r of ranges.values()) out.push({ vars: [r.min, r.max], rows: [{ ...(r.lo ? { [r.min]: r.lo } : {}), ...(r.hi ? { [r.max]: r.hi } : {}) }] });
  return out;
}

export class SparqlLucene implements Runner {
  #base: Runner;
  #config: ParsedQuads;
  #search: SparqlSearch;
  #indexes = new Map<string, TextIndexConfig | undefined>();
  #names = new Map<SparqlSearchIndex, string>();
  #onRun?: (run: SparqlSearchRun) => void;

  /**
   * `config`: the fields of every index, as luc:config would return them; its paths are not read.
   * `onRun` hears of each query the search runs, before it runs.
   */
  constructor(base: Runner, config: ParsedQuads, search: SparqlSearch, onRun?: (run: SparqlSearchRun) => void) {
    this.#base = base;
    this.#config = config;
    this.#search = search;
    this.#onRun = onRun;
    for (const [name, ix] of Object.entries(search)) this.#names.set(ix, name);
  }

  /** Runs the index's query for `role`. */
  #run(ix: SparqlSearchIndex, role: string, params: Parameters, signal?: AbortSignal): Promise<Row[]> {
    this.#onRun?.({ index: this.#names.get(ix)!, role, params });
    return this.#base.selectText(this.#query(ix, role), params, signal);
  }

  #of(index: string | undefined): SparqlSearchIndex {
    const ix = index ? this.#search[index] : undefined;
    if (!ix) throw new SparqlError(`No SPARQL search for index ${index}`);
    return ix;
  }

  #fields(index: string): TextIndexConfig | undefined {
    if (!this.#indexes.has(index)) this.#indexes.set(index, indexFromLucConfig(this.#config, index));
    return this.#indexes.get(index);
  }

  #query(ix: SparqlSearchIndex, role: string): string {
    const q = ix.queries[role];
    if (!q) throw new SparqlError(`The SPARQL search has no ${role} query`);
    return q;
  }

  /** The filter's parameters, with the search text as ?text, and as a pattern where the index takes one, when there is any. */
  #params(ix: SparqlSearchIndex, params: Parameters | undefined): TableArgument[] {
    const typed = arg(params, 'text') ?? '';
    const text = typed.replace(/[+\-!(){}[\]^"~*?:\\/]/g, ' ').replace(/\s+/g, ' ').trim();
    const pattern = ix.pattern && text ? textPattern(typed.replace(/[+!(){}[\]^"~:\\/]/g, ' ')) : '';
    const spec = arg(params, 'fields') ?? 'default';
    const fields = ix.searchIn && text && spec.startsWith('[') ? (JSON.parse(spec) as string[]) : [];
    return [
      ...filterParams(ix, arg(params, 'filter') ?? ''),
      ...(text ? [table('text', [text], 'literal')] : []),
      ...(pattern ? [table(ix.pattern!, [pattern], 'literal')] : []),
      ...(pattern && ix.part ? [table(ix.part, [patternPart(typed)], 'literal')] : []),
      ...(fields.length ? [table(ix.searchIn!, fields)] : []),
    ];
  }

  async #count(ix: SparqlSearchIndex, tables: TableArgument[], signal?: AbortSignal): Promise<number> {
    const rows = await this.#run(ix, 'count', { tables }, signal);
    return Number(rows[0]?.n?.value ?? 0);
  }

  async #page(ix: SparqlSearchIndex, params: Parameters | undefined, limit: number, offset: number, signal?: AbortSignal) {
    const tables = this.#params(ix, params);
    const sort = arg(params, 'sort');
    const s = sort ? (JSON.parse(sort) as { field: string; order?: string }) : undefined;
    const role = s && ix.queries[`sort:${s.field}:${s.order === 'desc' ? 'desc' : 'asc'}`] ? `sort:${s.field}:${s.order === 'desc' ? 'desc' : 'asc'}` : 'hits';
    const [rows, total] = await Promise.all([
      this.#run(ix, role, { tables, limits: { 1: limit }, offsets: { 2: offset } }, signal),
      this.#count(ix, tables, signal),
    ]);
    // Entities in the order the query gave them, each with its types.
    const order: string[] = [];
    const types = new Map<string, string[]>();
    for (const r of rows) {
      const e = r.entity?.value;
      if (!e) continue;
      if (!types.has(e)) { order.push(e); types.set(e, []); }
      if (r.type?.type === 'uri') types.get(e)!.push(r.type.value);
    }
    return { order, types, total, tables };
  }

  async #hits(params: Parameters | undefined, matches: boolean, signal?: AbortSignal): Promise<Row[]> {
    const ix = this.#of(arg(params, 'index'));
    const limit = Number(arg(params, 'limit') ?? 10), offset = Number(arg(params, 'offset') ?? 0);
    const { order, types, total } = await this.#page(ix, params, limit, offset, signal);
    const text = arg(params, 'text')?.trim();
    const found = new Map<string, Row[]>();
    if (matches && text && ix.queries.matches && order.length) {
      const rows = await this.#run(ix, 'matches', { tables: [table('entity', order), ...this.#params(ix, params).filter(t => ['text', ix.searchIn, ix.pattern, ix.part].some(v => v && t.vars.includes(v)))] }, signal);
      for (const r of rows) if (r.entity) found.set(r.entity.value, [...(found.get(r.entity.value) ?? []), { matchField: r.field!, matchValue: r.value! }]);
    }
    return order.flatMap((e, i) => {
      const base = { entity: uri(e), score: lit('1'), totalHits: int(total), rank: int(offset + i + 1) };
      const ms = found.get(e) ?? [{}];
      return (types.get(e)!.length ? types.get(e)! : [undefined]).flatMap(t => ms.map(m => ({ ...base, ...(t ? { type: uri(t) } : {}), ...m })));
    });
  }

  /** The value counts of `fields` under the filter's tables, from one run of the facets query, by field. */
  async #counts(ix: SparqlSearchIndex, fields: string[], tables: TableArgument[], signal?: AbortSignal): Promise<Map<string, Row[]>> {
    const out = new Map<string, Row[]>(fields.map(f => [f, []]));
    if (!fields.length || !ix.queries.facets) return out;
    for (const r of await this.#run(ix, 'facets', { tables: [...tables, table('field', fields)] }, signal)) {
      if (r.field) out.get(r.field.value)?.push(r);
    }
    return out;
  }

  async #facets(params: Parameters | undefined, signal?: AbortSignal): Promise<Row[]> {
    const index = arg(params, 'index')!;
    const ix = this.#of(index);
    const fields = this.#fields(index);
    const filter = arg(params, 'filter') ?? '';
    const requests = JSON.parse(arg(params, 'facets') ?? '[]') as (string | { field: string; ranges: (number | string | null)[] })[];
    const max = Number(arg(params, 'maxValues') ?? 0);
    const tables = this.#params(ix, params);
    // A hierarchy's dimension is counted at the level below those the filter's `=` clauses drill down to.
    const levelOf = (dimension: string) => {
      const tree = fields?.hierarchies.find(h => h.dimension === dimension);
      if (!tree) return dimension;
      const drilled = (lvl: string) => filter.includes(`{"op":"=","args":[{"property":${JSON.stringify(lvl)}}`);
      let depth = 0;
      while (depth < tree.levels.length - 1 && drilled(tree.levels[depth])) depth++;
      return tree.levels[depth];
    };
    const counted = requests.map(req => (typeof req === 'string' ? levelOf(req) : req.field));
    const counts = await this.#counts(ix, [...new Set(counted)], tables, signal);
    const out: Row[] = [];
    requests.forEach((req, k) => {
      const rows = counts.get(counted[k]) ?? [];
      if (typeof req !== 'string') {
        for (let i = 0; i + 1 < req.ranges.length; i++) {
          const lo = req.ranges[i], hi = req.ranges[i + 1];
          const n = rows.filter(r => { const v = Number(r.value?.value); return (lo === null || v >= Number(lo)) && (hi === null || v < Number(hi)); }).reduce((a, r) => a + Number(r.count?.value ?? 0), 0);
          out.push({ field: lit(req.field), ...(lo !== null ? { low: lit(String(lo)) } : {}), ...(hi !== null ? { high: lit(String(hi)) } : {}), count: int(n) });
        }
        return;
      }
      for (const r of max ? rows.slice(0, max) : rows) if (r.value) out.push({ field: lit(req), value: lit(r.value.value), count: r.count ?? int(0) });
    });
    return out;
  }

  async select(name: QueryName, params?: Parameters, signal?: AbortSignal): Promise<Row[]> {
    switch (name) {
      case 'wrybill-lucene-hits': return this.#hits(params, false, signal);
      case 'wrybill-lucene-hits-matches': return this.#hits(params, true, signal);
      case 'wrybill-lucene-facets': return this.#facets(params, signal);
      case 'wrybill-lucene-entities': {
        const ix = this.#of(arg(params, 'index'));
        const { order, total } = await this.#page(ix, params, Number(arg(params, 'limit') ?? 10), 0, signal);
        return order.map(e => ({ value: uri(e), totalHits: int(total) }));
      }
      case 'wrybill-lucene-hits-after':
      case 'wrybill-lucene-hits-matches-after':
      case 'wrybill-lucene-facets-mode':
      case 'wrybill-lucene-coverage':
      case 'wrybill-lucene-coverage-nodes':
      case 'wrybill-lucene-coverage-next':
        throw new SparqlError(`${name} is not answered by the SPARQL search`);
    }
    return this.#base.select(name, params, signal);
  }

  async construct(name: QueryName, params?: Parameters, signal?: AbortSignal): Promise<ParsedQuads> {
    if (name === 'wrybill-lucene-config') {
      if (!this.#fields(arg(params, 'selector') ?? '')) return Object.assign([] as Quad[], { prefixes: this.#config.prefixes });
      return this.#config;
    }
    if (name === 'wrybill-lucene-stats') throw new SparqlError('luc:stats is not answered by the SPARQL search');
    return this.#base.construct(name, params, signal);
  }

  /** Text that calls luc:query: a sortable field's bounds come from its facet query; typeahead suggestions are empty. */
  async selectText(query: string, params?: Parameters, signal?: AbortSignal): Promise<Row[]> {
    if (!/luc:query/.test(query)) return this.#base.selectText(query, params, signal);
    if (!/\?end/.test(query)) return [];
    const ix = this.#of(arg(params, 'index'));
    const sort = arg(params, 'sort');
    const field = sort ? (JSON.parse(sort) as { field: string }).field : '';
    if (!field) return [];
    const vs = ((await this.#counts(ix, [field], this.#params(ix, params), signal)).get(field) ?? []).map(r => r.value?.value).filter((v): v is string => v !== undefined);
    const num = vs.every(v => !Number.isNaN(Number(v)));
    vs.sort((a, b) => (num ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0));
    return vs.length ? [{ end: lit('min'), value: lit(vs[0]) }, { end: lit('max'), value: lit(vs[vs.length - 1]) }] : [];
  }

  constructText(query: string, params?: Parameters, signal?: AbortSignal): Promise<ParsedQuads> { return this.#base.constructText(query, params, signal); }
  updateText(query: string, params?: Parameters, signal?: AbortSignal): Promise<void> { return this.#base.updateText(query, params, signal); }
}

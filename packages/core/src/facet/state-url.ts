/**
 * A Lucene search form's state in a URL's query string, so a filtered search can be reloaded
 * or shared. Fields are written by their index field name (idx:fieldName), which is shorter
 * than the field IRI and stable for one index; a name the index does not have is skipped when
 * read back.
 *
 * - `f=<field>=<value>`, once per ticked value of a term list
 * - `p=<field>=<parent> <child>`, once per ticked child of a nested list
 * - `l=<field>=<level> <value>`, once per value ticked at a deeper level of a nested list's
 *   hierarchy, `level` being that level's field name
 * - `r=<field>=<from>..<to>`, a range; either end may be empty
 * - `t=<field>=<text>`, text typed into a field's box
 * - `sort=<field>`, `order=desc`, `in=<field>` (the field the main box searches), `page=<n>`
 *
 * The main box's text stays in `q`, which the Search page writes.
 */

export interface SearchUrlState {
  ticked: Map<string, Set<string>>;
  /** Ticked children of nested lists, per field IRI, as `parent` + `sep` + `child`. */
  pairs: Map<string, Set<string>>;
  /** Values ticked at deeper levels of nested lists, per list field IRI, as level field IRI + `sep` + value. */
  levels: Map<string, Set<string>>;
  ranges: Map<string, { from: string; to: string }>;
  typed: Map<string, string>;
  sort: string;
  order: 'asc' | 'desc';
  searchIn: string;
  /** The page shown, from 0. */
  page: number;
}

/** The parameters this module owns, which `writeSearchParams` replaces. */
export const SEARCH_PARAMS = ['f', 'p', 'l', 'r', 't', 'sort', 'order', 'in', 'page'] as const;

type Names = { iri: string; name: string }[];

/** Writes `s` into `params`, replacing what an earlier state wrote and keeping other parameters. */
export function writeSearchParams(params: URLSearchParams, s: SearchUrlState, fields: Names, sep: string): URLSearchParams {
  const name = new Map(fields.map(f => [f.iri, f.name]));
  for (const k of SEARCH_PARAMS) params.delete(k);
  const each = <T>(m: Map<string, T>, fn: (n: string, v: T) => void) => { for (const [iri, v] of m) { const n = name.get(iri); if (n) fn(n, v); } };
  each(s.ticked, (n, vs) => { for (const v of vs) params.append('f', `${n}=${v}`); });
  each(s.pairs, (n, vs) => { for (const v of vs) params.append('p', `${n}=${v.split(sep).join(' ')}`); });
  each(s.levels, (n, vs) => { for (const v of vs) { const i = v.indexOf(sep); const l = name.get(v.slice(0, i)); if (l) params.append('l', `${n}=${l} ${v.slice(i + 1)}`); } });
  each(s.ranges, (n, r) => { if (r.from || r.to) params.append('r', `${n}=${r.from}..${r.to}`); });
  each(s.typed, (n, v) => { if (v) params.append('t', `${n}=${v}`); });
  if (s.sort && name.has(s.sort)) {
    params.set('sort', name.get(s.sort)!);
    if (s.order === 'desc') params.set('order', 'desc');
  }
  if (s.searchIn && name.has(s.searchIn)) params.set('in', name.get(s.searchIn)!);
  if (s.page > 0) params.set('page', String(s.page + 1));
  return params;
}

/** Reads a state from `params`, skipping what names no field of `fields`. */
export function readSearchParams(params: URLSearchParams, fields: Names, sep: string): SearchUrlState {
  const iri = new Map(fields.map(f => [f.name, f.iri]));
  const s: SearchUrlState = { ticked: new Map(), pairs: new Map(), levels: new Map(), ranges: new Map(), typed: new Map(), sort: '', order: 'asc', searchIn: '', page: 0 };
  const split = (raw: string): [string, string] | undefined => {
    const i = raw.indexOf('=');
    const f = i > 0 ? iri.get(raw.slice(0, i)) : undefined;
    return f ? [f, raw.slice(i + 1)] : undefined;
  };
  const add = (m: Map<string, Set<string>>, f: string, v: string) => (m.get(f) ?? m.set(f, new Set()).get(f)!).add(v);
  for (const raw of params.getAll('f')) { const x = split(raw); if (x && x[1]) add(s.ticked, x[0], x[1]); }
  for (const raw of params.getAll('p')) {
    const x = split(raw);
    const parts = x?.[1].split(' ');
    if (x && parts?.length === 2 && parts[0] && parts[1]) add(s.pairs, x[0], parts.join(sep));
  }
  for (const raw of params.getAll('l')) {
    const x = split(raw);
    const i = x ? x[1].indexOf(' ') : -1;
    const level = x && i > 0 ? iri.get(x[1].slice(0, i)) : undefined;
    if (x && level && x[1].slice(i + 1)) add(s.levels, x[0], level + sep + x[1].slice(i + 1));
  }
  for (const raw of params.getAll('r')) {
    const x = split(raw);
    const i = x ? x[1].indexOf('..') : -1;
    if (x && i >= 0) s.ranges.set(x[0], { from: x[1].slice(0, i), to: x[1].slice(i + 2) });
  }
  for (const raw of params.getAll('t')) { const x = split(raw); if (x && x[1]) s.typed.set(x[0], x[1]); }
  s.sort = iri.get(params.get('sort') ?? '') ?? '';
  if (s.sort && params.get('order') === 'desc') s.order = 'desc';
  s.searchIn = iri.get(params.get('in') ?? '') ?? '';
  const page = Number(params.get('page'));
  if (Number.isInteger(page) && page > 1) s.page = page - 1;
  return s;
}

import MiniSearch from 'minisearch';
import { literals, table } from '../sparql/params.ts';
import type { QueryCall } from '../sparql/client.ts';
import { WB } from '../view.ts';
import { IDX as IDX_NS, type FacetHierarchy, type IndexField, type TextIndexConfig } from './config.ts';

/**
 * A search form over jena-facet indexes: which fields it offers, in what order, with which
 * control, and where a term list gets its values. It is written as JSON-LD describing a SHACL
 * node shape, one sh:property per form item, ordered by sh:order (see `formToJsonLd`).
 *
 * A form has two roles. The instance index holds the data searched: free text, prefix fields,
 * ranges and value counts run against it. The reference index holds controlled terms (concepts,
 * ontology terms): term lists read their values from it and lookups resolve typed text in it.
 * With one index, it plays both roles.
 */

/** Where the values of a term list come from. */
export type ValueSource =
  /** Every value the field holds in the searched index, from luc:facet. Needs idx:facetable. */
  | { kind: 'distinct' }
  /** The concepts of these concept schemes, read with SPARQL. */
  | { kind: 'schemes'; schemes: string[] }
  /** A SELECT query returning ?value and optionally ?label. */
  | { kind: 'query'; query: string }
  /**
   * Entities of the reference index whose `field` holds one of `values` (such as the concepts
   * whose scheme field is a given scheme). `prefixField`, an edge-n-gram field of that index,
   * lets the list be searched by typing instead of listed in full. For a lookup, `field` and
   * `values` limit which entities typed text can resolve to; an empty `field` allows any.
   */
  | { kind: 'ref'; field: string; values: string[]; prefixField?: string };

export type Control =
  /** Free text: text_query on a TEXT field, = on a KEYWORD field. */
  | 'text'
  /** A list of values to tick: `in` on the field. */
  | 'terms'
  /** From and to: `between`, or >= or <= when one side is empty. */
  | 'range'
  /**
   * Text matched against the reference index's default-search fields; the field is then
   * filtered with `in` to the entities found, such as the concepts whose labels match.
   */
  | 'lookup';

/** How a range shows its histogram: bars, a smoothed area, steps, or no histogram. */
export type RangeDisplay = 'bars' | 'area' | 'steps' | 'none';

export interface FormItem {
  field: string;
  name?: string;
  hidden?: boolean;
  control: Control;
  source?: ValueSource;
  /** For a range: how its histogram is drawn. Absent: bars. */
  display?: RangeDisplay;
  /** For a term list with counts: also list values whose count is 0. Ticked values are always listed. */
  showZero?: boolean;
  /** Starts closed on the search page, showing only its heading. */
  collapsed?: boolean;
  /**
   * For a term list: the field listed under each value, the next level of a facet hierarchy
   * whose levels include `field` followed by it. Counted with that hierarchy's dimension.
   */
  child?: string;
}

/** The facet hierarchy that has `field` followed directly by `child`, if the index declares one. */
export function hierarchyFor(index: TextIndexConfig, field: string, child: string): FacetHierarchy | undefined {
  return index.hierarchies.find(h => h.levels.some((l, i) => l === field && h.levels[i + 1] === child));
}

/** Fields a term list on `field` can nest: the next level of each hierarchy it is a level of. */
export function childOptions(index: TextIndexConfig, field: string): string[] {
  return [...new Set(index.hierarchies.flatMap(h => { const i = h.levels.indexOf(field); return i >= 0 && h.levels[i + 1] ? [h.levels[i + 1]] : []; }))];
}

export interface SearchForm {
  /** Selector of the instance index, which is searched. */
  index: string;
  /** Selector of the reference index, which `ref` sources and lookups read. Without one, the instance index. */
  refIndex?: string;
  items: FormItem[];
  card?: CardSettings;
  /**
   * TEXT fields the main search box searches. Absent or empty: the index's default-search fields
   * (idx:defaultSearch), as luc:query's field spec "default". An empty list is not saved.
   */
  searchFields?: string[];
  /**
   * TEXT fields offered beside the main search box as alternatives, each searched on its own.
   * Absent: every TEXT field that is not a default-search field. Empty: none.
   */
  searchAlternatives?: string[];
}

/** The fields offered as alternatives to the main search box (see SearchForm.searchAlternatives). */
export function searchAlternatives(form: SearchForm, index: TextIndexConfig): IndexField[] {
  const text = index.fields.filter(f => f.type === 'TEXT');
  if (form.searchAlternatives) return form.searchAlternatives.flatMap(iri => text.filter(f => f.iri === iri));
  return text.filter(f => !f.defaultSearch);
}

/** luc:query's field spec for a form's main search box. */
export const fieldSpec = (form?: Pick<SearchForm, 'searchFields'>): string =>
  form?.searchFields?.length ? JSON.stringify(form.searchFields) : 'default';

/**
 * What a result card shows. Properties are read for the hits on a page in a separate query, so
 * a card shows each one only where the entity has a value and never narrows the results.
 */
export interface CardSettings {
  /** Predicates shown on each card, in order; a two-step path is its two IRIs separated by a space. */
  properties: string[];
  /** Show which fields matched the search text, from luc:match. */
  matches: boolean;
}

/** A control the field type supports, best first. Spatial fields get none. */
export function controlsFor(f: IndexField): Control[] {
  if (f.type === 'LATLON') return [];
  if (f.type === 'TEXT') return ['text'];
  if (f.type === 'KEYWORD') return f.facetable ? ['terms', 'lookup', 'text'] : ['text', 'lookup', 'terms'];
  return ['range'];
}

/** More candidate items than this, and a new form shows only its prefix fields. */
export const SHOWN_LIMIT = 12;

/**
 * The form a new index starts with: prefix fields first, then term lists, then ranges, then
 * other text fields, which start hidden. Default-search fields are covered by the main search
 * box and are not items. Non-facetable KEYWORD fields default to a text box.
 *
 * An index with more than SHOWN_LIMIT candidate items (one covering many classes, say) starts
 * with only its prefix fields shown, since every shown term list costs a luc:facet query.
 */
export function defaultForm(index: TextIndexConfig, refIndex?: string): SearchForm {
  const rank = (f: IndexField) => (f.prefix ? 0 : f.type === 'KEYWORD' && f.facetable ? 1 : f.type === 'KEYWORD' ? 2 : f.type === 'TEXT' ? 4 : 3);
  const fields = index.fields
    .filter(f => controlsFor(f).length && !(f.defaultSearch && f.type === 'TEXT' && !f.prefix))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const many = fields.filter(f => !(f.type === 'TEXT' && !f.prefix)).length > SHOWN_LIMIT;
  // The exact twin of a prefix field over the same paths adds a second box for the same values.
  const samePaths = (a: IndexField, b: IndexField) => a.paths.length > 0 && a.paths.join('|') === b.paths.join('|');
  const twin = (f: IndexField) => f.type === 'KEYWORD' && !f.facetable && fields.some(g => g.prefix && samePaths(f, g));
  const make = (f: IndexField): FormItem => {
    const control = controlsFor(f)[0];
    const hidden = many ? !f.prefix : (f.type === 'TEXT' && !f.prefix) || twin(f);
    return { field: f.iri, control, hidden: hidden || undefined, source: control === 'terms' && f.facetable ? { kind: 'distinct' } : undefined };
  };
  // A nested block's fields stay together, where its first field falls.
  const items: FormItem[] = [];
  const placed = new Set<string>();
  for (const f of fields) {
    if (placed.has(f.iri)) continue;
    const group = f.nestedIn ? fields.filter(g => g.nestedIn === f.nestedIn) : [f];
    for (const g of group) { placed.add(g.iri); items.push(make(g)); }
  }
  // A list whose field has a hierarchy below it nests its next level, when that level would be hidden anyway.
  for (const it of items) {
    if (it.control !== 'terms') continue;
    const child = childOptions(index, it.field).find(c => items.find(x => x.field === c)?.hidden);
    if (child) it.child = child;
  }
  return { index: index.id, refIndex, items };
}

/** Keeps a saved form in step with the index: drops items whose field is gone, appends new fields hidden. */
const SKOS_IN_SCHEME = 'http://www.w3.org/2004/02/skos/core#inScheme';

/** The reference index's KEYWORD field fed by skos:inScheme, which holds each term's scheme. */
export function schemeField(ref: TextIndexConfig | undefined): string | undefined {
  return ref?.fields.find(f => f.type === 'KEYWORD' && f.predicates.includes(SKOS_IN_SCHEME))?.iri;
}

/**
 * Moves each list whose values come from concept schemes (read with SPARQL, `schemes`) to the
 * reference index (`ref`), on its skos:inScheme field with the same schemes: a scheme is
 * reference data. A list stays as it was when the reference index has no such field, and its
 * item's field is returned in `unmoved`. The two can differ where the reference index does not
 * index every concept of a scheme: `ref` lists only what it indexes.
 */
export function migrateSchemeSources(form: SearchForm, ref: TextIndexConfig | undefined): { form: SearchForm; moved: string[]; unmoved: string[] } {
  const field = schemeField(ref);
  const moved: string[] = [], unmoved: string[] = [];
  const items = form.items.map(it => {
    if (it.source?.kind !== 'schemes') return it;
    if (!field) { unmoved.push(it.field); return it; }
    moved.push(it.field);
    return { ...it, source: { kind: 'ref' as const, field, values: [...it.source.schemes] } };
  });
  return { form: moved.length ? { ...form, items } : form, moved, unmoved };
}

export function reconcileForm(form: SearchForm, index: TextIndexConfig): SearchForm {
  const known = new Set(index.fields.map(f => f.iri));
  const items = form.items.filter(i => known.has(i.field));
  const fresh = defaultForm(index).items.filter(d => !items.some(i => i.field === d.field)).map(d => ({ ...d, hidden: true }));
  return { ...form, items: [...items, ...fresh] };
}

// ---------- JSON-LD ----------

const SH = 'http://www.w3.org/ns/shacl#';

export const FORM_CONTEXT = {
  sh: SH,
  wb: WB,
  property: { '@id': 'sh:property', '@container': '@set' },
  order: 'sh:order',
  name: 'sh:name',
  field: { '@id': 'wb:field', '@type': '@id' },
  hidden: 'wb:hidden',
  control: 'wb:control',
  source: 'wb:source',
  index: 'wb:index',
  refIndex: 'wb:refIndex',
  scheme: { '@id': 'wb:scheme', '@type': '@id', '@container': '@set' },
  query: 'wb:query',
  refField: { '@id': 'wb:refField', '@type': '@id' },
  refValue: { '@id': 'wb:refValue', '@container': '@set' },
  prefixField: { '@id': 'wb:prefixField', '@type': '@id' },
  card: 'wb:card',
  cardProperty: { '@id': 'wb:cardProperty', '@type': '@id', '@container': '@list' },
  showMatches: 'wb:showMatches',
  searchField: { '@id': 'wb:searchField', '@type': '@id', '@container': '@set' },
  display: 'wb:display',
  showZero: 'wb:showZero',
  collapsed: 'wb:collapsed',
  child: { '@id': 'wb:child', '@type': '@id' },
  searchAlternative: { '@id': 'wb:searchAlternative', '@type': '@id', '@container': '@list' },
} as const;

const SOURCE_TYPES = { distinct: 'wb:DistinctValues', schemes: 'wb:SchemeConcepts', query: 'wb:QueryValues', ref: 'wb:ReferenceIndex' } as const;

/**
 * The form as JSON-LD. Order is carried by sh:order on each item rather than by the array,
 * because a JSON-LD array without @list is an unordered set once read as RDF.
 */
export function formToJsonLd(form: SearchForm): object {
  return {
    '@context': FORM_CONTEXT,
    '@type': 'sh:NodeShape',
    index: form.index,
    ...(form.refIndex ? { refIndex: form.refIndex } : {}),
    property: form.items.map((it, i) => ({
      order: i + 1,
      field: it.field,
      ...(it.name ? { name: it.name } : {}),
      control: it.control,
      ...(it.hidden ? { hidden: true } : {}),
      ...(it.source ? { source: sourceToJson(it.source) } : {}),
      ...(it.display ? { display: it.display } : {}),
      ...(it.showZero ? { showZero: true } : {}),
      ...(it.collapsed ? { collapsed: true } : {}),
      ...(it.child ? { child: it.child } : {}),
    })),
    // An ordered list (@list), unlike the items, which carry sh:order.
    // A card property is a predicate IRI or, for a path, a list of them, as a SHACL sequence path is.
    ...(form.card ? { card: { cardProperty: form.card.properties.map(p => (p.includes(' ') ? p.split(' ') : p)), showMatches: form.card.matches } } : {}),
    ...(form.searchFields?.length ? { searchField: form.searchFields } : {}),
    // Saved even when empty: an empty list means no alternatives, absence means the default set.
    ...(form.searchAlternatives ? { searchAlternative: form.searchAlternatives } : {}),
  };
}

function sourceToJson(s: ValueSource): object {
  const type = SOURCE_TYPES[s.kind];
  if (s.kind === 'schemes') return { '@type': type, scheme: s.schemes };
  if (s.kind === 'query') return { '@type': type, query: s.query };
  if (s.kind === 'ref') return { '@type': type, refField: s.field, refValue: s.values, ...(s.prefixField ? { prefixField: s.prefixField } : {}) };
  return { '@type': type };
}

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/**
 * Reads a form written by `formToJsonLd`. It reads the compact form with this context only;
 * JSON-LD from elsewhere has to be compacted against FORM_CONTEXT first.
 */
export function formFromJsonLd(json: unknown): SearchForm {
  const j = json as Record<string, unknown>;
  if (typeof j?.index !== 'string') throw new Error('Not a search form: no index');
  const props = asArray(j.property as Record<string, unknown>[]);
  const items = [...props]
    .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
    .map((p): FormItem => {
      if (typeof p.field !== 'string') throw new Error('Not a search form: an item has no field');
      const control = p.control === 'terms' || p.control === 'range' || p.control === 'lookup' ? p.control : 'text';
      const src = p.source as Record<string, unknown> | undefined;
      const kind = src && (Object.entries(SOURCE_TYPES).find(([, t]) => t === src['@type'])?.[0] as ValueSource['kind'] | undefined);
      let source: ValueSource | undefined;
      if (kind === 'distinct') source = { kind };
      else if (kind === 'schemes') source = { kind, schemes: asArray(src!.scheme as string[]) };
      else if (kind === 'query') source = { kind, query: String(src!.query ?? '') };
      else if (kind === 'ref') source = { kind, field: String(src!.refField ?? ''), values: asArray(src!.refValue as string[]).map(String), ...(src!.prefixField ? { prefixField: String(src!.prefixField) } : {}) };
      const display = (['bars', 'area', 'steps', 'none'] as const).find(d => d === p.display);
      return { field: p.field, ...(typeof p.name === 'string' ? { name: p.name } : {}), control, ...(p.hidden === true ? { hidden: true } : {}), ...(source ? { source } : {}), ...(display ? { display } : {}), ...(p.showZero === true ? { showZero: true } : {}), ...(p.collapsed === true ? { collapsed: true } : {}), ...(typeof p.child === 'string' ? { child: p.child } : {}) };
    });
  const c = j.card as Record<string, unknown> | undefined;
  const card = c ? { properties: asArray(c.cardProperty as (string | string[])[]).map(p => (Array.isArray(p) ? p.map(String).join(' ') : String(p))), matches: c.showMatches === true } : undefined;
  const searchFields = asArray(j.searchField as string[]).map(String);
  const alternatives = 'searchAlternative' in j ? asArray(j.searchAlternative as string[]).map(String) : undefined;
  return {
    index: j.index, ...(typeof j.refIndex === 'string' ? { refIndex: j.refIndex } : {}), items,
    ...(card ? { card } : {}), ...(searchFields.length ? { searchFields } : {}), ...(alternatives ? { searchAlternatives: alternatives } : {}),
  };
}

// ---------- queries ----------

/** A value picked or typed for one form item. */
export type Criterion =
  | { field: string; control: 'text'; text: string; type: IndexField['type'] }
  | { field: string; control: 'terms'; values: (string | number)[] }
  | { field: string; control: 'range'; from?: string | number; to?: string | number }
  /**
   * A nested list over the levels of a facet hierarchy (`levels`, the list's field first): top
   * values ticked, and ticked paths, each a value at every level from the top down to the one
   * ticked. A path matches with `=` on each of its levels together, so a record matches only
   * where the whole path is indexed.
   */
  | { field: string; control: 'tree'; levels: string[]; values: (string | number)[]; paths: string[][] };

const prop = (field: string) => ({ property: field });

function clause(c: Criterion): object | undefined {
  if (c.control === 'text') {
    if (!c.text.trim()) return undefined;
    return c.type === 'TEXT' ? { op: 'text_query', args: [prop(c.field), c.text.trim()] } : { op: '=', args: [prop(c.field), c.text.trim()] };
  }
  if (c.control === 'terms') return c.values.length ? { op: 'in', args: [prop(c.field), c.values] } : undefined;
  if (c.control === 'tree') {
    const parts: object[] = [
      ...(c.values.length ? [{ op: 'in', args: [prop(c.field), c.values] }] : []),
      ...c.paths.filter(p => p.length).map(p => {
        const eqs = p.map((v, i) => ({ op: '=', args: [prop(c.levels[i]), v] }));
        return eqs.length > 1 ? { op: 'and', args: eqs } : eqs[0];
      }),
    ];
    return parts.length > 1 ? { op: 'or', args: parts } : parts[0];
  }
  const has = (v: unknown) => v !== undefined && v !== '';
  if (has(c.from) && has(c.to)) return { op: 'between', args: [prop(c.field), c.from, c.to] };
  if (has(c.from)) return { op: '>=', args: [prop(c.field), c.from] };
  if (has(c.to)) return { op: '<=', args: [prop(c.field), c.to] };
  return undefined;
}

/**
 * The rows whose label matches typed text: word prefixes, with one typo allowed in words of five
 * letters or more, all words required. Blank text matches every row.
 */
export function labelMatches<T>(rows: T[], label: (row: T) => string, text: string): T[] {
  if (!text.trim()) return rows;
  const ms = new MiniSearch<{ id: number; label: string }>({
    fields: ['label'],
    searchOptions: { prefix: true, fuzzy: t => (t.length >= 5 ? 1 : 0), combineWith: 'AND' },
  });
  ms.addAll(rows.map((r, id) => ({ id, label: label(r) })));
  return ms.search(text).map(h => rows[h.id as number]);
}

/** A node of a tree of values, for `filterTree`. */
export interface LabelledNode { label: string; children: LabelledNode[] }

/**
 * An in-place filter over a tree: the nodes to show, being those whose label matches `text`
 * (see labelMatches), those `keep` names, and the ancestors of both; and the nodes to open, the
 * ancestors of those matched or kept. Blank text shows every node.
 */
export function filterTree<T extends LabelledNode>(roots: T[], text: string, keep: (node: T) => boolean): { shown: Set<T>; open: Set<T> } {
  const parent = new Map<T, T | undefined>();
  const walk = (ns: T[], up?: T) => { for (const n of ns) { parent.set(n, up); walk(n.children as T[], n); } };
  walk(roots);
  const all = [...parent.keys()];
  const blank = !text.trim();
  const hits = [...(blank ? [] : labelMatches(all, n => n.label, text)), ...all.filter(keep)];
  const shown = new Set<T>(blank ? all : []);
  const open = new Set<T>();
  for (const h of hits) {
    shown.add(h);
    for (let up = parent.get(h); up; up = parent.get(up)) { shown.add(up); open.add(up); }
  }
  return { shown, open };
}

/** The CQL2-JSON filter for some criteria, as the string luc:query takes, or "" when none apply. */
export function cqlFilter(criteria: Criterion[]): string {
  const clauses = criteria.map(clause).filter(Boolean);
  if (!clauses.length) return '';
  return JSON.stringify(clauses.length === 1 ? clauses[0] : { op: 'and', args: clauses });
}

/**
 * The words of a Lucene classic query string, lower-cased, for highlighting them in the values
 * luc:match returns: field prefixes (`title:`), operators (AND, OR, NOT, +, -), quotes, groups,
 * boosts and fuzzy or proximity suffixes are dropped, and a wildcard ends the word there, so
 * `gol*` highlights the words that start with "gol". An approximation: the index's analyzer
 * may stem or split words differently, and luc:match gives no offsets to do better.
 */
export function luceneQueryTerms(text: string): string[] {
  const words = text
    .replace(/[\p{L}\p{N}_.-]+:(?!\/\/)/gu, ' ')
    .replace(/[~^][\d.]*/g, ' ')
    .split(/[\s"()[\]{}+!&|]+/u)
    .filter(w => w && !['AND', 'OR', 'NOT', 'TO'].includes(w))
    .map(w => w.replace(/^-+/, '').replace(/[*?].*$/, '').toLowerCase())
    .filter(w => w.length > 1);
  return [...new Set(words)];
}

export interface HitsQuery {
  index: string; fields?: string; text: string; filter: string; sort?: { field: string; order: 'asc' | 'desc' }; limit: number; offset: number; matches?: boolean;
  /** Cursor paging: "*" to start, or a hit's ?cursor to continue after it. Absent: offset paging. */
  after?: string;
}

const sortSpec = (field: string, order: 'asc' | 'desc') => JSON.stringify({ field, order, missing: 'last' });

/**
 * One page of hits from luc:query, with each entity's types. With `matches`, also ?matchField
 * and ?matchValue from luc:match (see wrybill-lucene-hits-matches). With `after`, paged by
 * cursor, and each hit also binds ?cursor (see wrybill-lucene-hits-after).
 */
export function hitsQuery(q: HitsQuery): QueryCall {
  const sort = q.sort ? sortSpec(q.sort.field, q.sort.order) : '';
  const name = q.matches ? 'wrybill-lucene-hits-matches' : 'wrybill-lucene-hits';
  const values = { index: q.index, fields: q.fields ?? 'default', text: q.text, filter: q.filter, sort, limit: q.limit, offset: q.offset };
  return q.after === undefined
    ? { name, params: { tables: literals(values) } }
    : { name: `${name}-after`, params: { tables: literals({ ...values, after: q.after }) } };
}

/**
 * Where a cursor-paged search starts to show page `n` (from 0) of `size` hits, given the cursor
 * of the last hit of each page already shown (`cursors`, by page). It continues after the
 * nearest earlier page whose cursor is known, skipping the pages between with `offset`, and
 * starts from "*" when none is known. The next page, the usual move, needs no offset at all.
 */
export function cursorPlan(cursors: ReadonlyMap<number, string>, n: number, size: number): { after: string; offset: number } {
  let from = -1;
  for (const m of cursors.keys()) if (m < n && m > from) from = m;
  return from < 0 ? { after: '*', offset: n * size } : { after: cursors.get(from)!, offset: (n - from - 1) * size };
}

/**
 * For a sample of the index's entities (the first `sample` of a match-all luc:query), how many
 * have a value for each predicate. ?total is how many entities the index holds.
 */
export function coverageQuery(index: string, sample: number): QueryCall {
  return { name: 'wrybill-lucene-coverage', params: { tables: literals({ index, sample }) } };
}

/** The values of some predicates for some entities. */
export function cardValuesQuery(entities: string[], properties: string[]): QueryCall {
  return { name: 'wrybill-entity-values', params: { tables: [table('entity', entities), table('p', properties)] } };
}

/** The values at the end of two-step paths, each `[p1, p2]`, from some entities. */
export function cardPathValuesQuery(entities: string[], paths: [string, string][]): QueryCall {
  return {
    name: 'wrybill-entity-values2',
    params: { tables: [table('entity', entities), { vars: ['p1', 'p2'], rows: paths.map(([p1, p2]) => ({ p1: { type: 'uri' as const, value: p1 }, p2: { type: 'uri' as const, value: p2 } })) }] },
  };
}

/** The coverage of an index's predicates with the kinds of their values (wrybill-lucene-coverage-nodes). */
export function coverageNodesQuery(index: string, sample: number): QueryCall {
  return { name: 'wrybill-lucene-coverage-nodes', params: { tables: literals({ index, sample }) } };
}

/** The predicates of the nodes `p1` reaches from a sample of an index's entities. */
export function coverageNextQuery(index: string, sample: number, p1: string): QueryCall {
  return { name: 'wrybill-lucene-coverage-next', params: { tables: [...literals({ index, sample }), table('p1', [p1])] } };
}

/** A range facet request: counts between consecutive `ranges` edges; null leaves an end open. */
export interface RangeRequest { field: string; ranges: (number | string | null)[] }

/**
 * Value counts of some facetable fields for a search, from luc:facet. A range request's rows
 * bind ?low and ?high instead of ?value. maxValues 0 returns every value. `spec` is the
 * search text's field spec, as for luc:query.
 */
export function facetQuery(index: string, text: string, filter: string, fields: (string | RangeRequest)[], maxValues = 0, spec = 'default', countMode?: 'sideways' | 'drilldown'): QueryCall {
  const values = { index, fields: spec, text, facets: JSON.stringify(fields), filter, maxValues };
  return countMode
    ? { name: 'wrybill-lucene-facets-mode', params: { tables: literals({ ...values, countMode }) } }
    : { name: 'wrybill-lucene-facets', params: { tables: literals(values) } };
}

/**
 * Whether jena-facet's luc:facet counts `field` sideways itself, leaving out the field's own
 * clauses: true unless the field is a level of an idx:facetHierarchy or in an idx:nested scope,
 * which it counts under the whole filter (see "Which fields are counted sideways" in its SPARQL
 * API reference). The form's clauses on a list are `in`, and on a range `between`, `>=` or
 * `<=`, which qualify.
 */
export function countedSideways(index: TextIndexConfig, field: string): boolean {
  if (index.hierarchies.some(h => h.levels.includes(field))) return false;
  return !index.fields.find(f => f.iri === field)?.nestedIn;
}

/** A term list or histogram of a search form, as a request for luc:facet. */
export interface FacetList<T> {
  item: T;
  field: string;
  request: string | RangeRequest;
  /** The list has a selection of its own, which its counts leave out. */
  selected: boolean;
  /** luc:facet leaves out the field's own clauses itself (countedSideways). */
  sideways: boolean;
}

/** One luc:facet call: the requests counted under `filter`, and the field counted without its own selection, if it is a query of its own. */
export interface FacetGroup<T> { filter: string; fields: (string | RangeRequest)[]; items: T[]; own?: string }

/**
 * Groups facet lists into luc:facet calls, one per filter. `without(field)` is the search's
 * filter without that field's clauses, and `without()` the whole filter.
 *
 * With `serverSideways`, the endpoint counts sideways (countMode "sideways"), so every list it
 * counts sideways shares one call under the whole filter, and only a selected list it does not
 * (a hierarchy level or nested field) is a call of its own, without its own clauses. Without
 * it, every selected list is a call of its own.
 */
export function facetGroups<T>(lists: FacetList<T>[], without: (field?: string) => string, serverSideways: boolean): FacetGroup<T>[] {
  const groups = new Map<string, { fields: (string | RangeRequest)[]; items: T[]; owns: Set<string | undefined> }>();
  for (const l of lists) {
    const own = l.selected && !(serverSideways && l.sideways);
    const filter = own ? without(l.field) : without();
    const g = groups.get(filter) ?? { fields: [], items: [], owns: new Set() };
    g.fields.push(l.request);
    if (!g.items.includes(l.item)) g.items.push(l.item);
    g.owns.add(own ? l.field : undefined);
    groups.set(filter, g);
  }
  return [...groups].map(([filter, g]) => {
    const [own] = g.owns;
    return { filter, fields: g.fields, items: g.items, ...(g.owns.size === 1 && own ? { own } : {}) };
  });
}

/**
 * The lowest and highest value of a sortable field among the index's entities: the first hit
 * sorted each way, with its values read through the field's paths. ?end is "min" or "max".
 *
 * The field's paths come from the index's SHACL shapes and are written into the query text,
 * because SPARQL cannot take a property path as a parameter. The text is fixed for a given
 * index configuration; the index and both sort specs are parameters.
 */
export function boundsQuery(index: string, field: IndexField): QueryCall {
  // A field only inside idx:nested blocks has no value on the entity's own document, so
  // luc:query cannot sort by it without a selector, and a selector needs a value to match.
  // Its bounds are the lowest and highest value at the end of its paths, read from the data.
  if (field.nested) {
    return {
      text: `SELECT ?end ?value WHERE {
  { SELECT (MIN(?v) AS ?low) (MAX(?v) AS ?high) WHERE { ?entity ${field.paths.join('|')} ?v . } }
  VALUES ?end { "min" "max" }
  BIND(IF(?end = "min", ?low, ?high) AS ?value)
}`,
      params: { tables: [] },
    };
  }
  return {
    text: `PREFIX luc: <${IDX_NS}>
SELECT ?end ?value WHERE {
  VALUES ?index { UNDEF }
  VALUES (?end ?sort) { (UNDEF UNDEF) }
  (?hit ?entity ?score ?totalHits) luc:query (?index "default" "" "" ?sort 1 0) .
  ?entity ${field.paths.join('|')} ?value .
}`,
    params: {
      tables: [
        ...literals({ index }),
        { vars: ['end', 'sort'], rows: (['asc', 'desc'] as const).map(order => ({ end: { type: 'literal', value: order === 'asc' ? 'min' : 'max' }, sort: { type: 'literal', value: sortSpec(field.iri, order) } })) },
      ],
    },
  };
}

/** Bucket edges for a numeric field's histogram: round steps of 1, 2 or 5 × 10^n, at most `max` buckets. */
export function numericEdges(min: number, max: number, integer: boolean, buckets = 20): number[] {
  if (!(max > min)) return [min, min + 1];
  const raw = (max - min) / buckets;
  const mag = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw)!;
  if (integer) step = Math.max(1, Math.ceil(step));
  const start = Math.floor(min / step) * step;
  const edges: number[] = [];
  // Edges are lower-inclusive, so the last edge lies above the maximum.
  for (let e = start; e <= max; e += step) edges.push(+e.toPrecision(12));
  edges.push(+(edges[edges.length - 1] + step).toPrecision(12));
  return edges;
}

export type DateUnit = 'decade' | 'year' | 'month';

/**
 * Bucket edges for a date field's histogram, on calendar boundaries: decades over about 40
 * years, years over about 3, months below that. Edges are xsd:date strings.
 */
export function dateEdges(min: string, max: string): { unit: DateUnit; edges: string[] } {
  const y0 = Number(min.slice(0, 4)), y1 = Number(max.slice(0, 4));
  const span = y1 - y0;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (span > 3) {
    const step = span > 40 ? 10 : 1;
    const edges: string[] = [];
    for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) edges.push(`${String(y).padStart(4, '0')}-01-01`);
    edges.push(`${String(Number(edges[edges.length - 1].slice(0, 4)) + step).padStart(4, '0')}-01-01`);
    return { unit: step === 10 ? 'decade' : 'year', edges };
  }
  const edges: string[] = [];
  let y = y0, m = Number(min.slice(5, 7)) || 1;
  const endY = y1, endM = Number(max.slice(5, 7)) || 12;
  while (y < endY || (y === endY && m <= endM)) { edges.push(`${y}-${pad(m)}-01`); m++; if (m > 12) { m = 1; y++; } }
  edges.push(`${y}-${pad(m)}-01`);
  return { unit: 'month', edges };
}

export interface SuggestQuery { index: string; field: IndexField; typed: string; text: string; filter: string; limit: number; fields?: string }

/**
 * Typeahead for an edge-n-gram field: the first `limit` entities whose field matches the typed
 * text, under the rest of the search (`text`, and `filter` without this field's own clause),
 * with the field's values. Values are read through the field's paths
 * in the data, which can return values that did not match, so callers keep only those that
 * start with the typed text. luc:match is used only for a stored field with no readable path:
 * it reports matches made through the query string, not through the filter.
 */
export function suggestQuery(q: SuggestQuery): QueryCall {
  const own = { op: 'text_query', args: [prop(q.field.iri), q.typed.trim()] };
  const filter = q.filter ? JSON.stringify({ op: 'and', args: [JSON.parse(q.filter), own] }) : JSON.stringify(own);
  // The field's paths, from the index's SHACL shapes, are written into the text: SPARQL cannot
  // take a property path as a parameter. Everything else is a parameter.
  const values = q.field.paths.length ? `?entity ${q.field.paths.join('|')} ?value .`
    : q.field.stored ? '(?hit ?matched ?value ?snippet) luc:match () . FILTER(?matched = ?field)' : '';
  return {
    text: `PREFIX luc: <${IDX_NS}>
SELECT ?entity ?value ?rank WHERE {
  VALUES ?index { UNDEF }
  VALUES ?fields { UNDEF }
  VALUES ?text { UNDEF }
  VALUES ?filter { UNDEF }
  VALUES ?limit { UNDEF }
  VALUES ?field { UNDEF }
  (?hit ?entity ?score ?totalHits ?rank) luc:query (?index ?fields ?text ?filter "" ?limit 0) .${values ? `
  OPTIONAL { ${values} }` : ''}
} ORDER BY ?rank`,
    params: { tables: [...literals({ index: q.index, fields: q.fields ?? 'default', text: q.text, filter, limit: q.limit }), table('field', [q.field.iri])] },
  };
}

/**
 * Entities of the reference index whose `field` holds one of `values`. With `typed` and a
 * `prefixField`, only those whose prefix field matches the typed text.
 */
export function refValuesQuery(refIndex: string, s: Extract<ValueSource, { kind: 'ref' }>, typed: string, limit: number): QueryCall {
  const clauses: object[] = [];
  if (s.values.length) clauses.push({ op: 'in', args: [prop(s.field), s.values] });
  if (typed.trim() && s.prefixField) clauses.push({ op: 'text_query', args: [prop(s.prefixField), typed.trim()] });
  const filter = !clauses.length ? '' : JSON.stringify(clauses.length === 1 ? clauses[0] : { op: 'and', args: clauses });
  return { name: 'wrybill-lucene-entities', params: { tables: literals({ index: refIndex, text: '', filter, limit }) } };
}

/**
 * Entities of the reference index whose default-search fields match `text`, as in luc:query's
 * query string, within the scope of `scope` when it names a field. For resolving a lookup.
 */
export function lookupQuery(refIndex: string, scope: Extract<ValueSource, { kind: 'ref' }> | undefined, text: string, limit: number): QueryCall {
  const filter = scope?.field && scope.values.length ? JSON.stringify({ op: 'in', args: [prop(scope.field), scope.values] }) : '';
  return { name: 'wrybill-lucene-entities', params: { tables: literals({ index: refIndex, text, filter, limit }) } };
}

/** The concepts of some schemes. */
export function schemeValuesQuery(schemes: string[], limit: number): QueryCall {
  return { name: 'wrybill-scheme-members', params: { tables: [table('scheme', schemes)], limits: { 1: limit } } };
}

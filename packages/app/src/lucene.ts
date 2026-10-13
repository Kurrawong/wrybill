import {
  EndpointRunner, SparqlError, boundsQuery, controlsFor, cqlFilter, dateEdges, defaultForm, facetQuery, fieldSpec, numericEdges, formFromJsonLd, formToJsonLd,
  cardValuesQuery, childOptions, coverageQuery, hierarchyFor, holdsLabels, searchAlternatives, hitsQuery, indexFromLucConfig, suggestQuery, listSchemes, lookupQuery, lucConfigQuery, lucStatsQuery, parseFacetConfig, parseLucStats, reconcileForm, refValuesQuery, schemeValuesQuery, serviceFor,
  type Binding, type Control, type Criterion, type FormItem, type IndexField, type Row, type SchemeSummary,
  type DateUnit, type IndexStats, type RangeRequest, type SearchForm, type ServiceConfig, type TextIndexConfig, type ValueSource,
} from '@wrybill/core';
import { html, resourceHref, type SafeHtml } from '@wrybill/render';
import { labelsFor } from './labels.ts';

/**
 * Lucene search: a search form over jena-facet (fuseki-lucene-shacl) indexes, built from their
 * configuration and run with luc:query and luc:facet.
 *
 * The page uses one index or two. The instance index holds the data searched; the optional
 * reference index holds controlled terms, which term lists and lookups read (see form.ts). With
 * one index, it is the instance index and also stands in for the reference index.
 *
 * Each index's configuration is read with luc:config on the query endpoint. SPARQL cannot list
 * the indexes, so the selectors are named per endpoint; the instance selector defaults to
 * "default". A server without luc:config can be given its configuration file as Turtle instead.
 * The form starts from the instance index's fields (see defaultForm) and is edited in place: order, names, visibility, control,
 * and where each term list gets its values. Forms are kept per endpoint and index in
 * localStorage as JSON-LD (see formToJsonLd), and can be downloaded and opened as files.
 *
 * Term counts are disjunctive: each list counts as if its own selection were cleared, so other
 * values in it stay selectable. Lists are ordered by count.
 *
 * Result cards show the entity's label and types, the predicates chosen for the form's card,
 * and optionally which fields matched (luc:match). The card editor ranks predicates by how many
 * of a sample of COVERAGE_SAMPLE indexed entities have a value for each.
 *
 * The main search box searches the instance index's default-search fields, or the TEXT
 * fields chosen for the form (searchFields); counts and typeahead use the same fields.
 *
 * A range on a facetable, sortable field shows a histogram: its bounds come from the first hit
 * sorted each way, its buckets from luc:facet ranges (round numbers, or calendar decades, years
 * or months for dates), and two sliders snap to bucket edges. Like term lists, a histogram
 * counts as if its own range were cleared.
 *
 * A term list can nest the next level of a facet hierarchy (idx:facetHierarchy) under each of
 * its values: a value expands to its children with counts from the hierarchy's dimension, and a
 * ticked child matches the parent and the child together, on one record in a nested block.
 *
 * A text box on an edge-n-gram field offers, as the user types, the values of the first
 * SUGGEST_LIMIT entities that match it under the rest of the search (see suggestQuery).
 *
 * Each index's figures come from luc:stats, which needs no setting on the index: entity and
 * document counts and size on the Indexes pane, and per field how many documents have a value
 * and how many distinct terms it holds, on the Indexes pane and beside each field in the form
 * editor. A server without luc:stats shows none.
 */

const PAGE = 25;
const LIST_ROWS = 8;
const SOURCE_LIMIT = 500;
const SUGGEST_LIMIT = 10;
const COVERAGE_SAMPLE = 1000;

export interface LuceneContext {
  endpoint?: string;
  lang: string;
  /** The endpoint's concept schemes, when the source pane has listed them. */
  schemes: () => SchemeSummary[];
  /** Switches the app's SPARQL endpoint. */
  setEndpoint: (url: string) => void;
}

interface Value { value: string; label?: string; kind: 'uri' | 'literal' }

/** A range field's lowest and highest values, and its histogram's bucket edges. */
interface Bounds { min: string; max: string; edges: (number | string)[]; unit?: DateUnit }

const page = {
  endpoint: '',
  config: undefined as ServiceConfig | undefined,
  configError: '',
  /** Selector of the instance index. */
  index: '',
  /** Selector of the reference index, when there is a second one. */
  reference: undefined as string | undefined,
  form: undefined as SearchForm | undefined,
  editing: false,
  text: '',
  start: 0,
  /** The field the main search box searches instead of its usual fields, chosen beside it; empty for the usual fields. */
  searchIn: '',
  /** Sort field IRI; empty for relevance. */
  sort: '',
  order: 'asc' as 'asc' | 'desc',
  /** Typed text, ticked values and ranges, per field IRI. */
  typed: new Map<string, string>(),
  ticked: new Map<string, Set<string>>(),
  ranges: new Map<string, { from: string; to: string }>(),
  /** Ticked (parent, child) pairs of nested lists, per field IRI, as `parent PAIR child`. */
  pairs: new Map<string, Set<string>>(),
  /** Parent values expanded in nested lists, per field IRI. */
  expanded: new Map<string, Set<string>>(),
  /** Child counts under each expanded parent, keyed `field PAIR parent`. */
  childCounts: new Map<string, Map<string, number>>(),
  /** Text typed into a term list's own filter, per field IRI. */
  listFilter: new Map<string, string>(),
  opened: new Set<string>(),
  counts: new Map<string, Map<string, number>>(),
  /** Typeahead suggestions open under one text box, with the one highlighted by the arrow keys. */
  suggest: undefined as { field: string; items: { value: string; label?: string }[]; active: number } | undefined,
  /** Histogram bucket edges per range field; null when the field cannot have one. */
  bounds: new Map<string, Bounds | null>(),
  /** Histogram counts per range field, one per bucket. */
  histo: new Map<string, number[]>(),
  /** What each lookup's text resolved to in the reference index, per field IRI. */
  lookups: new Map<string, { text: string; values: Value[]; total: number }>(),
  hits: [] as Row[],
  /** Card property values for the hits on the page: entity, then predicate, then values. */
  cardValues: new Map<string, Map<string, Value[]>>(),
  /** How many of a sample of the instance index's entities have each predicate. */
  coverage: undefined as { sampled: number; counts: Map<string, number> } | undefined,
  /** luc:stats per index selector; null when the query failed. */
  stats: new Map<string, IndexStats | null>(),
  total: 0,
  ms: 0,
  error: '',
  busy: false,
};
const values = new Map<string, Promise<Value[]>>();
const valueLabels = new Map<string, string>();
let schemes: SchemeSummary[] = [];
let inflight: AbortController | undefined;

// ---------- storage ----------

const formKey = () => `wrybill:lucene:${page.endpoint}\n${page.index}${page.reference ? `\n${page.reference}` : ''}`;
const configKey = (endpoint: string) => `wrybill:lucene-config:${endpoint}`;
const selectorsKey = (endpoint: string) => `wrybill:lucene-indexes:${endpoint}`;
const RECENT_KEY = 'wrybill:lucene-endpoints';

/** Endpoints used on this page, most recent first. */
function recentEndpoints(): string[] {
  try {
    const v = JSON.parse(get(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch { return []; }
}

function remember(endpoint: string) {
  put(RECENT_KEY, JSON.stringify([endpoint, ...recentEndpoints().filter(e => e !== endpoint)].slice(0, 8)));
}

/** The endpoint field: Enter switches to the URL typed or picked from recent ones. */
function endpointField(endpoint: string | undefined): SafeHtml {
  return html`<form class="l-endpoint" data-endpoint-form>
    <input type="url" name="endpoint" list="lucene-endpoints" value="${endpoint ?? ''}" placeholder="SPARQL endpoint" aria-label="SPARQL endpoint" autocomplete="off" spellcheck="false">
    <datalist id="lucene-endpoints">${recentEndpoints().map(e => html`<option value="${e}"></option>`)}</datalist>
  </form>`;
}

interface Roles { instance: string; reference?: string }

/** The selectors tried for an endpoint with none saved, in order. */
const GUESSES: Roles[] = [{ instance: 'instance', reference: 'reference' }, { instance: 'default' }];

/** The instance and reference selectors saved for an endpoint, if any. */
/** The instance and reference selectors saved for an endpoint, if any. */
function rolesFor(endpoint: string): Roles | undefined {
  try {
    const v = JSON.parse(get(selectorsKey(endpoint)) ?? 'null');
    // Stored before roles: a list of selectors, the first taken as the instance index.
    if (Array.isArray(v) && v.length) return { instance: String(v[0]), ...(v[1] ? { reference: String(v[1]) } : {}) };
    if (v && typeof v.instance === 'string' && v.instance) return { instance: v.instance, ...(v.reference ? { reference: String(v.reference) } : {}) };
  } catch { /* stored value unreadable */ }
  return undefined;
}
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

function saveForm() {
  if (page.form) put(formKey(), JSON.stringify(formToJsonLd(page.form)));
}

// ---------- config ----------

function indexes(): TextIndexConfig[] { return page.config?.indexes ?? []; }
function currentIndex(): TextIndexConfig | undefined { return indexes().find(i => i.id === page.index); }
function fieldOf(iri: string, ix = currentIndex()): IndexField | undefined { return ix?.fields.find(f => f.iri === iri); }
/** Selector that reference-data reads use: the reference index, or the instance index without one. */
const refSelector = () => page.reference ?? page.index;
function refIndex(): TextIndexConfig | undefined { return indexes().find(i => i.id === refSelector()); }

function useIndexes(svc: ServiceConfig, roles: Roles) {
  page.config = svc;
  page.index = svc.indexes.some(i => i.id === roles.instance) ? roles.instance : svc.indexes[0].id;
  page.reference = roles.reference && roles.reference !== page.index && svc.indexes.some(i => i.id === roles.reference) ? roles.reference : undefined;
  openIndex();
}

function openIndex() {
  const ix = currentIndex();
  if (!ix) return;
  let form: SearchForm | undefined;
  const stored = get(formKey());
  if (stored) { try { form = reconcileForm(formFromJsonLd(JSON.parse(stored)), ix); } catch { form = undefined; } }
  // The roles come from the endpoint's settings, not from the saved form.
  page.form = { ...(form ?? defaultForm(ix)), index: page.index, refIndex: page.reference };
  page.lookups.clear();
  page.coverage = undefined;
  page.cardValues.clear();
  page.bounds.clear();
  page.histo.clear();
  page.typed.clear(); page.ticked.clear(); page.ranges.clear(); page.listFilter.clear(); page.counts.clear();
  page.start = 0;
  page.sort = '';
  page.order = 'asc';
  page.searchIn = '';
  values.clear();
}

/** Uses a pasted server configuration file. Returns an error message, or "" when it was used. */
function useTurtle(turtle: string, endpoint: string): string {
  let svc: ServiceConfig | undefined;
  try {
    svc = serviceFor(parseFacetConfig(turtle), endpoint);
  } catch (e) {
    return `Config: ${(e as Error).message}`;
  }
  if (!svc) return 'No text index for this endpoint in the config';
  useIndexes(svc, rolesFor(endpoint) ?? GUESSES[0]);
  return '';
}

/**
 * Reads the instance and reference indexes' configuration with luc:config. Returns one error
 * message per index that failed; without the instance index, nothing is used.
 */
async function loadIndexes(endpoint: string, roles: Roles): Promise<string[]> {
  const r = new EndpointRunner(endpoint);
  const named = [['Instance', roles.instance], ...(roles.reference ? [['Reference', roles.reference]] : [])] as const;
  const results = await Promise.all(named.map(async ([role, sel]) => {
    try {
      const ix = indexFromLucConfig(await r.constructText(lucConfigQuery(sel)), sel);
      return ix ? { ix } : { error: `${role} ${sel}: no index in the luc:config result` };
    } catch (e) {
      return { error: `${role} ${sel}: ${e instanceof SparqlError ? e.message : String(e)}` };
    }
  }));
  const found = results.flatMap(x => (x.ix ? [x.ix] : []));
  if (found.some(ix => ix.id === roles.instance)) useIndexes({ name: '', queryEndpoints: [], indexes: found }, roles);
  return results.flatMap(x => (x.error ? [x.error] : []));
}

// ---------- values for term lists ----------

const runner = () => new EndpointRunner(page.endpoint);

function pickLabel(labels: Binding[], lang: string): string | undefined {
  const tag = (l: Binding) => l['xml:lang'] ?? '';
  return (labels.find(l => tag(l) === lang) ?? labels.find(l => tag(l).split('-')[0] === lang) ?? labels.find(l => !tag(l)) ?? labels[0])?.value;
}

/** Rows of ?value and ?label grouped into values, keeping first-seen order. */
function valuesFrom(rows: Row[], lang: string): Value[] {
  const by = new Map<string, { kind: 'uri' | 'literal'; labels: Binding[] }>();
  for (const r of rows) {
    if (!r.value || r.value.type === 'bnode') continue;
    let v = by.get(r.value.value);
    if (!v) by.set(r.value.value, (v = { kind: r.value.type, labels: [] }));
    if (r.label?.type === 'literal') v.labels.push(r.label);
  }
  return [...by].map(([value, v]) => ({ value, kind: v.kind, label: pickLabel(v.labels, lang) }));
}

/** Values for a term list. `typed` narrows a reference-index list that has a prefix field. */
function valuesFor(item: FormItem, lang: string, typed = ''): Promise<Value[]> {
  const src = item.source;
  if (!src) return Promise.resolve([]);
  const key = JSON.stringify([item.field, src, lang, src.kind === 'ref' && src.prefixField ? typed : '']);
  let p = values.get(key);
  if (p) return p;
  p = (async (): Promise<Value[]> => {
    if (src.kind === 'distinct') {
      const rows = await runner().selectText(facetQuery(page.index, '', '', [item.field]));
      const vs: Value[] = rows.filter(r => r.value).map(r => ({ value: r.value!.value, kind: r.value!.type === 'uri' ? 'uri' : 'literal' }));
      const labels = await labelsFor(page.endpoint, vs.filter(v => v.kind === 'uri').map(v => v.value), lang);
      return vs.map(v => ({ ...v, label: labels.get(v.value) }));
    }
    if (src.kind === 'schemes') return src.schemes.length ? valuesFrom(await runner().selectText(schemeValuesQuery(src.schemes, SOURCE_LIMIT)), lang) : [];
    if (src.kind === 'query') return src.query.trim() ? valuesFrom(await runner().selectText(src.query), lang) : [];
    if (!src.field) return [];
    return valuesFrom(await runner().selectText(refValuesQuery(refSelector(), src, typed, SOURCE_LIMIT)), lang);
  })();
  p.catch(() => values.delete(key));
  values.set(key, p);
  return p;
}

// ---------- search ----------

/**
 * The term a value is indexed under in a field: the value itself, or for an IRI in a field that
 * holds labels (see holdsLabels), the IRI's label.
 */
function indexedKey(f: IndexField, v: Value): string {
  return v.kind === 'uri' && holdsLabels(f) ? v.label ?? valueLabels.get(v.value) ?? v.value : v.value;
}

const LOOKUP_LIMIT = 1000;
/** Separates parent and child in a nested list's keys; not a character labels contain. */
const PAIR = '\u001f';

/** The facet hierarchy a nested list counts with, when its item nests a child that one declares. */
function treeOf(it: FormItem) {
  const ix = currentIndex();
  return it.control === 'terms' && it.child && ix ? hierarchyFor(ix, it.field, it.child) : undefined;
}
/** Matches nothing: what a lookup filters to when its text resolves to no entity. */
const NOTHING = 'urn:wrybill:nothing';
const resolved = new Map<string, Promise<{ values: Value[]; total: number }>>();

/** Resolves each shown lookup's text in the reference index, into page.lookups. */
async function resolveLookups(lang: string) {
  const items = (page.form?.items ?? []).filter(it => !it.hidden && it.control === 'lookup');
  await Promise.all(items.map(async it => {
    const text = page.typed.get(it.field)?.trim() ?? '';
    if (!text) { page.lookups.delete(it.field); return; }
    const scope = it.source?.kind === 'ref' ? it.source : undefined;
    const key = JSON.stringify([refSelector(), scope, text, lang]);
    let p = resolved.get(key);
    if (!p) {
      // Not cancelled with the search: a later search may be waiting on the same result.
      p = runner().selectText(lookupQuery(refSelector(), scope, text, LOOKUP_LIMIT))
        .then(rows => ({ values: valuesFrom(rows, lang), total: Number(rows[0]?.totalHits?.value ?? 0) }));
      p.catch(() => resolved.delete(key));
      resolved.set(key, p);
    }
    page.lookups.set(it.field, { text, ...(await p) });
  }));
}

function criterion(item: FormItem, f: IndexField): Criterion | undefined {
  if (item.control === 'text') return { field: f.iri, control: 'text', text: page.typed.get(f.iri) ?? '', type: f.type };
  if (item.control === 'lookup') {
    const l = page.lookups.get(f.iri);
    if (!l) return undefined;
    const keys = [...new Set(l.values.map(v => indexedKey(f, v)))];
    return { field: f.iri, control: 'terms', values: keys.length ? keys : [NOTHING] };
  }
  if (item.control === 'terms' && treeOf(item)) {
    const pairs = [...page.pairs.get(f.iri) ?? []].map(k => k.split(PAIR) as [string, string]);
    return { field: f.iri, control: 'tree', child: item.child!, values: [...page.ticked.get(f.iri) ?? []], pairs };
  }
  if (item.control === 'terms') {
    const numeric = f.type === 'INT' || f.type === 'LONG' || f.type === 'DOUBLE';
    return { field: f.iri, control: 'terms', values: [...page.ticked.get(f.iri) ?? []].map(v => (numeric ? Number(v) : v)) };
  }
  const r = page.ranges.get(f.iri);
  const num = (s?: string) => (s === undefined || s === '' ? undefined : f.type === 'TEMPORAL' ? s : Number(s));
  return { field: f.iri, control: 'range', from: num(r?.from), to: num(r?.to) };
}

function criteria(skip?: string): Criterion[] {
  return (page.form?.items ?? []).flatMap(it => {
    const f = fieldOf(it.field);
    if (!f || it.hidden || it.field === skip) return [];
    const c = criterion(it, f);
    return c ? [c] : [];
  });
}

/** Facetable term lists, grouped by the filter their counts are computed under. */
function facetGroups(): { filter: string; fields: (string | RangeRequest)[] }[] {
  const shown = (page.form?.items ?? []).filter(it => !it.hidden && fieldOf(it.field)?.facetable);
  const groups = new Map<string, (string | RangeRequest)[]>();
  const add = (own: boolean, field: string, request: string | RangeRequest) => {
    // A list or histogram with its own selection counts without its own clause; the rest share the full filter.
    const filter = own ? cqlFilter(criteria(field)) : cqlFilter(criteria());
    groups.set(filter, [...groups.get(filter) ?? [], request]);
  };
  for (const it of shown) {
    const tree = treeOf(it);
    if (tree) add(!!(page.ticked.get(it.field)?.size || page.pairs.get(it.field)?.size), it.field, tree.dimension);
    else if (it.control === 'terms') add(!!page.ticked.get(it.field)?.size, it.field, it.field);
    const b = it.control === 'range' ? page.bounds.get(it.field) : undefined;
    if (b) { const r = page.ranges.get(it.field); add(!!(r?.from || r?.to), it.field, { field: it.field, ranges: b.edges }); }
  }
  return [...groups].map(([filter, fields]) => ({ filter, fields }));
}

/** Finds bucket edges for each shown range field that can have a histogram, once per index. */
async function loadBounds() {
  const want = (page.form?.items ?? []).filter(it => !it.hidden && it.control === 'range' && !page.bounds.has(it.field));
  await Promise.all(want.map(async it => {
    const f = fieldOf(it.field);
    if (!f || !f.facetable || !f.sortable || !f.paths.length) { page.bounds.set(it.field, null); return; }
    try {
      const rows = await runner().selectText(boundsQuery(page.index, f));
      const end = (e: string) => rows.filter(r => r.end?.value === e).map(r => r.value?.value).filter((v): v is string => !!v);
      if (f.type === 'TEMPORAL') {
        const min = end('min').sort()[0], max = end('max').sort().at(-1);
        page.bounds.set(it.field, min && max ? { min: min.slice(0, 10), max: max.slice(0, 10), ...dateEdges(min.slice(0, 10), max.slice(0, 10)) } : null);
      } else {
        const min = Math.min(...end('min').map(Number)), max = Math.max(...end('max').map(Number));
        page.bounds.set(it.field, Number.isFinite(min) && Number.isFinite(max) ? { min: String(min), max: String(max), edges: numericEdges(min, max, f.type !== 'DOUBLE') } : null);
      }
    } catch {
      page.bounds.set(it.field, null);
    }
  }));
}

/** luc:query's field spec for the main search box: an alternative field when one is chosen, else the form's. */
function searchSpec(): string {
  const ix = currentIndex();
  if (page.searchIn && ix && page.form && searchAlternatives(page.form, ix).some(f => f.iri === page.searchIn)) return JSON.stringify([page.searchIn]);
  return fieldSpec(page.form);
}

/**
 * Counts of the children under each expanded parent of each nested list: the hierarchy's
 * dimension, drilled down with `=` on the parent, under the rest of the search without the
 * list's own selection.
 */
async function loadChildCounts(signal?: AbortSignal) {
  page.childCounts.clear();
  const jobs: Promise<void>[] = [];
  for (const it of page.form?.items ?? []) {
    const tree = treeOf(it);
    if (!tree || it.hidden) continue;
    for (const parent of page.expanded.get(it.field) ?? []) {
      // The drill-down has to be `=` on the parent level; luc:facet does not drill on `in`.
      const filter = cqlFilter([...criteria(it.field), { field: it.field, control: 'text', type: 'KEYWORD', text: parent }]);
      jobs.push(runner().selectText(facetQuery(page.index, page.text, filter, [tree.dimension], 0, searchSpec()), undefined, signal).then(rows => {
        page.childCounts.set(`${it.field}${PAIR}${parent}`, new Map(rows.filter(r => r.value).map(r => [r.value!.value, Number(r.count?.value ?? 0)])));
      }));
    }
  }
  await Promise.all(jobs);
}

/** False once the page element shows another page. */
const alive = (el: HTMLElement) => !!el.querySelector('.lucene');

async function search(el: HTMLElement, ctx: LuceneContext) {
  if (!page.form) return;
  inflight?.abort();
  const ctl = inflight = new AbortController();
  page.busy = true;
  drawBar(el);
  const sort = page.sort ? { field: page.sort, order: page.order } : undefined;
  const t0 = performance.now();
  try {
    const r = runner();
    await Promise.all([resolveLookups(ctx.lang), loadBounds()]);
    if (ctl.signal.aborted) return;
    const spec = searchSpec();
    const [hits, ...facets] = await Promise.all([
      r.selectText(hitsQuery({ index: page.index, fields: spec, text: page.text, filter: cqlFilter(criteria()), sort, limit: PAGE, offset: page.start, matches: page.form.card?.matches }), undefined, ctl.signal),
      ...facetGroups().map(g => r.selectText(facetQuery(page.index, page.text, g.filter, g.fields, 0, spec), undefined, ctl.signal)),
    ]);
    page.hits = hits;
    page.total = Number(hits[0]?.totalHits?.value ?? 0);
    page.counts.clear();
    page.histo.clear();
    for (const row of facets.flat()) {
      if (row.field && row.low) {
        // A range row: the bucket is found by its lower edge.
        const b = page.bounds.get(row.field.value);
        const i = b ? b.edges.findIndex(e => String(e) === row.low!.value || Number(e) === Number(row.low!.value)) : -1;
        if (b && i >= 0) {
          const h = page.histo.get(row.field.value) ?? Array<number>(b.edges.length - 1).fill(0);
          h[i] = Number(row.count?.value ?? 0);
          page.histo.set(row.field.value, h);
        }
        continue;
      }
      if (!row.field || !row.value) continue;
      const m = page.counts.get(row.field.value) ?? new Map<string, number>();
      m.set(row.value.value, Number(row.count?.value ?? 0));
      page.counts.set(row.field.value, m);
    }
    await loadChildCounts(ctl.signal);
    page.error = '';
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    page.error = e instanceof SparqlError ? e.message : String(e);
    page.hits = [];
    page.total = 0;
  }
  page.ms = performance.now() - t0;
  page.busy = false;
  if (!alive(el)) return;
  await loadCardValues(ctx.lang);
  if (!alive(el)) return;
  // Labels for the IRIs on this page that the query did not label.
  const unlabelled = page.hits.filter(h => h.entity?.type === 'uri' && !h.label).map(h => h.entity!.value);
  const types = page.hits.filter(h => h.type?.type === 'uri').map(h => h.type!.value);
  const want = [...unlabelled, ...types].filter(i => !valueLabels.has(i));
  if (want.length) for (const [iri, l] of await labelsFor(page.endpoint, want, ctx.lang)) valueLabels.set(iri, l);
  drawBar(el);
  drawResults(el, ctx);
  void drawForm(el, ctx);
}

// ---------- cards ----------

/** Reads the card properties' values for the hits on the page, into page.cardValues. */
async function loadCardValues(lang: string) {
  page.cardValues.clear();
  const props = page.form?.card?.properties ?? [];
  const entities = [...new Set(page.hits.filter(h => h.entity?.type === 'uri').map(h => h.entity!.value))];
  if (!props.length || !entities.length) return;
  let rows: Row[];
  try {
    rows = await runner().selectText(cardValuesQuery(entities, props));
  } catch {
    return;
  }
  const grouped = new Map<string, Map<string, Row[]>>();
  for (const r of rows) {
    if (!r.entity || !r.p || !r.o) continue;
    const byP = grouped.get(r.entity.value) ?? new Map<string, Row[]>();
    byP.set(r.p.value, [...byP.get(r.p.value) ?? [], { value: r.o, label: r.label }]);
    grouped.set(r.entity.value, byP);
  }
  for (const [entity, byP] of grouped) page.cardValues.set(entity, new Map([...byP].map(([p, rs]) => [p, valuesFrom(rs, lang)])));
  const want = props.filter(p => !valueLabels.has(p));
  if (want.length) for (const [iri, l] of await labelsFor(page.endpoint, want, lang)) valueLabels.set(iri, l);
}

async function loadCoverage(el: HTMLElement, ctx: LuceneContext) {
  if (page.coverage) return;
  let rows: Row[];
  try {
    rows = await runner().selectText(coverageQuery(page.index, COVERAGE_SAMPLE));
  } catch (e) {
    page.error = e instanceof SparqlError ? e.message : String(e);
    return;
  }
  const counts = new Map(rows.filter(r => r.p?.type === 'uri').map(r => [r.p!.value, Number(r.n?.value ?? 0)]));
  page.coverage = { sampled: Math.min(COVERAGE_SAMPLE, Number(rows[0]?.total?.value ?? 0)), counts };
  const want = [...counts.keys()].filter(p => !valueLabels.has(p));
  if (want.length) for (const [iri, l] of await labelsFor(page.endpoint, want, ctx.lang)) valueLabels.set(iri, l);
  if (page.editing && alive(el)) drawResults(el, ctx);
}

/** Reads luc:stats for the instance and reference indexes, once each per configuration. */
async function loadStats(el: HTMLElement, ctx: LuceneContext) {
  const want = [page.index, page.reference].filter((s): s is string => !!s && !page.stats.has(s));
  if (!want.length) return;
  const endpoint = page.endpoint;
  // Marked first, so a redraw while these are in flight does not ask again.
  for (const sel of want) page.stats.set(sel, null);
  await Promise.all(want.map(async sel => {
    try {
      page.stats.set(sel, parseLucStats(await runner().constructText(lucStatsQuery(sel))) ?? null);
    } catch { /* a server without luc:stats: no figures */ }
  }));
  if (page.endpoint !== endpoint) return;
  const pane = el.querySelector<HTMLElement>('[data-stats]');
  if (pane) pane.innerHTML = String(statsTables());
  if (page.editing && alive(el)) void drawForm(el, ctx);
}

const count = (n: number) => n.toLocaleString();

function bytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${i ? n.toFixed(n < 10 ? 1 : 0) : n} ${units[i]}`;
}

/**
 * A field's figures in a few words, with the full figures as a tooltip: the share of entities
 * with a value (child records for a nested field), and the distinct terms of a TEXT or KEYWORD field.
 */
function fieldStat(f: IndexField, st: IndexStats): { text: string; title: string } | undefined {
  const fs = st.fields.get(f.iri);
  if (!fs) return undefined;
  const has = f.nested ? `${count(fs.documents)} records` : st.entities ? `${Math.round((fs.documents / st.entities) * 100)}%` : count(fs.documents);
  const distinct = fs.terms === undefined ? '' : f.type === 'KEYWORD' ? `${count(fs.terms)} values` : `${count(fs.terms)} terms`;
  const title = [
    f.nested ? `Child records with a value: ${count(fs.documents)}` : `Entities with a value: ${count(fs.documents)} of ${count(st.entities)}`,
    fs.terms !== undefined && `Distinct terms: ${count(fs.terms)}`,
    fs.tokens !== undefined && `Terms indexed: ${count(fs.tokens)}`,
    fs.points !== undefined && `Points indexed: ${count(fs.points)}`,
  ].filter(Boolean).join('\n');
  return { text: [has, distinct].filter(Boolean).join(' · '), title };
}

/** The Indexes pane's figures: per loaded index, its totals and a row per field. */
function statsTables(): SafeHtml {
  return html`${indexes().filter(ix => ix.id === page.index || ix.id === page.reference).map(ix => {
    const st = page.stats.get(ix.id);
    if (!st) return '';
    const known = new Set(ix.fields.map(f => f.iri));
    const extra = [...st.fields.keys()].filter(iri => !known.has(iri));
    const cell = (n: number | undefined) => html`<td class="num">${n === undefined ? '' : count(n)}</td>`;
    return html`<section class="l-stats">
      <h2 class="eyebrow">${ix.id}</h2>
      <p class="meta">
        <span title="Live entities">${count(st.entities)} entities</span> ·
        <span title="Live Lucene documents, including nested child documents">${count(st.documents)} documents</span>
        ${st.deleted > 0 && html` · <span title="Deleted documents not yet merged away. Field figures still count them.">${count(st.deleted)} deleted</span>`} ·
        <span title="Lucene segments">${count(st.segments)} ${st.segments === 1 ? 'segment' : 'segments'}</span> ·
        <span title="Main index files, without the taxonomy index">${bytes(st.bytes)}</span>
      </p>
      <table class="table l-stats-table">
        <thead><tr><th>Field</th><th>Type</th><th class="num" title="Documents with a value. For a nested field, child records.">Docs</th><th class="num" title="Distinct terms; for a keyword field, distinct values">Distinct</th><th class="num" title="Terms or points indexed, counting repeats">Indexed</th></tr></thead>
        <tbody>
          ${ix.fields.map(f => {
            const fs = st.fields.get(f.iri);
            return html`<tr class="${fs && !fs.documents ? 'off' : ''}"><td title="${f.iri}">${f.name}${f.nested && html` <span class="tag" title="Inside an idx:nested block">nested</span>`}</td><td class="meta">${f.type}</td>${cell(fs?.documents)}${cell(fs?.terms)}${cell(fs?.tokens ?? fs?.points)}</tr>`;
          })}
          ${extra.map(iri => {
            const fs = st.fields.get(iri)!;
            return html`<tr><td title="${iri}">${shortIri(iri)}</td><td></td>${cell(fs.documents)}${cell(fs.terms)}${cell(fs.tokens ?? fs.points)}</tr>`;
          })}
        </tbody>
      </table>
    </section>`;
  })}`;
}

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const shortIri = (iri: string) => iri.replace(/^.*[#/]/, '') || iri;
const predicateLabel = (p: string) => valueLabels.get(p) ?? shortIri(p);

/** The card editor: which predicates cards show, in what order, and whether matches are shown. */
function cardEditor(): SafeHtml {
  const card = page.form!.card ?? { properties: [], matches: false };
  const cov = page.coverage;
  const pct = (p: string) => (cov && cov.sampled ? Math.round(((cov.counts.get(p) ?? 0) / cov.sampled) * 100) : undefined);
  // Chosen predicates first, in card order; then the rest, most widely used first.
  const rest = [...cov?.counts.keys() ?? []].filter(p => !card.properties.includes(p) && p !== RDF_TYPE)
    .sort((a, b) => (cov!.counts.get(b) ?? 0) - (cov!.counts.get(a) ?? 0) || predicateLabel(a).localeCompare(predicateLabel(b)));
  const row = (p: string, i: number) => {
    const on = card.properties.includes(p), n = pct(p);
    return html`<li class="${on ? 'c-prop on' : 'c-prop'}">
      <label class="facet-row"><input type="checkbox" data-card-prop="${p}"${on && html` checked`}><span class="facet-label" title="${p}">${predicateLabel(p)}</span></label>
      <span class="c-cov" title="${cov ? `Of ${cov.sampled} sampled entities` : ''}"><i style="${`width:${n ?? 0}%`}"></i></span>
      <span class="facet-n">${n === undefined ? '' : `${n}%`}</span>
      <span class="c-move">${on && html`<button class="btn icon" type="button" data-card-move="${i}" data-by="-1" aria-label="Move up"${i === 0 && html` disabled`}>↑</button>
      <button class="btn icon" type="button" data-card-move="${i}" data-by="1" aria-label="Move down"${i === card.properties.length - 1 && html` disabled`}>↓</button>`}</span>
    </li>`;
  };
  return html`<section class="card-editor" aria-label="Result card">
    <div class="c-head"><span class="eyebrow">Card</span><span class="spacer"></span>
      <label class="facet-row"><input type="checkbox" data-card-matches${card.matches && html` checked`}><span title="Fields the search text matched, from luc:match">Matches</span></label>
    </div>
    ${cov ? html`<ol class="c-props">${card.properties.map(row)}${rest.map(p => row(p, -1))}</ol>` : html`<p class="meta">Loading…</p>`}
  </section>`;
}

// ---------- typeahead ----------

let suggestSeq = 0;

/** Fetches suggestions for an edge-n-gram field's typed text and shows them. */
async function suggest(el: HTMLElement, ctx: LuceneContext, f: IndexField, typed: string) {
  const seq = ++suggestSeq;
  if (!typed.trim()) { closeSuggest(el); return; }
  let rows: Row[];
  try {
    rows = await runner().selectText(suggestQuery({ index: page.index, fields: searchSpec(), field: f, typed, text: page.text, filter: cqlFilter(criteria(f.iri)), limit: SUGGEST_LIMIT }));
  } catch {
    return;
  }
  if (seq !== suggestSeq || !alive(el)) return;
  const t = typed.trim().toLowerCase();
  // Values read through the field's paths include ones that did not match; keep those that do.
  const starts = (v: string) => (f.prefix === 'word' ? v.toLowerCase().split(/[^\p{L}\p{N}]+/u).some(w => w.startsWith(t)) || v.toLowerCase().startsWith(t) : v.toLowerCase().startsWith(t));
  const byEntity = new Map<string, Binding[]>();
  for (const r of rows) if (r.entity && r.label) byEntity.set(r.entity.value, [...byEntity.get(r.entity.value) ?? [], r.label]);
  const items: { value: string; label?: string }[] = [];
  for (const r of rows) {
    const v = r.value?.value;
    if (!v || !starts(v) || items.some(i => i.value === v)) continue;
    items.push({ value: v, label: r.entity && pickLabel(byEntity.get(r.entity.value) ?? [], ctx.lang) });
  }
  page.suggest = items.length ? { field: f.iri, items: items.slice(0, SUGGEST_LIMIT), active: -1 } : undefined;
  drawSuggest(el);
}

function closeSuggest(el: HTMLElement) {
  suggestSeq++;
  page.suggest = undefined;
  drawSuggest(el);
}

/** Draws the open suggestion list into its text box's wrapper, without redrawing the form. */
function drawSuggest(el: HTMLElement) {
  el.querySelectorAll('.ta-list').forEach(x => x.remove());
  el.querySelectorAll<HTMLInputElement>('.ta input').forEach(i => i.setAttribute('aria-expanded', 'false'));
  const s = page.suggest;
  if (!s) return;
  const input = el.querySelector<HTMLInputElement>(`.ta input[data-typed="${CSS.escape(s.field)}"]`);
  if (!input) return;
  input.setAttribute('aria-expanded', 'true');
  input.insertAdjacentHTML('afterend', String(html`<ul class="ta-list" role="listbox" id="${`ta-${CSS.escape(s.field)}`}">${s.items.map((it, i) => html`<li role="option" class="${i === s.active ? 'ta-item active' : 'ta-item'}" data-suggest="${i}" aria-selected="${String(i === s.active)}"><span class="ta-value">${it.value}</span>${it.label && html`<span class="ta-label">${it.label}</span>`}</li>`)}</ul>`));
}

// ---------- drawing ----------

const words = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase()).replace(/ ([A-Z])(?=[a-z])/g, (_, c: string) => ` ${c.toLowerCase()}`);

function itemLabel(it: FormItem, f?: IndexField): string {
  if (it.name) return it.name;
  return f ? words(f.name) : it.field;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** A value's label; an unlabelled IRI shows its local name, with the IRI in its title. */
const valueLabel = (v: Value) => v.label ?? valueLabels.get(v.value) ?? (v.kind === 'uri' ? shortIri(v.value) : v.value);

/** Redraws part of the page, keeping focus and caret in whichever input had them. */
function keepFocus(el: HTMLElement, draw: () => void) {
  const a = document.activeElement as HTMLInputElement | null;
  const key = a && el.contains(a) ? a.dataset.key : undefined;
  const sel = key && 'selectionStart' in a! ? [a!.selectionStart, a!.selectionEnd] : undefined;
  draw();
  if (!key) return;
  const b = el.querySelector<HTMLInputElement>(`[data-key="${CSS.escape(key)}"]`);
  if (!b) return;
  b.focus();
  if (sel && b.setSelectionRange && sel[0] !== null) try { b.setSelectionRange(sel[0], sel[1]); } catch { /* not a text input */ }
}

function drawBar(el: HTMLElement) {
  const bar = el.querySelector<HTMLElement>('.s-bar');
  if (!bar || !page.form) return;
  const ix = currentIndex();
  const sortable = ix?.fields.filter(f => f.sortable) ?? [];
  keepFocus(el, () => {
    bar.innerHTML = String(html`
      <span class="pill accent" title="${`luc:query on ${page.index}`}">Lucene</span>
      <span class="${page.busy ? 'meta busy' : 'meta'}" aria-live="polite" aria-busy="${String(page.busy)}">${page.busy && !page.ms ? 'Searching…' : `${page.total} ${page.total === 1 ? 'hit' : 'hits'}`}</span>
      <span class="spacer"></span>
      ${!page.busy && page.ms > 0 && html`<span class="meta">${`${(page.ms / 1000).toFixed(2)} s`}</span>`}
      ${sortable.length > 0 && html`<select aria-label="Sort by" data-key="sort" data-sort>
        <option value="">Relevance</option>
        ${sortable.map(f => html`<option value="${f.iri}"${page.sort === f.iri && html` selected`}>${itemLabel({ field: f.iri, control: 'text' }, f)}</option>`)}
      </select>`}
      ${page.sort && html`<select aria-label="Direction" data-key="order" data-order>
        <option value="asc"${page.order === 'asc' && html` selected`}>Ascending</option>
        <option value="desc"${page.order === 'desc' && html` selected`}>Descending</option>
      </select>`}`);
  });
}

function drawResults(el: HTMLElement, ctx: LuceneContext) {
  const results = el.querySelector<HTMLElement>('.s-results');
  if (!results) return;
  if (page.error) { results.innerHTML = String(html`<p class="empty error">${page.error}</p>`); return; }
  const by = new Map<string, { score: number; labels: Binding[]; types: Set<string>; matches: Map<string, Set<string>> }>();
  for (const r of page.hits) {
    if (r.entity?.type !== 'uri') continue;
    let h = by.get(r.entity.value);
    if (!h) by.set(r.entity.value, (h = { score: Number(r.score?.value ?? 0), labels: [], types: new Set(), matches: new Map() }));
    if (r.label && !h.labels.some(l => l.value === r.label!.value && l['xml:lang'] === r.label!['xml:lang'])) h.labels.push(r.label);
    if (r.type?.type === 'uri') h.types.add(r.type.value);
    if (r.matchField) {
      const vs = h.matches.get(r.matchField.value) ?? new Set<string>();
      if (r.matchValue) vs.add(r.matchValue.value);
      h.matches.set(r.matchField.value, vs);
    }
  }
  const card = page.form?.card;
  const fieldName = (iri: string) => { const f = fieldOf(iri); return f ? itemLabel({ field: iri, control: 'text' }, f) : shortIri(iri); };
  const top = Math.max(1e-9, ...[...by.values()].map(h => h.score));
  results.innerHTML = String(html`
    ${page.editing && cardEditor()}
    ${by.size ? html`<ol class="hits" start="${page.start + 1}">${[...by].map(([id, h]) => {
      const label = pickLabel(h.labels, ctx.lang) ?? valueLabels.get(id);
      return html`<li class="hit">
        <div class="hit-head">
          <a class="${label ? 'hit-label' : 'hit-label iri'}" href="${resourceHref(id)}" data-nav>${label ?? id}</a>
          ${!page.sort && html`<span class="score" title="${`Score ${h.score.toFixed(2)}`}"><i style="${`width:${Math.round((h.score / top) * 100)}%`}"></i></span>`}
        </div>
        ${h.types.size > 0 && html`<div class="hit-path">${[...h.types].map(t => valueLabels.get(t) ?? t.replace(/^.*[#/]/, '')).join(' · ')}</div>`}
        ${card && card.properties.length > 0 && cardProps(page.cardValues.get(id), card.properties)}
        ${card?.matches && h.matches.size > 0 && html`<div class="hit-matches">${[...h.matches].map(([f, vs]) => html`<span class="tag" title="${f}">${fieldName(f)}${vs.size > 0 && html`<span class="m-value">${[...vs].join(' · ')}</span>`}</span>`)}</div>`}
      </li>`;
    })}</ol>` : html`<p class="empty">No hits</p>`}
    ${page.total > PAGE && html`<nav class="pager" aria-label="Pages">
      <span class="range">${`${page.start + 1}–${Math.min(page.start + PAGE, page.total)} of ${page.total}`}</span>
      <button class="btn" type="button" data-page="-1"${page.start === 0 && html` disabled`}>Previous</button>
      <button class="btn" type="button" data-page="1"${page.start + PAGE >= page.total && html` disabled`}>Next</button>
    </nav>`}`);
}

/** The last value inside a bucket that ends at `edge`: the day before for dates, one less for integers. */
function rangeEnd(f: IndexField, edge: number | string): number | string {
  if (typeof edge === 'string') {
    const d = new Date(`${edge}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  return f.type === 'DOUBLE' ? edge : edge - 1;
}

/** The bucket span [i, j) that a typed range covers. */
function sliderSpan(f: IndexField, edges: (number | string)[]): [number, number] {
  const r = page.ranges.get(f.iri);
  const n = edges.length - 1;
  const cmp = (a: number | string, b: string) => (typeof a === 'string' ? a.localeCompare(b) : a - Number(b));
  let i = 0, j = n;
  if (r?.from) { i = 0; while (i < n - 1 && cmp(edges[i + 1], r.from) <= 0) i++; }
  if (r?.to) { j = n; while (j > i + 1 && cmp(rangeEnd(f, edges[j - 1]), r.to) >= 0) j--; }
  return [i, j];
}

const bucketLabel = (b: Bounds, k: number) => {
  const e = String(b.edges[k]);
  if (b.unit === 'month') return e.slice(0, 7);
  if (b.unit === 'year') return e.slice(0, 4);
  if (b.unit === 'decade') return `${e.slice(0, 4)}s`;
  return `${e}–${b.edges[k + 1]}`;
};

const H = 40, W = 10;

/** The histogram's outline as an SVG path, over buckets W wide and a plot H high. */
function histoPath(counts: number[], display: 'bars' | 'area' | 'steps'): string {
  const top = Math.max(1, ...counts);
  const y = (c: number) => +(H - (c / top) * (H - 2)).toFixed(2);
  const n = counts.length;
  if (display === 'bars') return counts.map((c, k) => `M${k * W + .5} ${H}V${y(c)}H${(k + 1) * W - .5}V${H}Z`).join('');
  if (display === 'steps') return `M0 ${H}${counts.map((c, k) => `V${y(c)}H${(k + 1) * W}`).join('')}V${H}Z`;
  // Area: a smooth curve through the bucket midpoints (Catmull-Rom as cubic Béziers), held level to each end.
  const pts: [number, number][] = [[0, y(counts[0] ?? 0)], ...counts.map((c, k): [number, number] => [k * W + W / 2, y(c)]), [n * W, y(counts[n - 1] ?? 0)]];
  let d = `M0 ${H}L${pts[0][0]} ${pts[0][1]}`;
  for (let k = 0; k < pts.length - 1; k++) {
    const p0 = pts[k - 1] ?? pts[k], p1 = pts[k], p2 = pts[k + 1], p3 = pts[k + 2] ?? p2;
    // Control points are clamped to the plot so the curve never dips below zero.
    const c1y = Math.min(H, p1[1] + (p2[1] - p0[1]) / 6), c2y = Math.min(H, p2[1] - (p3[1] - p1[1]) / 6);
    d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(2)} ${c1y.toFixed(2)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(2)} ${c2y.toFixed(2)} ${p2[0]} ${p2[1]}`;
  }
  return `${d}L${n * W} ${H}Z`;
}

/**
 * A range field's histogram, drawn as bars, a smoothed area or steps, with two sliders over
 * it that snap to bucket edges. The selected span is the same shape clipped to that span.
 */
function histogram(f: IndexField, b: Bounds, display: 'bars' | 'area' | 'steps', n: number): SafeHtml {
  const buckets = b.edges.length - 1;
  const counts = Array.from({ length: buckets }, (_, k) => page.histo.get(f.iri)?.[k] ?? 0);
  const [i, j] = sliderSpan(f, b.edges);
  const d = histoPath(counts, display);
  return html`<svg class="histo" viewBox="${`0 0 ${buckets * W} ${H}`}" preserveAspectRatio="none" role="img" aria-label="${`Distribution of ${f.name}`}">
      <clipPath id="${`hclip-${n}`}"><rect class="h-span" x="${i * W}" y="0" width="${(j - i) * W}" height="${H}"></rect></clipPath>
      <path class="h-all" d="${d}"></path>
      <path class="h-in" d="${d}" clip-path="${`url(#hclip-${n})`}"></path>
      ${counts.map((c, k) => html`<rect class="h-hit" x="${k * W}" y="0" width="${W}" height="${H}"><title>${`${bucketLabel(b, k)}: ${c}`}</title></rect>`)}
    </svg>
    <div class="slider">
      <input type="range" min="0" max="${buckets}" step="1" value="${i}" data-slide="${f.iri}" data-end="from" aria-label="From">
      <input type="range" min="0" max="${buckets}" step="1" value="${j}" data-slide="${f.iri}" data-end="to" aria-label="To">
    </div>`;
}

/** A card's property values: only the predicates the entity has a value for. */
function cardProps(values: Map<string, Value[]> | undefined, properties: string[]): SafeHtml | '' {
  const shown = properties.filter(p => values?.get(p)?.length);
  if (!shown.length) return '';
  return html`<dl class="hit-props">${shown.map(p => html`<dt title="${p}">${predicateLabel(p)}</dt><dd>${values!.get(p)!.map((v, i) => html`${i > 0 && ', '}${v.kind === 'uri'
    ? html`<a href="${resourceHref(v.value)}" data-nav title="${v.value}">${v.label ?? valueLabels.get(v.value) ?? shortIri(v.value)}</a>`
    : v.label ?? v.value}`)}</dd>`)}</dl>`;
}

async function termRows(it: FormItem, f: IndexField, lang: string): Promise<SafeHtml> {
  const filter = page.listFilter.get(f.iri) ?? '';
  const searchable = it.source?.kind === 'ref' && !!it.source.prefixField;
  let vs: Value[];
  try {
    vs = await valuesFor(it, lang, searchable ? filter : '');
  } catch (e) {
    return html`<p class="meta error">${e instanceof SparqlError ? e.message : String(e)}</p>`;
  }
  const tree = treeOf(it);
  const counts = tree ? page.counts.get(tree.dimension) : f.facetable ? page.counts.get(f.iri) : undefined;
  const ticked = page.ticked.get(f.iri) ?? new Set<string>();
  // Each row is keyed by the term the field indexes, which for IRIs in a label field is the label;
  // values with the same key are one row.
  const seen = new Set<string>();
  let keyed = vs.map(v => ({ ...v, key: indexedKey(f, v) })).filter(v => !seen.has(v.key) && seen.add(v.key));
  // Ticked values stay listed even when the source no longer returns them.
  for (const t of ticked) if (!seen.has(t)) keyed = [...keyed, { value: t, key: t, kind: /^[a-z][\w+.-]*:/i.test(t) ? 'uri' : 'literal' }];
  let rows = keyed.map(v => ({ ...v, n: counts?.get(v.key), on: ticked.has(v.key) }));
  // Without counts for this field there is nothing to hide by.
  if (counts && !it.showZero) rows = rows.filter(r => r.on || (r.n ?? 0) > 0);
  if (filter && !searchable) rows = rows.filter(r => r.on || valueLabel(r).toLowerCase().includes(filter.toLowerCase()));
  rows.sort((a, b) => (b.n ?? 0) - (a.n ?? 0) || collator.compare(valueLabel(a), valueLabel(b)));
  const open = page.opened.has(f.iri) || rows.length <= LIST_ROWS + 2;
  // A collapsed list keeps its ticked values in view.
  const shown = open ? rows : [...rows.slice(0, LIST_ROWS), ...rows.slice(LIST_ROWS).filter(r => r.on)];
  const filterBox = searchable || vs.length > LIST_ROWS + 2;
  return html`
    ${filterBox && html`<input type="search" class="t-filter" placeholder="Filter" aria-label="${`Filter ${itemLabel(it, f)}`}" data-key="${`lf:${f.iri}`}" data-list-filter="${f.iri}" value="${filter}" autocomplete="off">`}
    ${shown.map(v => {
      const row = html`<label class="${counts && !v.n && !v.on ? 'facet-row off' : 'facet-row'}"><input type="checkbox" data-tick="${f.iri}" value="${v.key}"${v.on && html` checked`}><span class="${valueLabel(v) === v.value && v.kind === 'uri' ? 'facet-label iri' : 'facet-label'}" title="${v.value}">${valueLabel(v)}</span>${counts && html`<span class="facet-n">${v.n ?? 0}</span>`}</label>`;
      return tree ? treeNode(it, f, v.key, row) : row;
    })}
    ${!shown.length && html`<p class="meta">None</p>`}
    ${!open && html`<button class="link" type="button" data-open="${f.iri}">${`Show all ${rows.length}`}</button>`}`;
}

/** A parent row of a nested list, with its expand button and, when expanded, its children. */
function treeNode(it: FormItem, f: IndexField, parent: string, row: SafeHtml): SafeHtml {
  const open = page.expanded.get(f.iri)?.has(parent) ?? false;
  const kids = page.childCounts.get(`${f.iri}${PAIR}${parent}`);
  const pairs = page.pairs.get(f.iri) ?? new Set<string>();
  const ticked = [...pairs].filter(k => k.startsWith(parent + PAIR)).map(k => k.slice(parent.length + 1));
  // Ticked children stay listed under their parent while it is collapsed.
  const rows = open && kids
    ? [...kids].filter(([c, n]) => n > 0 || it.showZero || ticked.includes(c)).sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]))
    : ticked.map(c => [c, undefined] as [string, number | undefined]);
  const childField = fieldOf(it.child!);
  return html`<div class="t-node">
    <div class="t-parent"><button class="t-toggle" type="button" data-expand="${f.iri}" data-parent="${parent}" aria-expanded="${String(open)}" aria-label="${open ? 'Collapse' : 'Expand'}">${open ? '▾' : '▸'}</button>${row}</div>
    ${rows.length > 0 && html`<div class="t-kids" aria-label="${childField ? itemLabel({ field: childField.iri, control: 'terms' }, childField) : ''}">${rows.map(([c, n]) => {
      const key = `${parent}${PAIR}${c}`;
      const on = pairs.has(key);
      return html`<label class="${n === 0 && !on ? 'facet-row off' : 'facet-row'}"><input type="checkbox" data-pair="${f.iri}" value="${key}"${on && html` checked`}><span class="facet-label">${c}</span>${n !== undefined && html`<span class="facet-n">${n}</span>`}</label>`;
    })}</div>`}
    ${open && !kids && html`<p class="meta t-kids">…</p>`}
  </div>`;
}

/** The control for one form item, without its fieldset. */
async function control(it: FormItem, f: IndexField, label: string, n: number, lang: string): Promise<SafeHtml> {
  if (it.control === 'text') {
    const input = html`<input type="search" data-key="${`t:${f.iri}`}" data-typed="${f.iri}" value="${page.typed.get(f.iri) ?? ''}" aria-label="${label}" autocomplete="off" spellcheck="false"${f.prefix && html` placeholder="Starts with" role="combobox" aria-autocomplete="list" aria-expanded="false"`}>`;
    return f.prefix ? html`<div class="ta">${input}</div>` : input;
  }
  if (it.control === 'lookup') {
    const l = page.lookups.get(f.iri);
    const shown = l?.values.slice(0, 5) ?? [];
    return html`<input type="search" data-key="${`t:${f.iri}`}" data-typed="${f.iri}" value="${page.typed.get(f.iri) ?? ''}" aria-label="${label}" autocomplete="off" spellcheck="false" title="${`Matched in ${refSelector()}`}">
      ${l && html`<p class="meta l-matched">${l.values.length ? html`${shown.map(v => html`<span title="${v.value}">${valueLabel(v)}</span>`)}${l.total > shown.length && html`<span>${`+${l.total - shown.length}`}</span>`}` : 'No terms'}</p>`}`;
  }
  if (it.control === 'range') {
    const r = page.ranges.get(f.iri) ?? { from: '', to: '' };
    const type = f.type === 'TEMPORAL' ? 'date' : 'number';
    const b = page.bounds.get(f.iri);
    return html`${b && it.display !== 'none' && histogram(f, b, it.display ?? 'bars', n)}
      <div class="t-range">
        <input type="${type}" data-key="${`rf:${f.iri}`}" data-range="${f.iri}" data-end="from" value="${r.from}" aria-label="${`${label} from`}" placeholder="${b ? b.min : 'From'}">
        <input type="${type}" data-key="${`rt:${f.iri}`}" data-range="${f.iri}" data-end="to" value="${r.to}" aria-label="${`${label} to`}" placeholder="${b ? b.max : 'To'}">
      </div>
      ${f.type === 'TEMPORAL' && html`<div class="presets">${[1, 5, 10].map(y => html`<button class="link" type="button" data-preset="${f.iri}" data-years="${y}" title="${y === 1 ? 'Last year' : `Last ${y} years`}">${`${y}y`}</button>`)}</div>`}`;
  }
  return termRows(it, f, lang);
}

/** A nested block's label: its join predicate's label, or its name in words. */
function blockLabel(id: string): string {
  const b = currentIndex()?.nested.find(x => x.id === id);
  if (!b) return id;
  return (b.joinPredicate && valueLabels.get(b.joinPredicate)) || words(b.name);
}

async function drawForm(el: HTMLElement, ctx: LuceneContext) {
  const aside = el.querySelector<HTMLElement>('.s-facets');
  if (!aside || !page.form) return;
  if (page.editing) { keepFocus(el, () => { aside.innerHTML = String(editor(ctx)); }); return; }
  const items = page.form.items.map((it, n) => ({ it, n, f: fieldOf(it.field) })).filter(x => !x.it.hidden && x.f);
  // A nested block's shown fields form one group, where the first of them falls: their
  // clauses share one CQL subtree, so they must match on the same child record.
  const done = new Set<string>();
  const parts: Promise<SafeHtml>[] = [];
  for (const x of items) {
    const block = x.f!.nestedIn;
    if (!block) {
      const label = itemLabel(x.it, x.f);
      parts.push(control(x.it, x.f!, label, x.n, ctx.lang).then(c => html`<fieldset class="facet"><legend class="eyebrow">${label}</legend>${c}</fieldset>`));
      continue;
    }
    if (done.has(block)) continue;
    done.add(block);
    const members = items.filter(y => y.f!.nestedIn === block);
    parts.push(Promise.all(members.map(async y => {
      const label = itemLabel(y.it, y.f);
      return html`<div class="sub"><span class="sub-l">${label}</span>${await control(y.it, y.f!, label, y.n, ctx.lang)}</div>`;
    })).then(cs => html`<fieldset class="facet group"><legend class="eyebrow" title="Matched on one record">${blockLabel(block)}</legend>${cs}</fieldset>`));
  }
  const drawn = await Promise.all(parts);
  if (!alive(el)) return;
  const filtering = page.typed.size || [...page.ticked.values(), ...page.pairs.values()].some(s => s.size) || [...page.ranges.values()].some(r => r.from || r.to);
  keepFocus(el, () => {
    aside.innerHTML = String(html`${drawn}${filtering && html`<button class="link" type="button" data-clear>Clear filters</button>`}`);
  });
  drawSuggest(el);
}

/** Labels of the nested blocks' join predicates, for group headings. */
async function loadBlockLabels(el: HTMLElement, ctx: LuceneContext) {
  const preds = (currentIndex()?.nested ?? []).flatMap(b => (b.joinPredicate ? [b.joinPredicate] : [])).filter(p => !valueLabels.has(p));
  if (!preds.length) return;
  const found = await labelsFor(page.endpoint, preds, ctx.lang);
  if (!found.size) return;
  for (const [iri, l] of found) valueLabels.set(iri, l);
  if (alive(el)) void drawForm(el, ctx);
}

const SOURCE_NAMES: Record<ValueSource['kind'], string> = { distinct: 'Index values', schemes: 'Concept schemes', query: 'SPARQL query', ref: 'Reference index' };
const DISPLAY_NAMES = { bars: 'Bars', area: 'Area', steps: 'Steps', none: 'No histogram' } as const;
const CONTROL_NAMES: Record<Control, string> = { text: 'Text', terms: 'List', range: 'Range', lookup: 'Lookup' };

function sourceEditor(it: FormItem, i: number, f: IndexField): SafeHtml {
  const src = it.source;
  const kinds = Object.keys(SOURCE_NAMES) as ValueSource['kind'][];
  return html`
    <select data-key="${`src:${i}`}" data-src="${i}" aria-label="Values from">
      ${!src && html`<option value="" selected>Values from…</option>`}
      ${kinds.map(k => html`<option value="${k}"${src?.kind === k && html` selected`}${k === 'distinct' && !f.facetable && html` disabled`}>${SOURCE_NAMES[k]}</option>`)}
    </select>
    ${src?.kind === 'schemes' && html`<div class="e-list">${schemes.length ? schemes.map(s => html`<label class="facet-row"><input type="checkbox" data-scheme="${i}" value="${s.iri}"${src.schemes.includes(s.iri) && html` checked`}><span class="facet-label" title="${s.iri}">${s.label}</span><span class="facet-n">${s.concepts}</span></label>`) : html`<p class="meta">No schemes</p>`}</div>`}
    ${src?.kind === 'query' && html`<textarea class="e-query" data-key="${`q:${i}`}" data-query="${i}" rows="6" spellcheck="false" aria-label="SELECT ?value ?label" placeholder="SELECT ?value ?label WHERE { … }">${src.query}</textarea>`}
    ${src?.kind === 'ref' && refScope(i, src, true)}`;
}

/** Which reference-index entities a term list or lookup uses: a field and its values, and for a list a typeahead field. */
function refScope(i: number, src: Extract<ValueSource, { kind: 'ref' }>, typeahead: boolean): SafeHtml | '' {
  const ref = refIndex();
  if (!ref) return '';
  return html`
      <select data-key="${`rf:${i}`}" data-ref-field="${i}" aria-label="${`${ref.id} field`}" title="${`Field of ${ref.id}`}">
        <option value=""${!src.field && html` selected`}>${typeahead ? 'Field…' : 'Any entity'}</option>
        ${ref.fields.filter(x => x.type === 'KEYWORD').map(x => html`<option value="${x.iri}"${src.field === x.iri && html` selected`}>${x.name}</option>`)}
      </select>
      ${src.field && fieldOf(src.field, ref)?.facetable && html`<div class="e-list" data-ref-values="${i}">${refFieldValues(i, src)}</div>`}
      ${typeahead && html`<select data-key="${`rp:${i}`}" data-ref-prefix="${i}" aria-label="Typeahead field">
        <option value=""${!src.prefixField && html` selected`}>No typeahead</option>
        ${ref.fields.filter(x => x.prefix).map(x => html`<option value="${x.iri}"${src.prefixField === x.iri && html` selected`}>${x.name}</option>`)}
      </select>`}`;
}

/** Ticked values of a reference-index field, filled in after the facet query returns. */
const refFacetCache = new Map<string, Value[]>();
function refFieldValues(i: number, src: Extract<ValueSource, { kind: 'ref' }>): SafeHtml {
  const vs = refFacetCache.get(`${refSelector()}\n${src.field}`);
  if (!vs) return html`<p class="meta">Loading…</p>`;
  return html`${vs.map(v => html`<label class="facet-row"><input type="checkbox" data-ref-value="${i}" value="${v.value}"${src.values.includes(v.value) && html` checked`}><span class="facet-label" title="${v.value}">${valueLabel(v)}</span></label>`)}`;
}

async function loadRefFacets(el: HTMLElement, ctx: LuceneContext) {
  const ref = refSelector();
  const want = (page.form?.items ?? []).flatMap(it => (it.source?.kind === 'ref' && it.source.field ? [it.source.field] : []))
    .filter(f => !refFacetCache.has(`${ref}\n${f}`) && fieldOf(f, indexes().find(x => x.id === ref))?.facetable);
  if (!want.length) return;
  const rows = await runner().selectText(facetQuery(ref, '', '', [...new Set(want)]));
  for (const f of want) refFacetCache.set(`${ref}\n${f}`, rows.filter(r => r.field?.value === f && r.value).map(r => ({ value: r.value!.value, kind: r.value!.type === 'uri' ? 'uri' : 'literal' })));
  const iris = rows.filter(r => r.value?.type === 'uri').map(r => r.value!.value).filter(i => !valueLabels.has(i));
  for (const [iri, l] of await labelsFor(page.endpoint, iris, ctx.lang)) valueLabels.set(iri, l);
  for (const s of schemes) if (!valueLabels.has(s.iri) && !s.unlabelled) valueLabels.set(s.iri, s.label);
  if (page.editing) void drawForm(el, ctx);
}

/** The choice of field to nest under a list's values: the next levels of its facet hierarchies. */
function nestEditor(it: FormItem, i: number, f: IndexField): SafeHtml | '' {
  const ix = currentIndex()!;
  const options = childOptions(ix, f.iri);
  // In a nested block without a hierarchy, the option shows but cannot be chosen.
  if (!options.length && !f.nestedIn) return '';
  const label = (iri: string) => { const c = fieldOf(iri); return c ? itemLabel({ field: iri, control: 'terms' }, c) : iri; };
  return html`<select data-key="${`nest:${i}`}" data-nest="${i}" aria-label="Nested values"${!options.length && html` disabled title="Needs an idx:facetHierarchy starting at this field"`}>
    <option value=""${!it.child && html` selected`}>Not nested</option>
    ${options.map(c => html`<option value="${c}"${it.child === c && html` selected`}>${`Nest ${label(c)}`}</option>`)}
  </select>`;
}

/** Text narrowing the editor's item list, by label or field name. */
let editFilter = '';

/** The choice beside the main search box: its usual fields, or one of the alternatives. */
function searchInSelect(): SafeHtml | '' {
  const ix = currentIndex();
  if (!ix || !page.form) return '';
  const alts = searchAlternatives(page.form, ix);
  if (!alts.length) return '';
  const usual = page.form.searchFields?.length ? 'Chosen fields' : 'Default fields';
  return html`<select class="s-in" data-key="searchin" data-search-in aria-label="Search in">
    <option value=""${!page.searchIn && html` selected`}>${usual}</option>
    ${alts.map(f => html`<option value="${f.iri}"${page.searchIn === f.iri && html` selected`}>${itemLabel({ field: f.iri, control: 'text' }, f)}</option>`)}
  </select>`;
}

/** Which fields the main search box searches: the default-search fields, or chosen TEXT fields. */
function searchBoxEditor(): SafeHtml {
  const form = page.form!;
  const text = currentIndex()?.fields.filter(f => f.type === 'TEXT') ?? [];
  const chosen = form.searchFields !== undefined;
  const defaults = text.filter(f => f.defaultSearch).map(f => f.name).join(', ');
  const alts = searchAlternatives(form, currentIndex()!);
  return html`<fieldset class="facet e-search"><legend class="eyebrow">Search box</legend>
    <select data-key="searchmode" data-search-mode aria-label="Search box fields">
      <option value="default"${!chosen && html` selected`} title="${defaults}">Default fields</option>
      <option value="chosen"${chosen && html` selected`}>Chosen fields</option>
    </select>
    ${chosen ? html`<div class="e-list">${text.map(f => html`<label class="facet-row"><input type="checkbox" data-search-field="${f.iri}"${form.searchFields!.includes(f.iri) && html` checked`}><span class="facet-label" title="${f.iri}">${itemLabel({ field: f.iri, control: 'text' }, f)}</span>${f.defaultSearch && html`<span class="tag" title="idx:defaultSearch">default</span>`}</label>`)}</div>`
      : html`<p class="meta">${defaults || 'None'}</p>`}
    <span class="sub-l" title="Offered beside the search box, each searched on its own">Alternatives</span>
    <div class="e-list">${text.map(f => html`<label class="facet-row"><input type="checkbox" data-search-alt="${f.iri}"${alts.some(a => a.iri === f.iri) && html` checked`}><span class="facet-label" title="${f.iri}">${itemLabel({ field: f.iri, control: 'text' }, f)}</span>${f.defaultSearch && html`<span class="tag" title="idx:defaultSearch">default</span>`}</label>`)}</div>
  </fieldset>`;
}

function editor(ctx: LuceneContext): SafeHtml {
  const form = page.form!;
  return html`
    ${searchBoxEditor()}
    ${form.items.length > 12 && html`<input type="search" class="t-filter" placeholder="Filter" aria-label="Filter fields" data-key="efilter" data-edit-filter value="${editFilter}" autocomplete="off">`}
    <ol class="e-items">${form.items.map((it, i) => {
      const f = fieldOf(it.field);
      if (!f) return '';
      const q = editFilter.trim().toLowerCase();
      if (q && !`${itemLabel(it, f)} ${f.name}`.toLowerCase().includes(q)) return '';
      const controls = controlsFor(f);
      const st = page.stats.get(page.index);
      const stat = st && fieldStat(f, st);
      return html`<li class="${it.hidden ? 'e-item off' : 'e-item'}" draggable="true" data-item="${i}">
        <div class="e-head">
          <span class="e-grip" aria-hidden="true">⋮⋮</span>
          <input class="e-name" data-key="${`n:${i}`}" data-name="${i}" value="${it.name ?? ''}" placeholder="${itemLabel({ ...it, name: undefined }, f)}" aria-label="Label" title="${`${f.name} · ${f.type}${f.prefix ? ' · prefix' : ''}${f.facetable ? ' · facetable' : ''}`}">
          <input type="checkbox" data-show="${i}"${!it.hidden && html` checked`} title="Shown" aria-label="Shown">
        </div>
        ${f.nestedIn && html`<span class="tag e-group" title="Matched on one record with the other fields of this group">${blockLabel(f.nestedIn)}</span>`}
        <div class="e-opts">
          ${controls.length > 1 ? html`<select data-key="${`c:${i}`}" data-control="${i}" aria-label="Control">${controls.map(c => html`<option value="${c}"${it.control === c && html` selected`}>${CONTROL_NAMES[c]}</option>`)}</select>` : html`<span class="meta">${CONTROL_NAMES[it.control]}</span>`}
          <span class="spacer"></span>
          ${stat && html`<span class="meta e-stat" title="${stat.title}">${stat.text}</span>`}
          <button class="btn icon" type="button" data-move="${i}" data-by="-1" aria-label="Move up"${i === 0 && html` disabled`}>↑</button>
          <button class="btn icon" type="button" data-move="${i}" data-by="1" aria-label="Move down"${i === form.items.length - 1 && html` disabled`}>↓</button>
        </div>
        ${it.control === 'terms' && html`<div class="e-src">${sourceEditor(it, i, f)}
          ${f.facetable && html`<label class="facet-row"><input type="checkbox" data-show-zero="${i}"${it.showZero && html` checked`}><span>Show 0 count items</span></label>`}
          ${nestEditor(it, i, f)}</div>`}
        ${it.control === 'range' && html`<div class="e-src"><select data-key="${`d:${i}`}" data-display="${i}" aria-label="Histogram">${(['bars', 'area', 'steps', 'none'] as const).map(d => html`<option value="${d}"${(it.display ?? 'bars') === d && html` selected`}>${DISPLAY_NAMES[d]}</option>`)}</select></div>`}
        ${it.control === 'lookup' && it.source?.kind === 'ref' && html`<div class="e-src">${refScope(i, it.source, false)}</div>`}
      </li>`;
    })}</ol>
    <div class="e-acts">
      <button class="btn" type="button" data-export>Download</button>
      <button class="btn" type="button" data-import>Open</button>
      <button class="link" type="button" data-reset>Reset</button>
    </div>`;
}

function drawShell(el: HTMLElement, ctx: LuceneContext) {
  el.innerHTML = String(html`
    <div class="doc wide search lucene">
      <header class="doc-head">
        <div class="l-head">
          ${endpointField(ctx.endpoint)}
          <span class="spacer"></span>
          <span class="pill" title="Instance index">${page.index}</span>
          ${page.reference && html`<span class="pill" title="Reference index">${page.reference}</span>`}
          <button class="${page.editing ? 'btn primary' : 'btn'}" type="button" data-edit aria-pressed="${String(page.editing)}">Edit form</button>
          <button class="link" type="button" data-config>Indexes</button>
        </div>
        ${page.configError && html`<p class="meta error">${page.configError}</p>`}
        <div class="s-box">
          ${searchInSelect()}
          <input class="s-input" type="search" placeholder="Search" aria-label="Search the index" data-key="q" value="${page.text}" autocomplete="off" spellcheck="false">
        </div>
      </header>
      <div class="s-bar"></div>
      <div class="s-body">
        <aside class="s-facets" aria-label="Search form"></aside>
        <section class="s-results"></section>
      </div>
    </div>`);
}

function drawConfigPane(el: HTMLElement, ctx: LuceneContext) {
  const endpoint = ctx.endpoint!;
  const pasted = get(configKey(endpoint)) ?? '';
  const roles = page.config ? { instance: page.index, reference: page.reference } : rolesFor(endpoint) ?? GUESSES[0];
  el.innerHTML = String(html`
    <div class="doc lucene-config">
      <header class="doc-head">${endpointField(endpoint)}<h1>Indexes</h1></header>
      ${page.configError && html`<p class="meta error">${page.configError}</p>`}
      <div class="c-roles">
        <label class="field-stack"><span class="eyebrow" title="text:indexId of the index holding the data searched">Instance</span>
          <input class="c-instance" value="${roles.instance}" aria-label="Instance index" autocomplete="off" spellcheck="false">
        </label>
        <label class="field-stack"><span class="eyebrow" title="text:indexId of the index holding controlled terms. Empty: one index.">Reference</span>
          <input class="c-reference" value="${roles.reference ?? ''}" aria-label="Reference index" autocomplete="off" spellcheck="false">
        </label>
      </div>
      <div class="e-acts">
        <button class="btn primary" type="button" data-load-indexes>Load</button>
        ${page.config && html`<button class="link" type="button" data-back>Cancel</button>`}
      </div>
      <div data-stats>${statsTables()}</div>
      <details${pasted && html` open`}>
        <summary class="eyebrow" title="For a server without luc:config">Config file</summary>
        <textarea class="c-ttl" rows="18" spellcheck="false" aria-label="Config Turtle">${pasted}</textarea>
        <div class="e-acts">
          <button class="btn" type="button" data-use-config>Use</button>
          <button class="btn" type="button" data-open-config>Open file</button>
          ${pasted && html`<button class="link" type="button" data-forget-config>Forget</button>`}
        </div>
      </details>
    </div>`);
}

// ---------- entry ----------

let showingConfig = false;

export function showLucene(el: HTMLElement, ctx: LuceneContext, q: string, setQuery: (q: string) => void) {
  el.onsubmit = e => {
    const form = (e.target as Element).closest<HTMLFormElement>('[data-endpoint-form]');
    if (!form) return;
    e.preventDefault();
    const url = (form.elements.namedItem('endpoint') as HTMLInputElement).value.trim();
    if (url && url !== ctx.endpoint) ctx.setEndpoint(url);
  };
  if (!ctx.endpoint) {
    el.innerHTML = String(html`<div class="doc lucene-config"><header class="doc-head">${endpointField(undefined)}</header><p class="empty">No endpoint</p></div>`);
    el.querySelector<HTMLInputElement>('.l-endpoint input')?.focus();
    return;
  }
  const endpoint = ctx.endpoint;
  remember(endpoint);
  if (page.endpoint !== endpoint) {
    Object.assign(page, { endpoint, config: undefined, configError: '', index: '', reference: undefined, form: undefined, editing: false });
    page.stats.clear();
    values.clear();
    resolved.clear();
    refFacetCache.clear();
    showingConfig = false;
  }
  page.text = q;
  schemes = ctx.schemes();
  if (!schemes.length) void listSchemes(runner(), ctx.lang).then(s => { schemes = s; }).catch(() => undefined);

  const render = () => {
    if (page.config) void loadStats(el, ctx);
    if (showingConfig || !page.config) { drawConfigPane(el, ctx); return; }
    drawShell(el, ctx);
    drawBar(el);
    drawResults(el, ctx);
    void drawForm(el, ctx);
    void loadBlockLabels(el, ctx);
    void search(el, ctx);
  };

  const start = async () => {
    // A pasted configuration file stands in for luc:config until it is forgotten.
    const pasted = get(configKey(endpoint));
    if (pasted) { page.configError = useTurtle(pasted, endpoint); render(); return; }
    el.innerHTML = String(html`<div class="doc"><p class="empty">Loading…</p></div>`);
    const saved = rolesFor(endpoint);
    if (saved) page.configError = (await loadIndexes(endpoint, saved)).join(' · ');
    else {
      // Nothing saved: try the usual selectors, "instance" with "reference", then "default".
      for (const guess of GUESSES) {
        page.configError = (await loadIndexes(endpoint, guess)).join(' · ');
        if (page.config) break;
      }
    }
    render();
  };

  // ---------- events ----------

  /** Redraws the choice beside the search box after its options change. */
  const redrawSearchIn = () => {
    const box = el.querySelector('.s-box');
    if (!box) return;
    box.querySelector('.s-in')?.remove();
    box.insertAdjacentHTML('afterbegin', String(searchInSelect()));
  };

  let typing = 0;
  const later = (fn: () => void, ms = 250) => { clearTimeout(typing); typing = window.setTimeout(fn, ms); };
  const changed = (resetPage = true) => { if (resetPage) page.start = 0; void search(el, ctx); };
  const edited = () => { saveForm(); void drawForm(el, ctx); void loadRefFacets(el, ctx); };
  const item = (attr: string, t: HTMLElement) => page.form!.items[Number(t.dataset[attr])];

  let suggesting = 0;
  const pick = (input: HTMLInputElement, i: number) => {
    const s = page.suggest;
    if (!s || !s.items[i]) return;
    input.value = s.items[i].value;
    page.typed.set(s.field, input.value);
    closeSuggest(el);
    changed();
  };

  /** Sets a range from slider positions; both ends at the extremes clear it. */
  const slid = (t: HTMLInputElement) => {
    const f = fieldOf(t.dataset.slide!), b = page.bounds.get(t.dataset.slide!);
    if (!f || !b) return;
    const box = t.closest('.slider')!;
    const [a, z] = [...box.querySelectorAll<HTMLInputElement>('input')];
    let i = Number(a.value), j = Number(z.value);
    // Handles cannot cross: the one being dragged stops a bucket short of the other.
    if (i >= j) { if (t === a) { i = j - 1; a.value = String(i); } else { j = i + 1; z.value = String(j); } }
    const n = b.edges.length - 1;
    const from = i === 0 ? '' : String(b.edges[i]), to = j === n ? '' : String(rangeEnd(f, b.edges[j]));
    if (from || to) page.ranges.set(f.iri, { from, to }); else page.ranges.delete(f.iri);
    const fs = t.closest('.sub, fieldset')!;
    const span = fs.querySelector('.h-span');
    span?.setAttribute('x', String(i * W));
    span?.setAttribute('width', String((j - i) * W));
    fs.querySelector<HTMLInputElement>('[data-end="from"][data-range]')!.value = from;
    fs.querySelector<HTMLInputElement>('[data-end="to"][data-range]')!.value = to;
  };

  el.oninput = e => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.slide) { slid(t); return; }
    const typedField = t.dataset.typed ? fieldOf(t.dataset.typed) : undefined;
    if (typedField?.prefix && t.closest('.ta')) {
      clearTimeout(suggesting);
      const value = t.value;
      suggesting = window.setTimeout(() => void suggest(el, ctx, typedField, value), 150);
    }
    if (t.matches('.s-input')) later(() => { page.text = t.value; setQuery(t.value); changed(); });
    else if (t.dataset.typed) later(() => { if (t.value.trim()) page.typed.set(t.dataset.typed!, t.value); else page.typed.delete(t.dataset.typed!); changed(); });
    else if (t.dataset.range) later(() => {
      const r = page.ranges.get(t.dataset.range!) ?? { from: '', to: '' };
      r[t.dataset.end as 'from' | 'to'] = t.value;
      page.ranges.set(t.dataset.range!, r);
      changed();
    }, 400);
    else if (t.dataset.listFilter) later(() => { page.listFilter.set(t.dataset.listFilter!, t.value); void drawForm(el, ctx); }, 200);
    else if ('editFilter' in t.dataset) later(() => { editFilter = t.value; void drawForm(el, ctx); }, 150);
    else if (t.dataset.name) { const it = item('name', t); it.name = t.value.trim() || undefined; saveForm(); }
    else if (t.dataset.query) later(() => { const it = item('query', t); if (it.source?.kind === 'query') it.source.query = t.value; edited(); }, 600);
  };

  el.onchange = e => {
    const t = e.target as HTMLInputElement & HTMLSelectElement;
    const form = page.form;
    if (t.dataset.slide) { changed(); return; }
    if (t.dataset.pair) {
      const set = page.pairs.get(t.dataset.pair) ?? new Set<string>();
      if (t.checked) set.add(t.value); else set.delete(t.value);
      page.pairs.set(t.dataset.pair, set);
      changed();
    } else if (t.dataset.tick) {
      const set = page.ticked.get(t.dataset.tick) ?? new Set<string>();
      if (t.checked) set.add(t.value); else set.delete(t.value);
      page.ticked.set(t.dataset.tick, set);
      changed();
    } else if ('sort' in t.dataset) { page.sort = t.value; changed(); }
    else if ('searchIn' in t.dataset) { page.searchIn = t.value; changed(); }
    else if ('order' in t.dataset) { page.order = t.value as 'asc' | 'desc'; changed(); }
    else if (!form) return;
    else if ('searchMode' in t.dataset) {
      // Chosen fields start as the default-search ones, so switching changes nothing until edited.
      form.searchFields = t.value === 'chosen' ? (currentIndex()?.fields.filter(f => f.type === 'TEXT' && f.defaultSearch).map(f => f.iri) ?? []) : undefined;
      edited(); changed();
    } else if (t.dataset.searchAlt) {
      const ix = currentIndex()!;
      const current = searchAlternatives(form, ix).map(f => f.iri);
      form.searchAlternatives = t.checked ? [...current, t.dataset.searchAlt] : current.filter(x => x !== t.dataset.searchAlt);
      if (!form.searchAlternatives.includes(page.searchIn)) page.searchIn = '';
      edited();
      redrawSearchIn();
      changed();
    } else if (t.dataset.searchField) {
      const list = form.searchFields ?? [];
      form.searchFields = t.checked ? [...list, t.dataset.searchField] : list.filter(x => x !== t.dataset.searchField);
      edited(); changed();
    }
    else if (t.dataset.cardProp) {
      const card = form.card ?? (form.card = { properties: [], matches: false });
      card.properties = t.checked ? [...card.properties, t.dataset.cardProp] : card.properties.filter(p => p !== t.dataset.cardProp);
      saveForm();
      changed(false);
    } else if ('cardMatches' in t.dataset) {
      (form.card ??= { properties: [], matches: false }).matches = t.checked;
      saveForm();
      changed(false);
    }
    else if (t.dataset.nest) { const it = item('nest', t); it.child = t.value || undefined; page.pairs.delete(it.field); page.expanded.delete(it.field); edited(); changed(); }
    else if (t.dataset.showZero) { item('showZero', t).showZero = t.checked || undefined; saveForm(); void drawForm(el, ctx); }
    else if (t.dataset.display) { const it = item('display', t); it.display = t.value === 'bars' ? undefined : t.value as FormItem['display']; edited(); }
    else if (t.dataset.show) { item('show', t).hidden = !t.checked || undefined; edited(); changed(); }
    else if (t.dataset.control) {
      const it = item('control', t);
      it.control = t.value as Control;
      it.source = it.control === 'terms' && fieldOf(it.field)?.facetable ? { kind: 'distinct' }
        : it.control === 'lookup' ? { kind: 'ref', field: '', values: [] } : undefined;
      page.typed.delete(it.field);
      page.lookups.delete(it.field);
      edited(); changed();
    } else if (t.dataset.src) {
      const it = item('src', t);
      const k = t.value as ValueSource['kind'];
      it.source = k === 'distinct' ? { kind: k } : k === 'schemes' ? { kind: k, schemes: [] } : k === 'query' ? { kind: k, query: '' } : { kind: 'ref', field: '', values: [] };
      edited();
    } else if (t.dataset.scheme) {
      const it = item('scheme', t);
      if (it.source?.kind !== 'schemes') return;
      it.source.schemes = t.checked ? [...it.source.schemes, t.value] : it.source.schemes.filter(s => s !== t.value);
      edited();
    } else if (t.dataset.refField) {
      const it = item('refField', t);
      if (it.source?.kind === 'ref') { it.source.field = t.value; it.source.values = []; }
      edited();
    } else if (t.dataset.refValue) {
      const it = item('refValue', t);
      if (it.source?.kind !== 'ref') return;
      it.source.values = t.checked ? [...it.source.values, t.value] : it.source.values.filter(v => v !== t.value);
      edited();
    } else if (t.dataset.refPrefix) {
      const it = item('refPrefix', t);
      if (it.source?.kind === 'ref') it.source.prefixField = t.value || undefined;
      edited();
    }
  };

  el.onkeydown = e => {
    const t = e.target as HTMLInputElement;
    const s = page.suggest;
    if (!s || t.dataset.typed !== s.field) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      s.active = (s.active + (e.key === 'ArrowDown' ? 1 : -1) + s.items.length + 1) % (s.items.length + 1);
      if (s.active === s.items.length) s.active = -1;
      drawSuggest(el);
    } else if (e.key === 'Enter' && s.active >= 0) { e.preventDefault(); pick(t, s.active); }
    else if (e.key === 'Escape') closeSuggest(el);
  };
  // Mousedown, not click, so the text box keeps focus while a suggestion is picked.
  el.onmousedown = e => {
    const li = (e.target as Element).closest<HTMLElement>('[data-suggest]');
    if (li) {
      e.preventDefault();
      const input = li.closest('.ta')?.querySelector<HTMLInputElement>('input');
      if (input) pick(input, Number(li.dataset.suggest));
    } else if (page.suggest && !(e.target as Element).closest('.ta')) closeSuggest(el);
  };

  el.onclick = async e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.expand) {
      const set = page.expanded.get(d.expand) ?? new Set<string>();
      if (set.has(d.parent!)) set.delete(d.parent!); else set.add(d.parent!);
      page.expanded.set(d.expand, set);
      void drawForm(el, ctx);
      // Children are counted only once their parent is open.
      if (set.has(d.parent!)) void loadChildCounts().then(() => drawForm(el, ctx));
    } else if (d.preset) {
      const since = new Date();
      since.setUTCFullYear(since.getUTCFullYear() - Number(d.years));
      page.ranges.set(d.preset, { from: since.toISOString().slice(0, 10), to: '' });
      changed();
    } else if (d.page) { page.start = Math.max(0, page.start + Number(d.page) * PAGE); changed(false); el.querySelector('.s-bar')?.scrollIntoView({ block: 'start' }); }
    else if (d.open) { page.opened.add(d.open); void drawForm(el, ctx); }
    else if ('clear' in d) { closeSuggest(el); page.pairs.clear(); page.typed.clear(); page.ticked.clear(); page.ranges.clear(); page.lookups.clear(); changed(); }
    else if ('edit' in d) {
      page.editing = !page.editing;
      b.setAttribute('aria-pressed', String(page.editing));
      b.className = page.editing ? 'btn primary' : 'btn';
      void drawForm(el, ctx);
      drawResults(el, ctx);
      if (page.editing) { void loadRefFacets(el, ctx); void loadCoverage(el, ctx); }
    } else if (d.cardMove) {
      const props = page.form!.card!.properties, i = Number(d.cardMove), j = i + Number(d.by);
      [props[i], props[j]] = [props[j], props[i]];
      saveForm();
      drawResults(el, ctx);
    } else if (d.move) {
      const items = page.form!.items, i = Number(d.move), j = i + Number(d.by);
      [items[i], items[j]] = [items[j], items[i]];
      edited();
    } else if ('export' in d) {
      const blob = new Blob([JSON.stringify(formToJsonLd(page.form!), null, 2)], { type: 'application/ld+json' });
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `search-form-${page.index}.jsonld` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } else if ('import' in d || 'openConfig' in d) {
      const text = await pickFile('import' in d ? '.jsonld,.json,application/ld+json,application/json' : '.ttl,text/turtle');
      if (text === undefined) return;
      if ('openConfig' in d) { el.querySelector<HTMLTextAreaElement>('.c-ttl')!.value = text; return; }
      try {
        const ix = currentIndex()!;
        page.form = reconcileForm(formFromJsonLd(JSON.parse(text)), ix);
        page.form.index = ix.id;
        values.clear();
        edited();
        changed();
      } catch (err) {
        page.error = (err as Error).message;
        drawResults(el, ctx);
      }
    } else if ('reset' in d) {
      put(formKey(), null);
      openIndex();
      render();
    } else if ('config' in d) { showingConfig = true; render(); }
    else if ('back' in d) { showingConfig = false; render(); }
    else if ('useConfig' in d) {
      const text = el.querySelector<HTMLTextAreaElement>('.c-ttl')!.value;
      page.configError = useTurtle(text, endpoint);
      if (!page.configError) { put(configKey(endpoint), text); showingConfig = false; }
      render();
    } else if ('loadIndexes' in d) {
      const instance = el.querySelector<HTMLInputElement>('.c-instance')!.value.trim();
      const reference = el.querySelector<HTMLInputElement>('.c-reference')!.value.trim();
      if (!instance) return;
      const roles: Roles = { instance, ...(reference && reference !== instance ? { reference } : {}) };
      put(selectorsKey(endpoint), JSON.stringify(roles));
      page.config = undefined;
      page.stats.clear();
      values.clear();
      resolved.clear();
      refFacetCache.clear();
      b.disabled = true;
      // A pasted configuration file stands in for luc:config until it is forgotten.
      const pasted = get(configKey(endpoint));
      page.configError = pasted ? useTurtle(pasted, endpoint) : (await loadIndexes(endpoint, roles)).join(' · ');
      if (page.config) showingConfig = false;
      render();
    } else if ('forgetConfig' in d) {
      put(configKey(endpoint), null);
      page.config = undefined;
      showingConfig = false;
      void start();
    }
  };

  // Reordering by dragging an item onto another.
  let dragging: number | undefined;
  el.ondragstart = e => {
    const li = (e.target as Element).closest<HTMLElement>('[data-item]');
    if (!li || (e.target as Element).matches('input, select, textarea')) return;
    dragging = Number(li.dataset.item);
    e.dataTransfer?.setData('text/plain', String(dragging));
    li.classList.add('dragging');
  };
  el.ondragover = e => { if (dragging !== undefined && (e.target as Element).closest('[data-item]')) e.preventDefault(); };
  el.ondrop = e => {
    const li = (e.target as Element).closest<HTMLElement>('[data-item]');
    if (!li || dragging === undefined) return;
    e.preventDefault();
    const items = page.form!.items, to = Number(li.dataset.item);
    const [moved] = items.splice(dragging, 1);
    items.splice(to, 0, moved);
    dragging = undefined;
    edited();
  };
  el.ondragend = () => { dragging = undefined; el.querySelectorAll('.dragging').forEach(x => x.classList.remove('dragging')); };

  if (page.config && !showingConfig) render(); else void start();
}

function pickFile(accept: string): Promise<string | undefined> {
  return new Promise(resolve => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.onchange = async () => resolve(await input.files?.[0]?.text());
    input.oncancel = () => resolve(undefined);
    input.click();
  });
}

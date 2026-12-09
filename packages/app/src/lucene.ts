import {
  IDX, SparqlError, callText, migrateSchemeSources, countedSideways, facetGroups, type FacetGroup, type FacetList, cursorPlan, readSearchParams, writeSearchParams, wellKnownPrefixes, constructCall, selectCall, boundsQuery, controlsFor, cqlFilter, dateEdges, defaultForm, facetQuery, fieldSpec, numericEdges, formFromJsonLd, formToJsonLd,
  cardValuesQuery, cardPathValuesQuery, childOptions, filterTree, labelMatches, type LabelledNode, coverageNodesQuery, coverageNextQuery, hierarchyFor, holdsLabels, searchAlternatives, hitsQuery, indexFromLucConfig, suggestQuery, listSchemes, lookupQuery, lucConfigQuery, lucStatsQuery, parseFacetConfig, parseLucStats, reconcileForm, refValuesQuery, schemeValuesQuery, serviceFor,
  type Binding, type Control, type Criterion, type FormItem, type IndexField, type Row, type SchemeSummary,
  type DateUnit, type IndexStats, type RangeRequest, type SearchForm, type ServiceConfig, type TextIndexConfig, type ValueSource,
  searchQueryName, type Parameters, type SparqlSearch,
} from '@wrybill/core';
import { parseQuads } from '@wrybill/core/n3';
import { IN_PAGE_SPARQL, onSparqlSearchRun, runnerFor, searchVia, sparqlSearchQueries } from './runner.ts';
import { argTables, sqlibHref } from './sparql-chip.ts';
import { GUESSES, rolesFor, type Roles } from './lucene-indexes.ts';
import { html, resourceHref, unsafe, type SafeHtml } from '@wrybill/render';
import { formatQuery, highlightQuery } from './sparql-view.ts';
import { labelsFor } from './labels.ts';
import { countBar } from './facet-bar.ts';
import { fixedLucene, shippedDesigner, shippedForm, shippedPageSize } from './deployment.ts';
import { REF_FIELD_DOCS, TYPEAHEAD_DOCS, refFieldTitle, sourceMenu } from './value-sources.ts';
import { docLink, docUrl, type DocKey } from './docs-links.ts';

/** Whether the form's designer is shown, from `design=0` or `design=1` in a query string, else the default. */
export const designerShown = (search: string, byDefault: boolean): boolean => {
  const v = new URLSearchParams(search).get('design');
  return v === '1' ? true : v === '0' ? false : byDefault;
};

/** A URL with the designer shown or hidden: `design` is set only where it differs from the default. */
export function withDesigner(url: URL, shown: boolean, byDefault: boolean): URL {
  const u = new URL(url);
  if (shown === byDefault) u.searchParams.delete('design'); else u.searchParams.set('design', shown ? '1' : '0');
  return u;
}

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
 * localStorage as JSON-LD (see formToJsonLd), and can be downloaded and opened as files. A form a
 * deployment ships in wrybill.json (deployment.ts) is used until one is saved.
 *
 * Term counts are disjunctive: each list counts as if its own selection were cleared, so other
 * values in it stay selectable. Lists are ordered by count. luc:facet counts most lists that way
 * itself (countMode "sideways"), so they share one call; a hierarchy level or nested field it
 * counts under the whole filter has a call of its own, without its own clauses. An endpoint
 * from before count modes gets a call per selected list.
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
 *
 * A page holds 5, 10, 15 or 20 hits. Unless one is chosen, the size is the largest that fits the
 * window without scrolling, from the measured height of the cards; it is worked out again when
 * the card's properties change or the window is resized.
 *
 * The SPARQL of the last search, laid out for reading (see formatQuery), is shown in drawers
 * that slide out from the window's edges or in a pane across the bottom (see queryLayout).
 */

const SIZES = [5, 10, 15, 20];
/** The sizes Fit can choose: the listed ones, and fewer cards when not even the smallest fits, such as with the bottom SPARQL pane open. */
const FIT_SIZES = [1, 2, 3, 4, ...SIZES];
/** Height kept below the hits for the pager, with its padding and border, in pixels. */
const PAGER_H = 56;
const LIST_ROWS = 8;
const SOURCE_LIMIT = 500;
const SUGGEST_LIMIT = 10;
const COVERAGE_SAMPLE = 1000;

export interface LuceneContext {
  endpoint?: string;
  lang: string;
  /** The endpoint's concept schemes, when the source pane has listed them. */
  schemes: () => SchemeSummary[];
  /** Opens the source pane, where the endpoint and the index names are chosen. */
  chooseSource: () => void;
}

/**
 * Makes the next `showLucene` read the indexes again, after the index names were changed in the
 * source pane.
 */
export function resetLucene() {
  page.endpoint = '';
}

interface Value { value: string; label?: string; kind: 'uri' | 'literal' }

/** A range field's lowest and highest values, and its histogram's bucket edges. */
interface Bounds { min: string; max: string; edges: (number | string)[]; unit?: DateUnit }

const page = {
  endpoint: '',
  config: undefined as ServiceConfig | undefined,
  /** Prefixes the indexes' configuration declares, for writing the SPARQL panes' IRIs as prefixed names. */
  prefixes: {} as Record<string, string>,
  configError: '',
  /** Selector of the instance index. */
  index: '',
  /** Selector of the reference index, when there is a second one. */
  reference: undefined as string | undefined,
  form: undefined as SearchForm | undefined,
  editing: false,
  text: '',
  start: 0,
  /** Hits per page, one of SIZES. */
  size: 10,
  /** The size chosen in the pager; undefined to fit the window. */
  chosenSize: undefined as number | undefined,
  /** Set when the fitted size should be worked out again at the next search. */
  refit: true,
  /** The last search's queries: hits first, then facet counts. */
  queries: [] as { label: string; title?: string; text: string }[],
  /** In the SPARQL scope: the deployment's search queries, and the ones the last search ran, by index and role, with their last arguments. */
  sparqlQueries: undefined as SparqlSearch | undefined,
  sparqlRuns: new Map<string, { params: Parameters; n: number }>(),
  /** In the SPARQL scope: the queries whose text is shown, by name. */
  sparqlOpen: new Set<string>(),
  /** The field the main search box searches instead of its usual fields, chosen beside it; empty for the usual fields. */
  searchIn: '',
  /** Sort field IRI; empty for relevance. */
  sort: '',
  order: 'asc' as 'asc' | 'desc',
  /** Typed text, ticked values and ranges, per field IRI. */
  typed: new Map<string, string>(),
  ticked: new Map<string, Set<string>>(),
  ranges: new Map<string, { from: string; to: string }>(),
  /** Paths ticked below the top of nested lists, per field IRI, each its values from the top down joined by PAIR. */
  paths: new Map<string, Set<string>>(),
  /**
   * Nodes of nested lists opened or closed by hand, per field IRI, keyed by the node's path (its
   * values from the list's level down, joined by PAIR). Other nodes open as the list's filter and
   * ticks need.
   */
  expanded: new Map<string, Map<string, boolean>>(),
  /** Facets opened or closed by hand, per field IRI or nested block; others follow the form's `collapsed`. */
  folded: new Map<string, boolean>(),
  /** Text typed into a term list's own filter, per field IRI. */
  listFilter: new Map<string, string>(),
  opened: new Set<string>(),
  counts: new Map<string, Map<string, number>>(),
  /** Typeahead suggestions open under one text box, with the one highlighted by the arrow keys. */
  suggest: undefined as { field: string; items: { value: string; label?: string }[]; active: number } | undefined,
  /** Histogram bucket edges per range field; null when the field cannot have one. */
  bounds: new Map<string, Bounds | null>(),
  /**
   * Cursor paging: the ?cursor of the last hit of each page shown, by page number, for the search
   * in `cursorKey`. `cursorPaging` is false once the endpoint has refused luc:query's `after`
   * argument, and the page then pages by offset.
   */
  cursors: new Map<number, string>(),
  cursorKey: '',
  cursorPaging: true,
  /** False once the endpoint has refused luc:facet's count mode; each selected list is then counted in a call of its own. */
  serverSideways: true,
  /** Histogram counts per range field, one per bucket. */
  histo: new Map<string, number[]>(),
  /** What each lookup's text resolved to in the reference index, per field IRI. */
  lookups: new Map<string, { text: string; values: Value[]; total: number }>(),
  hits: [] as Row[],
  /** Card property values for the hits on the page: entity, then predicate, then values. */
  cardValues: new Map<string, Map<string, Value[]>>(),
  /** How many of a sample of the instance index's entities have each predicate. */
  coverage: undefined as { sampled: number; counts: Map<string, number>; nodes: Map<string, { blanks: number; iris: number; iri: string }> } | undefined,
  /** The predicates whose linked nodes' predicates the card editor lists beneath them. */
  cardOpen: new Set<string>(),
  /** For each such predicate, the predicates of the nodes it reaches, with how many sampled entities reach each. */
  cardNext: new Map<string, Map<string, number> | 'loading'>(),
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
const SIZE_KEY = 'wrybill:lucene-page-size';
const QUERY_LAYOUT_KEY = 'wrybill:lucene-query-layout';
const QUERY_OPEN_KEY = 'wrybill:lucene-query-open';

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
  // The visitor's saved form, else the one the deployment ships for this endpoint and index.
  const stored = get(formKey());
  const shipped = stored ? undefined : shippedForm(page.endpoint, page.index);
  if (stored || shipped) { try { form = reconcileForm(formFromJsonLd(stored ? JSON.parse(stored) : shipped), ix); } catch { form = undefined; } }
  // Lists that read concept schemes with SPARQL now read them from the reference index.
  const migrated = form ? migrateSchemeSources(form, refIndex()) : undefined;
  if (migrated) form = migrated.form;
  // The roles come from the endpoint's settings, not from the saved form.
  page.form = { ...(form ?? defaultForm(ix)), index: page.index, refIndex: page.reference };
  if (stored && migrated?.moved.length) saveForm();
  page.lookups.clear();
  page.coverage = undefined;
  page.cardOpen.clear();
  page.cardNext.clear();
  page.cardValues.clear();
  page.bounds.clear();
  page.histo.clear();
  page.typed.clear(); page.ticked.clear(); page.ranges.clear(); page.listFilter.clear(); page.counts.clear();
  page.start = 0;
  page.sort = '';
  page.order = 'asc';
  page.searchIn = '';
  values.clear();
  // A reloaded or shared address brings its filters, order and page back.
  const s = readSearchParams(new URLSearchParams(location.search), ix.fields, PAIR);
  Object.assign(page, { ticked: s.ticked, paths: s.paths, ranges: s.ranges, typed: s.typed, sort: s.sort, order: s.order, searchIn: s.searchIn, start: s.page * page.size });
}

/** Writes the form's filters, order and page into the address, keeping its other parameters. */
function writeUrl() {
  const ix = currentIndex();
  if (!ix || new URLSearchParams(location.search).get('scope') !== 'lucene') return;
  const u = new URL(location.href);
  writeSearchParams(u.searchParams, { ticked: page.ticked, paths: page.paths, ranges: page.ranges, typed: page.typed, sort: page.sort, order: page.order, searchIn: page.searchIn, page: Math.floor(page.start / page.size) }, ix.fields, PAIR);
  if (u.href !== location.href) history.replaceState(null, '', u);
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
  try { page.prefixes = parseQuads(turtle, endpoint).prefixes ?? {}; } catch { page.prefixes = {}; }
  useIndexes(svc, rolesFor(endpoint) ?? GUESSES[0]);
  return '';
}

/**
 * Reads the instance and reference indexes' configuration with luc:config. Returns one error
 * message per index that failed; without the instance index, nothing is used.
 */
async function loadIndexes(endpoint: string, roles: Roles): Promise<string[]> {
  const r = runnerFor(endpoint);
  const named = [['Instance', roles.instance], ...(roles.reference ? [['Reference', roles.reference]] : [])] as const;
  const results = await Promise.all(named.map(async ([role, sel]) => {
    try {
      const quads = await constructCall(r, lucConfigQuery(sel));
      const ix = indexFromLucConfig(quads, sel);
      return ix ? { ix, prefixes: quads.prefixes } : { error: `${role} ${sel}: no index in the luc:config result` };
    } catch (e) {
      return { error: `${role} ${sel}: ${e instanceof SparqlError ? e.message : String(e)}` };
    }
  }));
  // The page has moved to another endpoint while this one answered.
  if (page.endpoint !== endpoint) return [];
  const found = results.flatMap(x => (x.ix ? [x.ix] : []));
  page.prefixes = Object.assign({}, ...results.map(x => x.prefixes ?? {}));
  if (found.some(ix => ix.id === roles.instance)) useIndexes({ name: '', queryEndpoints: [], indexes: found }, roles);
  return results.flatMap(x => (x.error ? [x.error] : []));
}

// ---------- values for term lists ----------

const runner = () => runnerFor(page.endpoint);

function pickLabel(labels: Binding[], lang: string): string | undefined {
  const tag = (l: Binding) => l['xml:lang'] ?? '';
  return (labels.find(l => tag(l) === lang) ?? labels.find(l => tag(l).split('-')[0] === lang) ?? labels.find(l => !tag(l)) ?? labels[0])?.value;
}

/** Fills in the label of each IRI value that has none, from the label cache. */
async function labelled(vs: Value[], lang: string): Promise<Value[]> {
  const want = [...new Set(vs.filter(v => v.kind === 'uri' && !v.label).map(v => v.value))];
  if (!want.length) return vs;
  const labels = await labelsFor(page.endpoint, want, lang);
  return vs.map(v => (v.label || v.kind !== 'uri' ? v : { ...v, label: labels.get(v.value) }));
}

/** Rows of ?value, and ?label when a form's own query returns one, grouped into values, keeping first-seen order. */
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
      const rows = await selectCall(runner(), facetQuery(page.index, '', '', [item.field]));
      return labelled(rows.filter(r => r.value).map(r => ({ value: r.value!.value, kind: r.value!.type === 'uri' ? 'uri' : 'literal' })), lang);
    }
    if (src.kind === 'schemes') return src.schemes.length ? labelled(valuesFrom(await selectCall(runner(), schemeValuesQuery(src.schemes, SOURCE_LIMIT)), lang), lang) : [];
    // A form's own query: text the user wrote, run as written.
    if (src.kind === 'query') return src.query.trim() ? labelled(valuesFrom(await runner().selectText(src.query), lang), lang) : [];
    if (!src.field) return [];
    return labelled(valuesFrom(await selectCall(runner(), refValuesQuery(refSelector(), src, typed, SOURCE_LIMIT)), lang), lang);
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
      p = selectCall(runner(), lookupQuery(refSelector(), scope, text, LOOKUP_LIMIT))
        .then(async rows => ({ values: await labelled(valuesFrom(rows, lang), lang), total: Number(rows[0]?.totalHits?.value ?? 0) }));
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
  const tree = item.control === 'terms' ? treeOf(item) : undefined;
  if (tree) {
    const paths = [...page.paths.get(f.iri) ?? []].map(k => k.split(PAIR));
    return { field: f.iri, control: 'tree', levels: tree.levels.slice(tree.levels.indexOf(f.iri)), values: [...page.ticked.get(f.iri) ?? []], paths };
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

/**
 * The form's facetable term lists and histograms, grouped into luc:facet calls (see facetGroups
 * in core). Where the endpoint counts sideways, the lists it counts sideways share one call
 * under the whole search, and a selected hierarchy or nested list is a call of its own;
 * otherwise every selected list is.
 */
function formFacetGroups(serverSideways: boolean): FacetGroup<FormItem>[] {
  const ix = currentIndex();
  if (!ix) return [];
  const lists: FacetList<FormItem>[] = [];
  for (const it of (page.form?.items ?? []).filter(it => !it.hidden && fieldOf(it.field)?.facetable)) {
    const tree = treeOf(it);
    // A tree list counts its hierarchy's dimension, which luc:facet does not count sideways.
    if (tree) lists.push({ item: it, field: it.field, request: tree.dimension, selected: !!(page.ticked.get(it.field)?.size || page.paths.get(it.field)?.size), sideways: false });
    else if (it.control === 'terms') lists.push({ item: it, field: it.field, request: it.field, selected: !!page.ticked.get(it.field)?.size, sideways: countedSideways(ix, it.field) });
    const b = it.control === 'range' ? page.bounds.get(it.field) : undefined;
    if (b) { const r = page.ranges.get(it.field); lists.push({ item: it, field: it.field, request: { field: it.field, ranges: b.edges }, selected: !!(r?.from || r?.to), sideways: countedSideways(ix, it.field) }); }
  }
  return facetGroups(lists, skip => cqlFilter(criteria(skip)), serverSideways);
}

/** What a facet group's query is shown as in the SPARQL panes, with a tooltip saying what it counts. */
function facetLabel(g: FacetGroup<FormItem>, serverSideways: boolean): { label: string; title: string } {
  const names = g.items.map(it => itemLabel(it, fieldOf(it.field)));
  if (g.own) return { label: `Sideways within "${names[0]}"`, title: `Counts for ${names[0]} under the search without its own selection` };
  if (serverSideways) return { label: `Facets: ${names.join(', ')}`, title: 'Counts under the whole search; luc:facet counts each selected list without its own selection' };
  return { label: `Shared: ${names.join(', ')}`, title: 'Counts under the whole search' };
}

/** Finds bucket edges for each shown range field that can have a histogram, once per index. */
async function loadBounds() {
  const want = (page.form?.items ?? []).filter(it => !it.hidden && it.control === 'range' && !page.bounds.has(it.field));
  await Promise.all(want.map(async it => {
    const f = fieldOf(it.field);
    if (!f || !f.facetable || !f.sortable || !f.paths.length) { page.bounds.set(it.field, null); return; }
    try {
      const rows = await selectCall(runner(), boundsQuery(page.index, f));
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

const childCache = new Map<string, Promise<Map<string, number>>>();

/**
 * Counts of the children of a node of a nested list, the node given by its `path` of values
 * down `levels` (the list's field first): the hierarchy's dimension drilled down with `=` on
 * each level of the path, under the rest of the search without the list's own selection. The
 * top level's are the list's own counts. IRIs are labelled from the label cache.
 */
function childrenOf(it: FormItem, dimension: string, levels: string[], path: string[], lang: string): Promise<Map<string, number>> {
  if (!path.length) return Promise.resolve(page.counts.get(dimension) ?? new Map());
  // luc:facet drills down on `=` only, one clause per level.
  const drill = path.map((v, i): Criterion => ({ field: levels[i], control: 'text', type: 'KEYWORD', text: v }));
  const spec = searchSpec();
  const filter = cqlFilter([...criteria(it.field), ...drill]);
  const key = JSON.stringify([page.index, page.text, spec, filter, dimension, lang]);
  let p = childCache.get(key);
  if (!p) {
    if (childCache.size > 500) childCache.clear();
    p = selectCall(runner(), facetQuery(page.index, page.text, filter, [dimension], 0, spec)).then(async rows => {
      // luc:facet returns values as literals; those that are IRIs are labelled.
      const want = [...new Set(rows.map(r => r.value?.value ?? '').filter(v => /^https?:/.test(v) && !valueLabels.has(v)))];
      if (want.length) for (const [iri, l] of await labelsFor(page.endpoint, want, lang)) valueLabels.set(iri, l);
      return new Map(rows.filter(r => r.value).map(r => [r.value!.value, Number(r.count?.value ?? 0)]));
    });
    p.catch(() => childCache.delete(key));
    childCache.set(key, p);
  }
  return p;
}

const sizeCache = new Map<string, Promise<number>>();

/** How many distinct values the levels below a nested list's own field hold under the search, from one luc:facet call. */
function belowSize(it: FormItem, levels: string[]): Promise<number> {
  if (!levels.length) return Promise.resolve(0);
  const spec = searchSpec();
  const filter = cqlFilter(criteria(it.field));
  const key = JSON.stringify([page.index, page.text, spec, filter, levels]);
  let p = sizeCache.get(key);
  if (!p) {
    if (sizeCache.size > 50) sizeCache.clear();
    p = selectCall(runner(), facetQuery(page.index, page.text, filter, levels, 0, spec)).then(rows => rows.filter(r => r.value && Number(r.count?.value ?? 0) > 0).length);
    p.catch(() => sizeCache.delete(key));
    sizeCache.set(key, p);
  }
  return p;
}

/** False once the page element shows another page. */
const alive = (el: HTMLElement) => !!el.querySelector('.lucene');

async function search(el: HTMLElement, ctx: LuceneContext) {
  if (!page.form) return;
  inflight?.abort();
  const ctl = inflight = new AbortController();
  writeUrl();
  page.busy = true;
  drawBar(el);
  const sort = page.sort ? { field: page.sort, order: page.order } : undefined;
  const t0 = performance.now();
  if (sparqlScope()) {
    page.sparqlRuns.clear();
    onSparqlSearchRun(run => {
      if (ctl.signal.aborted) return;
      const k = `${run.index}\u0000${run.role}`;
      page.sparqlRuns.set(k, { params: run.params, n: (page.sparqlRuns.get(k)?.n ?? 0) + 1 });
      queueDrawQuery(el);
    });
    if (!page.sparqlQueries) void sparqlSearchQueries()?.then(q => { page.sparqlQueries = q; queueDrawQuery(el); });
  }
  try {
    const r = runner();
    await Promise.all([resolveLookups(ctx.lang), loadBounds()]);
    if (ctl.signal.aborted) return;
    if (page.refit && page.chosenSize === undefined) setSize(fitSize(el, estimatedCardHeight()));
    const spec = searchSpec();
    const filter = cqlFilter(criteria());
    // A cursor names a place in one search's order, so another search starts from none.
    const cursorKey = JSON.stringify([page.index, spec, page.text, filter, sort, page.size]);
    if (cursorKey !== page.cursorKey) { page.cursors.clear(); page.cursorKey = cursorKey; }
    const pageNo = Math.floor(page.start / page.size);
    const hitsFor = (cursor: boolean) => {
      const plan = cursor ? cursorPlan(page.cursors, pageNo, page.size) : undefined;
      return hitsQuery({ index: page.index, fields: spec, text: page.text, filter, sort, limit: page.size, offset: plan?.offset ?? page.start, after: plan?.after, matches: page.form!.card?.matches });
    };
    let hitsCall = hitsFor(page.cursorPaging);
    // Separate requests: luc:facet never shares luc:query's search. With sideways counting on the
    // endpoint, one call counts every list it can; a hierarchy or nested list has its own.
    const facetsFor = (server: boolean) => {
      const groups = formFacetGroups(server);
      const calls = groups.map(g => facetQuery(page.index, page.text, g.filter, g.fields, 0, spec, server ? 'sideways' : undefined));
      return { calls, labels: calls.map((c, i) => ({ ...facetLabel(groups[i], server), text: callText(c) })) };
    };
    const facetSet = facetsFor(page.serverSideways);
    page.queries = [{ label: 'Hits', text: callText(hitsCall) }, ...facetSet.labels];
    drawQuery(el);
    // An endpoint whose luc:facet takes no count mode, from before sideways counting, refuses the
    // calls: count each selected list in its own call, as the page did before. A search that
    // fails both ways keeps the count mode.
    const facetsRun = Promise.all(facetSet.calls.map(c => selectCall(r, c, ctl.signal))).catch(async (e: unknown) => {
      if (!page.serverSideways || !(e instanceof SparqlError)) throw e;
      const alone = facetsFor(false);
      const rows = await Promise.all(alone.calls.map(c => selectCall(r, c, ctl.signal))).catch(() => { throw e; });
      page.serverSideways = false;
      page.queries = [page.queries[0], ...alone.labels];
      drawQuery(el);
      return rows;
    });
    // An endpoint whose luc:query has no `after` refuses the cursor-paged query: page by offset.
    // A search that fails both ways, such as one with a query-syntax error, keeps cursor paging.
    const hitsRun = selectCall(r, hitsCall, ctl.signal).catch(async (e: unknown) => {
      if (!page.cursorPaging || !(e instanceof SparqlError)) throw e;
      const byOffset = hitsFor(false);
      const rows = await selectCall(r, byOffset, ctl.signal).catch(() => { throw e; });
      page.cursorPaging = false;
      hitsCall = byOffset;
      page.queries[0] = { label: 'Hits', text: callText(hitsCall) };
      drawQuery(el);
      return rows;
    });
    const [hits, facets] = await Promise.all([hitsRun, facetsRun]);
    const last = hits.reduce<Row | undefined>((a, h) => (h.cursor && (!a || Number(h.rank?.value) > Number(a.rank?.value)) ? h : a), undefined);
    if (last?.cursor) page.cursors.set(pageNo, last.cursor.value);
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
  // Labels for the hits and their types, from the label cache.
  const entities = page.hits.filter(h => h.entity?.type === 'uri').map(h => h.entity!.value);
  const types = page.hits.filter(h => h.type?.type === 'uri').map(h => h.type!.value);
  const want = [...new Set([...entities, ...types])].filter(i => !valueLabels.has(i));
  if (want.length) for (const [iri, l] of await labelsFor(page.endpoint, want, ctx.lang)) valueLabels.set(iri, l);
  drawBar(el);
  drawResults(el, ctx);
  void drawForm(el, ctx);
  // The estimate is checked against the cards as drawn, once per refit.
  if (page.refit && page.chosenSize === undefined && !page.editing && el.querySelector('.hits > .hit')) {
    page.refit = false;
    const before = page.size;
    setSize(fitSize(el));
    if (page.size !== before) void search(el, ctx);
  }
}

// ---------- page size ----------

/** Sets the page size and moves the start to the page that holds the first hit shown. */
function setSize(n: number) {
  page.size = n;
  page.start = Math.floor(page.start / n) * n;
}

/** A card's height before any are drawn: label, types, and a line per card property. */
function estimatedCardHeight(): number {
  const card = page.form?.card;
  return 66 + (card?.properties.length ? 4 + 20 * card.properties.length : 0) + (card?.matches ? 26 : 0);
}

/**
 * The largest of SIZES whose cards fit between the top of the results and the bottom of the
 * window, leaving room for the pager. Cards are taken as `cardHeight` tall, or else as tall as
 * the drawn ones on average. The smallest size when none fits. On a narrow window, 10.
 */
function fitSize(el: HTMLElement, cardHeight?: number): number {
  // A phone fits a card or two below the form's header; there, the page scrolls instead.
  if (matchMedia('(max-width: 760px)').matches) return SIZES[1];
  const results = el.querySelector<HTMLElement>('.s-results');
  const drawn = [...el.querySelectorAll<HTMLElement>('.hits > .hit')];
  const h = cardHeight ?? (drawn.length ? drawn.reduce((a, x) => a + x.getBoundingClientRect().height, 0) / drawn.length : estimatedCardHeight());
  if (!results || h <= 0) return page.size;
  const room = resultsRoom(el, results) - PAGER_H;
  return FIT_SIZES.filter(n => n * h <= room).at(-1) ?? FIT_SIZES[0];
}

/**
 * The height of the bottom SPARQL pane with its tab: the pane when open, else the tab alone.
 * The page element gives up that much at its bottom, as it gives up a drawer's width at a side,
 * so nothing it shows is covered and it scrolls only when its own content is taller.
 */
function bottomPaneHeight(el: HTMLElement): number {
  const pane = el.querySelector<HTMLElement>('.q-bottom');
  if (!pane) return 0;
  const tab = pane.querySelector<HTMLElement>('.q-tab')?.offsetHeight ?? 0;
  return pane.classList.contains('open') ? pane.offsetHeight + tab : tab;
}

/**
 * The element that scrolls the page: the nearest ancestor that scrolls its overflow, else the
 * document. The page element itself grows with its content, so its own height is no measure of
 * what is visible: the filters column is often taller than the window.
 */
function scroller(el: HTMLElement): HTMLElement | undefined {
  for (let e: HTMLElement | null = el; e && e !== document.body; e = e.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(e).overflowY)) return e;
  }
  return undefined;
}

/** The height from the top of the results to the bottom of the visible page, with the page scrolled to the top. */
function resultsRoom(el: HTMLElement, results: HTMLElement): number {
  const box = scroller(el);
  // The results' top is measured from the top of the scrolled content.
  if (!box) return innerHeight - (results.getBoundingClientRect().top + scrollY);
  const top = results.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  return box.clientHeight - top;
}

/**
 * Keeps the pager at the bottom of the visible page: the results fill the room down to it, so a
 * short page does not lift it, and it sticks above the bottom SPARQL pane when the page scrolls.
 */
function anchorPager(el: HTMLElement) {
  el.style.marginBottom = bottomPaneHeight(el) ? `${bottomPaneHeight(el)}px` : '';
  const results = el.querySelector<HTMLElement>('.s-results');
  if (!results) return;
  // Less the padding under the page's content and under the results panel's, so a page that fits does not scroll.
  const doc = el.querySelector<HTMLElement>('.lucene');
  const panel = results.closest<HTMLElement>('.s-main');
  const px = (e: HTMLElement | null | undefined, ...props: ('paddingBottom' | 'borderBottomWidth')[]) => (e ? props.reduce((n, k) => n + (parseFloat(getComputedStyle(e)[k]) || 0), 0) : 0);
  const below = px(doc, 'paddingBottom') + px(panel, 'paddingBottom', 'borderBottomWidth');
  results.style.minHeight = `${Math.max(0, resultsRoom(el, results) - below)}px`;
}

/** Page numbers for the pager: the first, the last, and two either side of the current one, with gaps as null. */
function pageNumbers(current: number, count: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let p = 0; p < count; p++) {
    if (p === 0 || p === count - 1 || Math.abs(p - current) <= 2) out.push(p);
    else if (out.at(-1) !== null) out.push(null);
  }
  return out;
}

// ---------- query panel ----------

/**
 * Where the last search's SPARQL is shown: in two drawers that slide out from the window's
 * edges and narrow the page between them, the facet count queries on the left and the hits
 * query on the right; or in a pane across the bottom, the hits query first.
 */
type QueryLayout = 'off' | 'sides' | 'bottom';
type QueryPane = 'facets' | 'hits' | 'bottom';
/** True when the calls are answered in the page, where no SPARQL runs for them. */
const inPage = () => !!searchVia(page.endpoint);
/** True when the calls are answered by SPARQL in the page, which lists every query it can run. */
const sparqlScope = () => searchVia(page.endpoint) === IN_PAGE_SPARQL;

function queryLayout(): QueryLayout {
  if (inPage() && !sparqlScope()) return 'off';
  const v = get(QUERY_LAYOUT_KEY);
  return v === 'off' || v === 'sides' || v === 'bottom' ? v : 'sides';
}
function queryOpen(pane: QueryPane): boolean {
  try {
    const v = (JSON.parse(get(QUERY_OPEN_KEY) ?? '{}') as Partial<Record<QueryPane, boolean>>)[pane];
    return v ?? pane === 'bottom';
  } catch { return pane === 'bottom'; }
}
function setQueryOpen(pane: QueryPane, open: boolean) {
  let v: Partial<Record<QueryPane, boolean>> = {};
  try { v = JSON.parse(get(QUERY_OPEN_KEY) ?? '{}'); } catch { /* unreadable: start again */ }
  put(QUERY_OPEN_KEY, JSON.stringify({ ...v, [pane]: open }));
}

/** The jena-facet field namespace: every index field IRI is in it. */
const FIELD_NS = 'urn:jena:lucene:field#';

/**
 * Prefixes for the SPARQL panes: the ones the indexes' configuration declares, then the
 * well-known ones, luc: and field:. A namespace keeps the first name it is given.
 */
function queryPrefixes(): Record<string, string> {
  const out: Record<string, string> = {};
  const seen = new Set<string>();
  for (const [p, ns] of [...Object.entries(page.prefixes), ...Object.entries(wellKnownPrefixes()), ['luc', IDX], ['field', FIELD_NS]]) {
    if (seen.has(ns) || p in out) continue;
    out[p] = ns;
    seen.add(ns);
  }
  return out;
}

let drawQueued = false;
/** Draws the query panel once the queries that are running now have all been heard of. */
function queueDrawQuery(el: HTMLElement) {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; if (alive(el)) drawQuery(el); });
}

/** A query of the SPARQL scope, by name: its text and the arguments of its last run in this search. */
const sparqlItems = new Map<string, { text: string; params?: Parameters }>();

/**
 * The SPARQL scope's queries: every query of the deployment's SPARQL search, the current
 * index's first, each by its name in a query library (searchQueryName). The ones the last
 * search ran are marked, with how often and their last arguments.
 */
function sparqlList(): SafeHtml {
  const qs = page.sparqlQueries;
  if (!qs) return html`<p class="meta">Loading</p>`;
  const prefixes = queryPrefixes();
  const all = [page.index, ...Object.keys(qs).filter(i => i !== page.index)].filter(i => qs[i]).flatMap(index =>
    Object.entries(qs[index].queries).map(([role, text]) => ({ name: searchQueryName(index, role), text, run: page.sparqlRuns.get(`${index}\u0000${role}`) })));
  sparqlItems.clear();
  for (const q of all) sparqlItems.set(q.name, { text: q.text, params: q.run?.params });
  return html`<p class="eyebrow q-count">${`${all.filter(q => q.run).length} of ${all.length} ran`}</p>
    ${all.map(q => html`<details class="${`q-sq${q.run ? ' q-ran' : ''}`}" data-sq="${q.name}"${page.sparqlOpen.has(q.name) && html` open`}>
      <summary><span class="mono">${q.name}</span>${q.run && html`<span class="q-n" title="Times the last search ran it">${q.run.n > 1 ? `ran ×${q.run.n}` : 'ran'}</span>`}</summary>
      <div class="q-head"><span class="spacer"></span>
        <button class="btn sm" type="button" data-copy-sq="${q.name}" title="The template, with its VALUES slots">Copy</button>
        ${q.run && html`<button class="btn sm" type="button" data-copy-sq="${q.name}" data-with="1" title="The query as it last ran, with these arguments">Copy as run</button>`}
        <a class="btn sm" data-sqlib-sq="${q.name}" hidden target="_blank" rel="noopener" title="This query in sqlib, with the arguments of its last run">Open in sqlib <svg class="i sm" aria-hidden="true"><use href="#i-open"/></svg></a>
      </div>
      <pre class="sq">${highlightQuery(q.text, prefixes)}</pre>
      ${q.run && html`<div class="sp-args"><span class="eyebrow">Arguments</span>${unsafe(argTables(q.run.params, prefixes))}</div>`}
    </details>`)}`;
}

/** Points each shown query's Open in sqlib link at the query with its last arguments. */
function linkSparqlItems(panel: HTMLElement) {
  for (const a of panel.querySelectorAll<HTMLAnchorElement>('details[open] [data-sqlib-sq][hidden]')) {
    const name = a.dataset.sqlibSq!, item = sparqlItems.get(name);
    if (item) void sqlibHref({ name, text: item.text, params: item.params }).then(href => { if (href) { a.href = href; a.hidden = false; } });
  }
}

/** Draws the SPARQL scope's queries into the left drawer or the bottom pane, keeping where each list was scrolled to. */
function drawSparqlList(el: HTMLElement, panel: HTMLElement, layout: QueryLayout) {
  const scrolled = panel.querySelector<HTMLElement>('.q-body, .q-half')?.scrollTop ?? 0;
  if (!panel.dataset.sqToggle) {
    panel.dataset.sqToggle = '1';
    panel.addEventListener('toggle', e => {
      const d = e.target as HTMLDetailsElement;
      if (!d.dataset?.sq) return;
      if (d.open) page.sparqlOpen.add(d.dataset.sq); else page.sparqlOpen.delete(d.dataset.sq);
      linkSparqlItems(panel);
    }, true);
  }
  if (layout === 'bottom') {
    const open = queryOpen('bottom');
    panel.className = open ? 'l-query q-bottom open' : 'l-query q-bottom';
    panel.innerHTML = String(html`
      <button class="q-tab" type="button" data-query-open="bottom" aria-expanded="${String(open)}">SPARQL</button>
      ${open && html`<div class="q-halves"><section class="q-half q-sql" aria-label="SPARQL">${sparqlList()}</section></div>`}`);
  } else {
    const open = queryOpen('facets');
    panel.className = 'l-query q-sides';
    panel.innerHTML = String(html`<section class="${`q-drawer q-facets${open ? ' open' : ''}`}" aria-label="SPARQL">
      <button class="q-tab" type="button" data-query-open="facets" aria-expanded="${String(open)}">SPARQL</button>
      <div class="q-body q-sql">${sparqlList()}</div>
    </section>`);
  }
  const list = panel.querySelector<HTMLElement>('.q-body, .q-half');
  if (list) list.scrollTop = scrolled;
  linkSparqlItems(panel);
  anchorPager(el);
}

/** Draws the last search's queries into the drawers or the bottom pane (see queryLayout). */
function drawQuery(el: HTMLElement) {
  const panel = el.querySelector<HTMLElement>('.l-query');
  const layout = queryLayout();
  if (!panel) { anchorPager(el); return; }
  if (sparqlScope()) { drawSparqlList(el, panel, layout); return; }
  const items = page.queries.map((q, i) => ({ ...q, i }));
  const hits = items.slice(0, 1), facets = items.slice(1);
  const list = (qs: typeof items) => (qs.length ? qs.map(q => html`<div class="q-item">
      <div class="q-head"><span class="eyebrow" title="${q.title ?? ''}">${q.label}</span><span class="spacer"></span><button class="btn sm" type="button" data-copy-query="${q.i}">Copy</button></div>
      <pre class="sq">${highlightQuery(q.text, queryPrefixes())}</pre>
    </div>`) : html`<p class="meta">None</p>`);
  if (layout === 'bottom') {
    const open = queryOpen('bottom');
    panel.className = open ? 'l-query q-bottom open' : 'l-query q-bottom';
    panel.innerHTML = String(html`
      <button class="q-tab" type="button" data-query-open="bottom" aria-expanded="${String(open)}">SPARQL</button>
      ${open && html`<div class="q-halves">
        <section class="q-half" aria-label="Search SPARQL">${list(hits)}</section>
        <section class="q-half" aria-label="Facet SPARQL">${list(facets)}</section>
      </div>`}`);
    anchorPager(el);
    return;
  }
  const drawer = (pane: 'facets' | 'hits', label: string, qs: typeof items) => {
    const open = queryOpen(pane);
    return html`<section class="${`q-drawer q-${pane}${open ? ' open' : ''}`}" aria-label="${label}">
      <button class="q-tab" type="button" data-query-open="${pane}" aria-expanded="${String(open)}">${label}</button>
      <div class="q-body">${list(qs)}</div>
    </section>`;
  };
  panel.className = 'l-query q-sides';
  panel.innerHTML = String(html`${drawer('facets', 'Facet SPARQL', facets)}${drawer('hits', 'Search SPARQL', hits)}`);
  anchorPager(el);
}

/** After a SPARQL pane opens, closes or moves, the room for cards has changed: fit the page size to it again. */
function refitAfterLayout(el: HTMLElement, ctx: LuceneContext) {
  if (page.chosenSize !== undefined) return;
  page.refit = true;
  void search(el, ctx);
}

/** Puts the SPARQL drawers or pane in place for the chosen layout, or removes them. */
function placeQuery(el: HTMLElement) {
  el.querySelector('.lucene')?.classList.toggle('q-room', queryLayout() === 'sides');
  el.querySelector('.l-query')?.remove();
  if (queryLayout() !== 'off') el.querySelector('.s-body')?.insertAdjacentHTML('afterend', '<div class="l-query" aria-label="SPARQL"></div>');
  drawQuery(el);
}

// ---------- cards ----------

/** Reads the card properties' values for the hits on the page, into page.cardValues. */
async function loadCardValues(lang: string) {
  page.cardValues.clear();
  const props = page.form?.card?.properties ?? [];
  const entities = [...new Set(page.hits.filter(h => h.entity?.type === 'uri').map(h => h.entity!.value))];
  if (!props.length || !entities.length) return;
  const single = props.filter(p => !p.includes(' '));
  const paths = props.filter(p => p.includes(' ')).map(p => p.split(' ') as [string, string]);
  let rows: Row[];
  try {
    const [one, two] = await Promise.all([
      single.length ? selectCall(runner(), cardValuesQuery(entities, single)) : Promise.resolve([] as Row[]),
      paths.length ? selectCall(runner(), cardPathValuesQuery(entities, paths)) : Promise.resolve([] as Row[]),
    ]);
    // A path's values are keyed by its two IRIs, as the card's properties name it.
    rows = [...one, ...two.map(r => ({ ...r, p: { type: 'uri' as const, value: `${r.p1?.value} ${r.p2?.value}` } }))];
  } catch {
    return;
  }
  const grouped = new Map<string, Map<string, Row[]>>();
  for (const r of rows) {
    if (!r.entity || !r.p || !r.o) continue;
    const byP = grouped.get(r.entity.value) ?? new Map<string, Row[]>();
    byP.set(r.p.value, [...byP.get(r.p.value) ?? [], { value: r.o }]);
    grouped.set(r.entity.value, byP);
  }
  for (const [entity, byP] of grouped) page.cardValues.set(entity, new Map([...byP].map(([p, rs]) => [p, valuesFrom(rs, lang)])));
  // Labels for the properties and for the IRI values, from the label cache.
  const iris = rows.filter(r => r.o?.type === 'uri').map(r => r.o!.value);
  const want = [...new Set([...props.flatMap(p => p.split(' ')), ...iris])].filter(i => !valueLabels.has(i));
  if (want.length) for (const [iri, l] of await labelsFor(page.endpoint, want, lang)) valueLabels.set(iri, l);
}

async function loadCoverage(el: HTMLElement, ctx: LuceneContext) {
  if (page.coverage) return;
  let rows: Row[];
  try {
    rows = await selectCall(runner(), coverageNodesQuery(page.index, COVERAGE_SAMPLE));
  } catch (e) {
    page.error = e instanceof SparqlError ? e.message : String(e);
    return;
  }
  const counts = new Map(rows.filter(r => r.p?.type === 'uri').map(r => [r.p!.value, Number(r.n?.value ?? 0)]));
  const nodes = new Map(rows.filter(r => r.p?.type === 'uri').map(r => [r.p!.value, { blanks: Number(r.blanks?.value ?? 0), iris: Number(r.iris?.value ?? 0), iri: r.iri?.value ?? '' }]));
  page.coverage = { sampled: Math.min(COVERAGE_SAMPLE, Number(rows[0]?.total?.value ?? 0)), counts, nodes };
  const samples = [...nodes.values()].map(n => n.iri).filter(Boolean);
  const want = [...counts.keys(), ...samples].filter(p => !valueLabels.has(p));
  if (want.length) for (const [iri, l] of await labelsFor(page.endpoint, want, ctx.lang)) valueLabels.set(iri, l);
  // A predicate whose values are blank nodes, or IRIs with no label, such as geometries, has nothing to show on a card itself: its nodes' predicates are listed beneath it.
  for (const [p, n] of nodes) if (p !== RDF_TYPE && (n.blanks > 0 || (n.iris > 0 && n.iri && !valueLabels.has(n.iri)))) openCardPath(p, el, ctx);
  if (page.editing && alive(el)) drawResults(el, ctx);
}

/** Lists the predicates of the nodes `p` reaches under it in the card editor, loading them once. */
function openCardPath(p: string, el: HTMLElement, ctx: LuceneContext) {
  page.cardOpen.add(p);
  if (page.cardNext.has(p)) return;
  page.cardNext.set(p, 'loading');
  void selectCall(runner(), coverageNextQuery(page.index, COVERAGE_SAMPLE, p)).then(async rows => {
    const next = new Map(rows.filter(r => r.p2?.type === 'uri').map(r => [r.p2!.value, Number(r.n?.value ?? 0)]));
    page.cardNext.set(p, next);
    const want = [...next.keys()].filter(x => !valueLabels.has(x));
    if (want.length) for (const [iri, l] of await labelsFor(page.endpoint, want, ctx.lang)) valueLabels.set(iri, l);
    if (page.editing && alive(el)) drawResults(el, ctx);
  }, () => { page.cardNext.set(p, new Map()); });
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
      page.stats.set(sel, parseLucStats(await constructCall(runner(), lucStatsQuery(sel))) ?? null);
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
            return html`<tr><td title="${iri}">${iriText(iri)}</td><td></td>${cell(fs.documents)}${cell(fs.terms)}${cell(fs.tokens ?? fs.points)}</tr>`;
          })}
        </tbody>
      </table>
    </section>`;
  })}`;
}

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
/** An IRI as text: its prefixed name where a prefix fits, else the whole IRI. Never a cut-off end of it. */
const iriText = (iri: string) => { for (const [p, ns] of Object.entries(queryPrefixes())) if (iri.startsWith(ns) && /^[\w.-]*$/.test(iri.slice(ns.length))) return `${p}:${iri.slice(ns.length)}`; return iri; };
const predicateLabel = (p: string) => valueLabels.get(p) ?? iriText(p);
/** A card property's name: a predicate's, or a two-step path's in SPARQL path syntax, such as hasGeometry / asWKT. */
const cardPropLabel = (key: string) => key.split(' ').map(predicateLabel).join(' / ');

/** The card editor: which predicates cards show, in what order, and whether matches are shown. */
function cardEditor(): SafeHtml {
  const card = page.form!.card ?? { properties: [], matches: false };
  const cov = page.coverage;
  const pct = (p: string) => (cov && cov.sampled ? Math.round(((cov.counts.get(p) ?? 0) / cov.sampled) * 100) : undefined);
  // Chosen predicates first, in card order; then the rest, most widely used first.
  const rest = [...cov?.counts.keys() ?? []].filter(p => !card.properties.includes(p) && p !== RDF_TYPE)
    .sort((a, b) => (cov!.counts.get(b) ?? 0) - (cov!.counts.get(a) ?? 0) || predicateLabel(a).localeCompare(predicateLabel(b)));
  const nodeValued = (p: string) => { const x = cov?.nodes.get(p); return !!x && p !== RDF_TYPE && x.blanks + x.iris > 0; };
  // Beneath an open predicate, the predicates of the nodes it reaches, as two-step paths not already on the card.
  const beneath = (p: string) => {
    if (!page.cardOpen.has(p)) return '';
    const next = page.cardNext.get(p);
    if (!next || next === 'loading') return html`<li class="c-prop c-sub"><span class="meta">Loading…</span></li>`;
    const subs = [...next.keys()].filter(p2 => !card.properties.includes(`${p} ${p2}`) && p2 !== RDF_TYPE)
      .sort((a, b) => (next.get(b) ?? 0) - (next.get(a) ?? 0) || predicateLabel(a).localeCompare(predicateLabel(b)));
    return subs.map(p2 => {
      const n = cov && cov.sampled ? Math.round(((next.get(p2) ?? 0) / cov.sampled) * 100) : undefined;
      return html`<li class="c-prop c-sub">
        <label class="facet-row"><input type="checkbox" data-card-prop="${`${p} ${p2}`}"><span class="facet-label" title="${`${p}\n${p2}`}"><span class="muted">/ </span>${predicateLabel(p2)}</span></label>
        <span class="c-cov" title="${cov ? `Of ${cov.sampled} sampled entities` : ''}"><i style="${`width:${n ?? 0}%`}"></i></span>
        <span class="facet-n">${n === undefined ? '' : `${n}%`}</span><span class="c-move"></span>
      </li>`;
    });
  };
  const row = (p: string, i: number) => {
    const on = card.properties.includes(p), n = p.includes(' ') ? undefined : pct(p);
    const open = page.cardOpen.has(p);
    return html`<li class="${on ? 'c-prop on' : 'c-prop'}">
      <label class="facet-row">${i < 0 && nodeValued(p) && html`<button type="button" class="t-toggle" data-card-open="${p}" aria-expanded="${open}" aria-label="${`${predicateLabel(p)}: the linked nodes' properties`}">${open ? '▾' : '▸'}</button>`}<input type="checkbox" data-card-prop="${p}"${on && html` checked`}><span class="facet-label" title="${p.split(' ').join('\n')}">${cardPropLabel(p)}</span></label>
      <span class="c-cov" title="${cov ? `Of ${cov.sampled} sampled entities` : ''}"><i style="${`width:${n ?? 0}%`}"></i></span>
      <span class="facet-n">${n === undefined ? '' : `${n}%`}</span>
      <span class="c-move">${on && html`<button class="btn icon" type="button" data-card-move="${i}" data-by="-1" aria-label="Move up"${i === 0 && html` disabled`}>↑</button>
      <button class="btn icon" type="button" data-card-move="${i}" data-by="1" aria-label="Move down"${i === card.properties.length - 1 && html` disabled`}>↓</button>`}</span>
    </li>`;
  };
  return html`<section class="card-editor" aria-label="Result card">
    <div class="c-head"><span class="eyebrow">Card</span><span class="spacer"></span>
      <label class="facet-row"><input type="checkbox" data-card-matches${card.matches && html` checked`}><span title="Fields the search text matched, from luc:match">Matches</span></label>${docLink('lucene.match', 'luc:match')}
    </div>
    ${cov ? html`<ol class="c-props">${card.properties.map(row)}${rest.map(p => html`${row(p, -1)}${beneath(p)}`)}</ol>` : html`<p class="meta">Loading…</p>`}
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
    rows = await selectCall(runner(), suggestQuery({ index: page.index, fields: searchSpec(), field: f, typed, text: page.text, filter: cqlFilter(criteria(f.iri)), limit: SUGGEST_LIMIT }));
  } catch {
    return;
  }
  if (seq !== suggestSeq || !alive(el)) return;
  const t = typed.trim().toLowerCase();
  // Values read through the field's paths include ones that did not match; keep those that do.
  const starts = (v: string) => (f.prefix === 'word' ? v.toLowerCase().split(/[^\p{L}\p{N}]+/u).some(w => w.startsWith(t)) || v.toLowerCase().startsWith(t) : v.toLowerCase().startsWith(t));
  const kept: { value: string; entity?: string }[] = [];
  for (const r of rows) {
    const v = r.value?.value;
    if (!v || !starts(v) || kept.some(i => i.value === v)) continue;
    kept.push({ value: v, entity: r.entity?.type === 'uri' ? r.entity.value : undefined });
  }
  const labels = await labelsFor(page.endpoint, [...new Set(kept.flatMap(i => (i.entity ? [i.entity] : [])))], ctx.lang);
  if (seq !== suggestSeq || !alive(el)) return;
  const items = kept.map(i => ({ value: i.value, label: i.entity ? labels.get(i.entity) : undefined }));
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
const valueLabel = (v: Value) => v.label ?? valueLabels.get(v.value) ?? (v.kind === 'uri' ? iriText(v.value) : v.value);

/** Redraws part of the page, keeping focus and caret in whichever input had them. */
function keepFocus(el: HTMLElement, draw: () => void) {
  const a = document.activeElement as HTMLInputElement | null;
  const target = a && a !== document.body && el.contains(a) ? focusSelector(a) : undefined;
  const sel = target && 'selectionStart' in a! ? [a!.selectionStart, a!.selectionEnd] : undefined;
  draw();
  if (!target) return;
  const b = el.querySelector<HTMLInputElement>(target);
  if (!b || b === document.activeElement) return;
  b.focus();
  if (sel && b.setSelectionRange && sel[0] !== null) try { b.setSelectionRange(sel[0], sel[1]); } catch { /* not a text input */ }
}

/**
 * A selector that finds the same control after a redraw: by its data-key, else by its tag, its
 * data attributes, and for a checkbox its value, which is how a term's checkbox or a parent's
 * expand button is told from the others.
 */
function focusSelector(a: HTMLElement): string | undefined {
  if (a.dataset.key) return `[data-key="${CSS.escape(a.dataset.key)}"]`;
  const choice = a instanceof HTMLInputElement && (a.type === 'checkbox' || a.type === 'radio');
  // data-goto changes with the page shown; the pager's buttons are found by data-pg instead.
  const attrs = [...a.attributes].filter(x => (x.name.startsWith('data-') && x.name !== 'data-goto') || (x.name === 'value' && choice));
  if (!attrs.some(x => x.name.startsWith('data-'))) return undefined;
  return a.tagName.toLowerCase() + attrs.map(x => `[${x.name}="${CSS.escape(x.value)}"]`).join('');
}

function drawBar(el: HTMLElement) {
  const bar = el.querySelector<HTMLElement>('.s-bar');
  if (!bar || !page.form) return;
  const ix = currentIndex();
  const sortable = ix?.fields.filter(f => f.sortable) ?? [];
  keepFocus(el, () => {
    bar.innerHTML = String(html`
      <span class="ib-dot" aria-hidden="true"></span><h2>Results</h2>
      <span class="${page.busy ? 'meta busy' : 'meta'}" aria-live="polite" aria-busy="${String(page.busy)}" title="${`luc:query on ${page.index}`}">${page.busy && !page.ms ? 'Searching…' : `${page.total.toLocaleString('en')} ${page.total === 1 ? 'hit' : 'hits'}${!page.busy && page.ms > 0 ? ` · ${(page.ms / 1000).toFixed(2)} s` : ''}`}</span>
      <button class="btn sm s-filters" type="button" data-tray="open" aria-expanded="${String(trayOpen(el))}" aria-controls="l-facets">${page.editing ? 'Form' : 'Filters'}</button>
      <span class="spacer"></span>
      ${sortable.length > 0 && html`<select aria-label="Sort by" data-key="sort" data-sort>
        <option value="">Relevance</option>
        ${sortable.map(f => html`<option value="${f.iri}"${page.sort === f.iri && html` selected`}>${itemLabel({ field: f.iri, control: 'text' }, f)}</option>`)}
      </select>`}
      ${page.sort && html`<select aria-label="Direction" data-key="order" data-order>
        <option value="asc"${page.order === 'asc' && html` selected`}>Ascending</option>
        <option value="desc"${page.order === 'desc' && html` selected`}>Descending</option>
      </select>`}
      ${sortable.length > 0 && docLink('lucene.sort', 'Sort specs')}`);
  });
}

function drawResults(el: HTMLElement, ctx: LuceneContext) {
  // No term is marked in a title or a matched value: a match in the browser's text would not be
  // what Lucene's analyzers matched. luc:match's ?snippet is where Lucene's highlights will come.
  const results = el.querySelector<HTMLElement>('.s-results');
  if (!results) return;
  if (page.error) { results.innerHTML = String(html`<p class="empty error">${page.error}</p>`); return; }
  const by = new Map<string, { score: number; types: Set<string>; matches: Map<string, Set<string>> }>();
  for (const r of page.hits) {
    if (r.entity?.type !== 'uri') continue;
    let h = by.get(r.entity.value);
    if (!h) by.set(r.entity.value, (h = { score: Number(r.score?.value ?? 0), types: new Set(), matches: new Map() }));
    if (r.type?.type === 'uri') h.types.add(r.type.value);
    if (r.matchField) {
      const vs = h.matches.get(r.matchField.value) ?? new Set<string>();
      if (r.matchValue) vs.add(r.matchValue.value);
      h.matches.set(r.matchField.value, vs);
    }
  }
  const card = page.form?.card;
  const fieldName = (iri: string) => { const f = fieldOf(iri); return f ? itemLabel({ field: iri, control: 'text' }, f) : iriText(iri); };
  const top = Math.max(1e-9, ...[...by.values()].map(h => h.score));
  keepFocus(el, () => { results.innerHTML = String(html`
    ${page.editing && cardEditor()}
    ${by.size ? html`<ol class="hits" start="${page.start + 1}">${[...by].map(([id, h]) => {
      const label = valueLabels.get(id);
      return html`<li class="hit">
        <div class="hit-head">
          <a class="${label ? 'hit-label' : 'hit-label iri'}" href="${resourceHref(id)}" data-nav${!page.sort && html` title="${`Score ${h.score.toFixed(2)}, ${Math.round((h.score / top) * 100)}% of the top hit`}"`}>${label ?? id}</a>
          ${h.types.size > 0 && html`<span class="hit-types">${[...h.types].map(t => html`<span class="tag" title="${t}">${valueLabels.get(t) ?? t.replace(/^.*[#/]/, '')}</span>`)}</span>`}
        </div>
        ${card && card.properties.length > 0 && cardProps(page.cardValues.get(id), card.properties)}
        ${card?.matches && h.matches.size > 0 && html`<div class="hit-matches"><div class="m-head"><span title="Fields the search text matched, from luc:match">Matches</span>${docLink('lucene.match', 'luc:match')}</div><dl class="hit-props m-list">${[...h.matches].map(([f, vs]) => html`<div><dt title="${f}">${fieldName(f)}</dt><dd>${vs.size ? [...vs].join(' · ') : fieldOf(f)?.stored === false && html`<span class="tag m-unstored" title="idx:stored false: Lucene searches this field and keeps no copy of its value, so luc:match names the field alone.">not stored</span>`}</dd></div>`)}</dl></div>`}
      </li>`;
    })}</ol>` : html`<p class="empty">No hits</p>`}
    ${page.total > 0 && pager()}`); });
  anchorPager(el);
}

/** Page links and the page size choice under the results. */
function pager(): SafeHtml {
  const count = Math.ceil(page.total / page.size), current = Math.floor(page.start / page.size);
  return html`<nav class="pager" aria-label="Pages">
    <span class="range">${`${page.start + 1}–${Math.min(page.start + page.size, page.total)} of ${page.total}`}</span>
    ${count > 1 && html`
      <button class="btn sm" type="button" data-goto="${current - 1}" data-pg="prev"${current === 0 && html` disabled`}>Previous</button>
      ${pageNumbers(current, count).map(p => (p === null ? html`<span class="gap" aria-hidden="true">…</span>`
        : html`<button class="${p === current ? 'btn sm primary' : 'btn sm'}" type="button" data-goto="${p}" data-pg="${p}"${p === current && html` aria-current="page"`}>${p + 1}</button>`))}
      <button class="btn sm" type="button" data-goto="${current + 1}" data-pg="next"${current === count - 1 && html` disabled`}>Next</button>`}
    <select class="p-size" aria-label="Hits per page" title="Hits per page" data-key="size" data-size>
      <option value=""${page.chosenSize === undefined && html` selected`}>${`Fit (${page.size})`}</option>
      ${SIZES.map(n => html`<option value="${n}"${page.chosenSize === n && html` selected`}>${n}</option>`)}
    </select>
    ${docLink('lucene.paging', 'Paging')}
  </nav>`;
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
  return html`<dl class="hit-props">${shown.map(p => html`<div><dt title="${p.split(' ').join('\n')}">${cardPropLabel(p)}</dt><dd>${values!.get(p)!.map((v, i) => html`${i > 0 && ', '}${v.kind === 'uri'
    ? html`<a href="${resourceHref(v.value)}" data-nav title="${v.value}">${v.label ?? valueLabels.get(v.value) ?? iriText(v.value)}</a>`
    : v.label ?? v.value}`)}</dd></div>`)}</dl>`;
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
  // A list whose source gives no values, such as a query not yet written, lists the values counted.
  if (!vs.length && counts?.size && !searchable) vs = await labelled([...counts.keys()].map((v): Value => ({ value: v, kind: /^https?:/.test(v) ? 'uri' : 'literal' })), lang);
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
  if (tree) return treeRows(it, f, tree.dimension, tree.levels.slice(tree.levels.indexOf(f.iri)), rows, filter, lang);
  if (filter && !searchable) rows = rows.filter(r => r.on || valueLabel(r).toLowerCase().includes(filter.toLowerCase()));
  rows.sort((a, b) => (b.n ?? 0) - (a.n ?? 0) || collator.compare(valueLabel(a), valueLabel(b)));
  const open = page.opened.has(f.iri) || rows.length <= LIST_ROWS + 2;
  // A collapsed list keeps its ticked values in view.
  const shown = open ? rows : [...rows.slice(0, LIST_ROWS), ...rows.slice(LIST_ROWS).filter(r => r.on)];
  const filterBox = searchable || !!filter || vs.length > LIST_ROWS + 2;
  const most = Math.max(1, ...shown.map(r => r.n ?? 0));
  return html`
    ${filterBox && filterInput(it, f, filter)}
    ${shown.map(v => {
      return html`<label class="${counts && !v.n && !v.on ? 'facet-row off' : 'facet-row'}"><input type="checkbox" data-tick="${f.iri}" value="${v.key}" aria-label="${valueLabel(v)}"${v.on && html` checked`}><span class="${valueLabel(v) === v.value && v.kind === 'uri' ? 'facet-label iri' : 'facet-label'}" title="${v.value}">${valueLabel(v)}</span>${counts && html`${countBar(v.n ?? 0, most)}<span class="facet-n">${v.n ?? 0}</span>`}</label>`;
    })}
    ${!shown.length && html`<p class="meta">None</p>`}
    ${!open && html`<button class="link" type="button" data-open="${f.iri}">${`All ${rows.length}`}</button>`}`;
}

/** The filter box of a term list. */
const filterInput = (it: FormItem, f: IndexField, filter: string) =>
  html`<input type="search" class="t-filter" placeholder="Filter" aria-label="${`Filter ${itemLabel(it, f)}`}" data-key="${`lf:${f.iri}`}" data-list-filter="${f.iri}" value="${filter}" autocomplete="off">`;

/** A value of a nested list, at some depth of its hierarchy. */
interface TreeRow extends LabelledNode { value: string; kind: Value['kind']; path: string[]; n?: number; on: boolean; children: TreeRow[] }

/**
 * A nested list: its top values (`top`, counted and with ticks) as a tree through every level of
 * its hierarchy below (`levels`, the list's field first). A node's children are counted when it
 * is open or leads to a ticked path. With text in the filter box the whole tree is counted and
 * filtered in place: rows that neither match nor lead to a match or a tick are hidden, and the
 * nodes leading to them open. A row below the top ticks its whole path (see the 'tree' criterion).
 */
async function treeRows(it: FormItem, f: IndexField, dimension: string, levels: string[], top: (Value & { key: string; n?: number; on: boolean })[], filter: string, lang: string): Promise<SafeHtml> {
  const ticks = page.paths.get(f.iri) ?? new Set<string>();
  const hand = page.expanded.get(f.iri) ?? new Map<string, boolean>();
  const whole = !!filter.trim();
  // The nodes on the way to a ticked path are counted, so the tick shows in place.
  const toTicks = new Set([...ticks].flatMap(k => { const p = k.split(PAIR); return p.slice(1).map((_, i) => p.slice(0, i + 1).join(PAIR)); }));
  let rows: TreeRow[];
  try {
    const grow = async (r: TreeRow): Promise<TreeRow> => {
      const depth = r.path.length;
      if (depth >= levels.length || !(whole || hand.get(r.path.join(PAIR)) || toTicks.has(r.path.join(PAIR)))) return r;
      const counts = await childrenOf(it, dimension, levels, r.path, lang);
      const kids = [...counts]
        .map(([v, n]): TreeRow => {
          const kind = /^[a-z][\w+.-]*:/i.test(v) ? 'uri' : 'literal';
          return { value: v, kind, label: valueLabel({ value: v, kind }), path: [...r.path, v], n, on: ticks.has([...r.path, v].join(PAIR)), children: [] };
        })
        .filter(k => k.on || (k.n ?? 0) > 0 || it.showZero);
      r.children = await Promise.all(kids.map(grow));
      return r;
    };
    rows = await Promise.all(top.map(v => grow({ value: v.key, kind: v.kind, label: valueLabel(v), path: [v.key], n: v.n, on: v.on, children: [] })));
  } catch (e) {
    return html`<p class="meta error">${e instanceof SparqlError ? e.message : String(e)}</p>`;
  }
  const { shown, open } = filterTree(rows, filter, r => r.on);
  const isOpen = (r: TreeRow) => hand.get(r.path.join(PAIR)) ?? open.has(r);
  const byCount = (a: TreeRow, b: TreeRow) => (b.n ?? 0) - (a.n ?? 0) || collator.compare(a.label, b.label);
  const levelName = (i: number) => { const lf = fieldOf(levels[i]); return lf ? itemLabel({ field: levels[i], control: 'terms' }, lf) : iriText(levels[i]); };
  const node = (r: TreeRow, most: number): SafeHtml => {
    const depth = r.path.length - 1;
    const box = depth === 0
      ? html`<input type="checkbox" data-tick="${f.iri}" value="${r.value}" aria-label="${r.label}"${r.on && html` checked`}>`
      : html`<input type="checkbox" data-path-tick="${f.iri}" value="${r.path.join(PAIR)}" aria-label="${r.label}"${r.on && html` checked`}>`;
    const row = html`<label class="${r.n === 0 && !r.on ? 'facet-row off' : 'facet-row'}">${box}<span class="${r.label === r.value && r.kind === 'uri' ? 'facet-label iri' : 'facet-label'}" title="${r.value}">${r.label}</span>${r.n !== undefined && html`${countBar(r.n, most)}<span class="facet-n">${r.n}</span>`}</label>`;
    if (depth >= levels.length - 1) return row;
    const o = isOpen(r);
    const kids = r.children.filter(k => shown.has(k)).sort(byCount);
    const kidMost = Math.max(1, ...kids.map(k => k.n ?? 0));
    return html`<div class="t-node">
      <div class="t-parent"><button class="t-toggle" type="button" data-expand="${f.iri}" data-path="${r.path.join(PAIR)}" aria-expanded="${String(o)}" aria-label="${`${r.label}: ${levelName(depth + 1)}`}">${o ? '▾' : '▸'}</button>${row}</div>
      ${o && kids.length > 0 && html`<div class="${depth + 1 < levels.length - 1 ? 't-kids nodes' : 't-kids'}" aria-label="${levelName(depth + 1)}">${kids.map(k => node(k, kidMost))}</div>`}
    </div>`;
  };
  let roots = rows.filter(r => shown.has(r)).sort(byCount);
  // An unfiltered list shows its first rows, and those with ticks, until it is opened in full.
  const all = page.opened.has(f.iri) || whole || roots.length <= LIST_ROWS + 2;
  const count = roots.length;
  if (!all) roots = [...roots.slice(0, LIST_ROWS), ...roots.slice(LIST_ROWS).filter(r => r.on)];
  // The filter box shows on a tree of more nodes than a short list holds.
  const filterBox = !!filter || top.length > LIST_ROWS + 2 || top.length + await belowSize(it, levels.slice(1)).catch(() => 0) > LIST_ROWS + 2;
  const most = Math.max(1, ...roots.map(r => r.n ?? 0));
  return html`${filterBox && filterInput(it, f, filter)}
    ${roots.map(r => node(r, most))}
    ${!roots.length && html`<p class="meta">None</p>`}
    ${!all && html`<button class="link" type="button" data-open="${f.iri}">${`All ${count}`}</button>`}`;
}

/** Whether the search filters on a field: text typed, values ticked, a range or a lookup. */
const selectedIn = (field: string) => !!(page.typed.get(field) || page.ticked.get(field)?.size || page.paths.get(field)?.size || page.ranges.get(field)?.from || page.ranges.get(field)?.to);

/** A facet's heading, which opens and closes it. */
const foldButton = (key: string, label: string | SafeHtml, open: boolean) =>
  html`<button class="f-head" type="button" data-fold="${key}" aria-expanded="${String(open)}"><span class="f-caret" aria-hidden="true">${open ? '▾' : '▸'}</span>${label}</button>`;

/** A count's share of the largest count in its list, as a bar. */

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

// ---------- the form as a tray on narrow windows ----------

/**
 * Below 760px the form is a tray over the results, as on the browser scope's Search page,
 * opened from the Filters button in the bar. Wider, the tray head and the button are hidden.
 */
/** A panel's heading: its name, and on the right what acts on the whole panel. */
const panelHead = (name: string, key: SafeHtml | '') => html`<header class="ib-panel-head s-panel-head"><span class="ib-dot" aria-hidden="true"></span><h2>${name}</h2>${key && html`<span class="ib-key">${key}</span>`}</header>`;

const trayOpen = (el: HTMLElement) => !!el.querySelector('.lucene.tray-open');

function trayHead(): SafeHtml {
  return html`<div class="s-tray-head"><span class="meta">${`${page.total} ${page.total === 1 ? 'hit' : 'hits'}`}</span><button class="btn sm" type="button" data-tray="close">Done</button></div>`;
}

/** Closes the tray on Escape wherever the focus is, since redrawing the form can move it to the body. */
let trayKeys: ((e: KeyboardEvent) => void) | undefined;

function setTray(el: HTMLElement, open: boolean) {
  const doc = el.querySelector<HTMLElement>('.lucene');
  if (!doc || doc.classList.contains('tray-open') === open) return;
  doc.classList.toggle('tray-open', open);
  if (trayKeys) document.removeEventListener('keydown', trayKeys);
  trayKeys = undefined;
  if (open) {
    trayKeys = e => { if (e.key === 'Escape' && !page.suggest) { e.preventDefault(); setTray(el, false); } };
    document.addEventListener('keydown', trayKeys);
  }
  el.querySelector('[data-tray="open"]')?.setAttribute('aria-expanded', String(open));
  el.querySelector<HTMLElement>(open ? '.s-facets [data-tray="close"]' : '[data-tray="open"]')?.focus();
}

async function drawForm(el: HTMLElement, ctx: LuceneContext) {
  const aside = el.querySelector<HTMLElement>('.s-facets');
  if (!aside || !page.form) return;
  // The same panel holds the facets or, in the designer, the form editor: two parts of the screen.
  aside.dataset.part = page.editing ? 'search-designer' : 'search-form';
  if (page.editing) { keepFocus(el, () => { aside.innerHTML = String(html`${trayHead()}${panelHead('Form', '')}${editor(ctx)}`); }); return; }
  const items = page.form.items.map((it, n) => ({ it, n, f: fieldOf(it.field) })).filter(x => !x.it.hidden && x.f);
  // A facet opened or closed by hand stays so; otherwise one starts closed when the form says so
  // and nothing in it is selected.
  const isOpen = (key: string, its: FormItem[]) => page.folded.get(key) ?? !its.every(it => it.collapsed && !selectedIn(it.field));
  // A nested block's shown fields form one group, where the first of them falls: their
  // clauses share one CQL subtree, so they must match on the same child record.
  const done = new Set<string>();
  const parts: Promise<SafeHtml>[] = [];
  for (const x of items) {
    const block = x.f!.nestedIn;
    if (!block) {
      const label = itemLabel(x.it, x.f);
      const doc = facetDoc(x.it, x.f!);
      const open = isOpen(x.it.field, [x.it]);
      parts.push((open ? control(x.it, x.f!, label, x.n, ctx.lang) : Promise.resolve('')).then(c => html`<fieldset class="facet"><legend class="eyebrow">${foldButton(x.it.field, label, open)}${doc}</legend>${c}</fieldset>`));
      continue;
    }
    if (done.has(block)) continue;
    done.add(block);
    const members = items.filter(y => y.f!.nestedIn === block);
    const open = isOpen(block, members.map(y => y.it));
    parts.push(Promise.all((open ? members : []).map(async y => {
      const label = itemLabel(y.it, y.f);
      return html`<div class="sub"><span class="sub-l">${label}</span>${await control(y.it, y.f!, label, y.n, ctx.lang)}</div>`;
    })).then(cs => html`<fieldset class="facet group"><legend class="eyebrow" title="Matched on one record">${foldButton(block, blockLabel(block), open)}</legend>${cs}</fieldset>`));
  }
  const drawn = await Promise.all(parts);
  if (!alive(el)) return;
  const filtering = page.typed.size || [...page.ticked.values(), ...page.paths.values()].some(s => s.size) || [...page.ranges.values()].some(r => r.from || r.to);
  keepFocus(el, () => {
    aside.innerHTML = String(html`${trayHead()}${panelHead('Filters', filtering ? html`<button class="link" type="button" data-clear>Clear</button>` : '')}${drawn}`);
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

/** An IRI as a prefixed name where a known prefix covers it, for tooltips. */
const compactIri = (iri: string) => { for (const [p, ns] of Object.entries(queryPrefixes())) if (iri.startsWith(ns)) return `${p}:${iri.slice(ns.length)}`; return `<${iri}>`; };
const DISPLAY_NAMES = { bars: 'Bars', area: 'Area', steps: 'Steps', none: 'No histogram' } as const;
const CONTROL_NAMES: Record<Control, string> = { text: 'Text', terms: 'List', range: 'Range', lookup: 'Lookup' };

function sourceEditor(it: FormItem, i: number, f: IndexField): SafeHtml {
  const src = it.source;
  const menu = sourceMenu(src?.kind);
  const chosen = menu.find(o => o.kind === src?.kind);
  return html`
    <div class="e-pick">
      <select data-key="${`src:${i}`}" data-src="${i}" aria-label="Values from" title="${chosen?.title ?? ''}">
        ${!src && html`<option value="" selected>Values from…</option>`}
        ${menu.map(o => html`<option value="${o.kind}" title="${o.title}"${src?.kind === o.kind && html` selected`}${o.kind === 'distinct' && !f.facetable && html` disabled`}>${o.label}</option>`)}
      </select>
      ${chosen && docUrl(`lucene.source.${chosen.kind}`, chosen.docs) && html`<a class="e-help" href="${docUrl(`lucene.source.${chosen.kind}`, chosen.docs)}" target="_blank" rel="noopener" title="${chosen.title}" aria-label="${`About ${chosen.label}`}">?</a>`}
    </div>
    ${src?.kind === 'schemes' && html`<div class="e-list">${schemes.length ? schemes.map(s => html`<label class="facet-row"><input type="checkbox" data-scheme="${i}" value="${s.iri}"${src.schemes.includes(s.iri) && html` checked`}><span class="facet-label" title="${s.iri}">${s.label}</span><span class="facet-n">${s.concepts}</span></label>`) : html`<p class="meta">No schemes</p>`}</div>`}
    ${src?.kind === 'query' && html`<textarea class="e-query" data-key="${`q:${i}`}" data-query="${i}" rows="6" spellcheck="false" aria-label="SELECT ?value ?label" placeholder="SELECT ?value ?label WHERE { … }">${src.query}</textarea>`}
    ${src?.kind === 'ref' && refScope(i, src, true)}`;
}

/** Which reference-index entities a term list or lookup uses: a field and its values, and for a list a typeahead field. */
function refScope(i: number, src: Extract<ValueSource, { kind: 'ref' }>, typeahead: boolean): SafeHtml | '' {
  const ref = refIndex();
  if (!ref) return '';
  const field = src.field ? fieldOf(src.field, ref) : undefined;
  return html`
      <div class="e-pick">
      <select data-key="${`rf:${i}`}" data-ref-field="${i}" aria-label="${`${ref.id} field`}" title="${field ? refFieldTitle(ref.id, field, compactIri) : `Field of ${ref.id}`}">
        <option value=""${!src.field && html` selected`}>${typeahead ? 'Field…' : 'Any entity'}</option>
        ${ref.fields.filter(x => x.type === 'KEYWORD').map(x => html`<option value="${x.iri}" title="${refFieldTitle(ref.id, x, compactIri)}"${src.field === x.iri && html` selected`}>${x.name}</option>`)}
      </select>
      ${field && docUrl('lucene.refField', REF_FIELD_DOCS) && html`<a class="e-help" href="${docUrl('lucene.refField', REF_FIELD_DOCS)}" target="_blank" rel="noopener" title="${refFieldTitle(ref.id, field, compactIri)}" aria-label="${`About ${field.name}`}">?</a>`}
      </div>
      ${src.field && fieldOf(src.field, ref)?.facetable && html`<div class="e-list" data-ref-values="${i}">${refFieldValues(i, src)}</div>`}
      ${typeahead && typeaheadPick(i, src, ref)}`;
}

/** The field a lookup's typed text is matched against as a prefix, with its tooltip and docs link. */
function typeaheadPick(i: number, src: Extract<ValueSource, { kind: 'ref' }>, ref: TextIndexConfig): SafeHtml {
  const chosen = src.prefixField ? fieldOf(src.prefixField, ref) : undefined;
  const title = (x: IndexField) => `${refFieldTitle(ref.id, x, compactIri)} · ${x.prefix === 'word' ? 'prefix of each word' : 'prefix of the whole value'}`;
  const docs = docUrl('lucene.typeahead', TYPEAHEAD_DOCS);
  return html`<div class="e-pick">
      <select data-key="${`rp:${i}`}" data-ref-prefix="${i}" aria-label="Typeahead field" title="${chosen ? title(chosen) : 'Typed text matched as a prefix of an edge-n-gram field of the reference index'}">
        <option value=""${!src.prefixField && html` selected`} title="The list shows every value, with no typing">No typeahead</option>
        ${ref.fields.filter(x => x.prefix).map(x => html`<option value="${x.iri}" title="${title(x)}"${src.prefixField === x.iri && html` selected`}>${x.name}</option>`)}
      </select>
      ${docs && html`<a class="e-help" href="${docs}" target="_blank" rel="noopener" title="Edge-n-gram fields" aria-label="About typeahead fields">?</a>`}
    </div>`;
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
  const rows = await selectCall(runner(), facetQuery(ref, '', '', [...new Set(want)]));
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
/** The docs link for a form control's kind of facet. */
function facetDoc(it: FormItem, f: IndexField): SafeHtml | '' {
  const key: DocKey | undefined = it.control === 'range' ? 'lucene.facet.range'
    : it.control === 'terms' && treeOf(it) ? 'lucene.facet.hierarchy'
      : it.control === 'terms' && f.facetable ? 'lucene.facet.flat' : undefined;
  const names: Partial<Record<DocKey, string>> = { 'lucene.facet.range': 'Range facets', 'lucene.facet.hierarchy': 'Hierarchical facets', 'lucene.facet.flat': 'luc:facet' };
  return key ? docLink(key, names[key]!) : '';
}

function searchInSelect(): SafeHtml | '' {
  const ix = currentIndex();
  if (!ix || !page.form) return '';
  const alts = searchAlternatives(page.form, ix);
  if (!alts.length) return '';
  const usual = page.form.searchFields?.length ? 'Chosen fields' : 'Index defaults';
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
  return html`<fieldset class="facet e-search" data-part="search-box-fields"><legend class="eyebrow">Search box${docLink('lucene.defaultFields', 'idx:defaultSearch')}</legend>
    <select data-key="searchmode" data-search-mode aria-label="Search box fields">
      <option value="default"${!chosen && html` selected`} title="${`idx:defaultSearch: ${defaults || 'none'}`}">Index defaults</option>
      <option value="chosen"${chosen && html` selected`} title="Sent with each query in place of the index defaults">Chosen at query time</option>
    </select>
    ${chosen ? html`<div class="e-list">${text.map(f => html`<label class="facet-row"><input type="checkbox" data-search-field="${f.iri}"${form.searchFields!.includes(f.iri) && html` checked`}><span class="facet-label" title="${f.iri}">${itemLabel({ field: f.iri, control: 'text' }, f)}</span>${f.defaultSearch && html`<span class="tag" title="idx:defaultSearch">index default</span>`}</label>`)}</div>`
      : html`<div class="e-defaults">${text.filter(f => f.defaultSearch).map(f => html`<span class="tag" title="${`${f.iri} · idx:defaultSearch`}">${itemLabel({ field: f.iri, control: 'text' }, f)}</span>`)}${!defaults && html`<span class="meta">None</span>`}</div>`}
    <span class="sub-l" title="Offered beside the search box, each searched on its own">Alternatives</span>
    <div class="e-list">${text.map(f => html`<label class="facet-row"><input type="checkbox" data-search-alt="${f.iri}"${alts.some(a => a.iri === f.iri) && html` checked`}><span class="facet-label" title="${f.iri}">${itemLabel({ field: f.iri, control: 'text' }, f)}</span>${f.defaultSearch && html`<span class="tag" title="idx:defaultSearch">index default</span>`}</label>`)}</div>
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
        <label class="facet-row"><input type="checkbox" data-collapsed="${i}"${it.collapsed && html` checked`}><span>Starts closed</span></label>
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

/** Search or Designer: the search form, or its designer in the same place. */
const modeSwitch = () => html`<div class="seg l-mode" role="group" aria-label="Mode">
  <button type="button" data-edit="0" aria-pressed="${String(!page.editing)}" aria-controls="l-facets" title="The search form">Search</button>
  <button type="button" data-edit="1" aria-pressed="${String(page.editing)}" aria-controls="l-facets" title="Choose the search form's fields, their value sources and the result card">Designer</button>
</div>`;

/** Points on what the page shows, last a link to the deployment's documentation. */
function searchIntro(): SafeHtml {
  const docs = docUrl('lucene.overview');
  // A page of this site opens in place; anywhere else, in a new tab.
  const here = docs ? new URL(docs, location.href) : undefined;
  const local = here?.origin === location.origin ? here.pathname + here.search + here.hash : undefined;
  const layout = queryLayout();
  return html`<ul class="ib-intro">
    ${!inPage() && html`<li>Each hit is one Lucene document: one instance of an indexed class.</li>`}
    ${!inPage() && html`<li>The search box runs <code>luc:query</code>. The counts beside each filter come from <code>luc:facet</code>.</li>`}
    ${layout === 'sides' && html`<li class="l-sparql-note">The tabs at the page's edges show the SPARQL each search runs.</li>`}
    ${layout === 'bottom' && html`<li class="l-sparql-note">The SPARQL tab below shows the queries each search runs.</li>`}
    ${docs && html`<li>${local ? html`<a href="${local}" data-nav>Full documentation</a>` : html`<a href="${docs}" target="_blank" rel="noopener">Full documentation</a>`}</li>`}
  </ul>`;
}

function drawShell(el: HTMLElement, ctx: LuceneContext) {
  const fixed = fixedLucene(ctx.endpoint);
  const names = [page.index, page.reference].filter(Boolean).join(', ');
  el.innerHTML = String(html`
    <div class="${`doc wide search lucene${queryLayout() === 'sides' ? ' q-room' : ''}`}">
      <header class="doc-head ib-head">
        <h1>Search</h1>
        ${modeSwitch()}
      </header>
      ${page.configError && html`<p class="meta error">${page.configError}</p>`}
      ${searchIntro()}
      <div class="ib-tutorials l-head">
        ${!fixed && (!inPage() || sparqlScope()) && html`<select aria-label="SPARQL" title="SPARQL" data-key="query-layout" data-query-layout>
          ${([['off', 'No SPARQL'], ['sides', 'SPARQL at sides'], ['bottom', 'SPARQL below']] as const).map(([v, l]) => html`<option value="${v}"${queryLayout() === v && html` selected`}>${l}</option>`)}
        </select>`}
        <span class="spacer"></span>
        <button class="link" type="button" data-config title="The instance and reference indexes: text:indexId, fields and counts">${`Indexes: ${names}`}</button>
      </div>
      <div class="s-box">
        ${searchInSelect()}
        <label class="s-q"><svg class="i sm" aria-hidden="true"><use href="#i-search"/></svg><input class="s-input" type="search" placeholder="Search" aria-label="Search the index" data-key="q" value="${page.text}" autocomplete="off" spellcheck="false"></label>
      </div>
      <div class="s-body">
        <aside class="s-facets s-panel" id="l-facets" aria-label="Search form" data-part="search-form"></aside>
        <section class="s-panel s-main" aria-label="Results">
          <div class="s-bar" data-part="search-bar"></div>
          <div class="s-results" data-part="search-results"></div>
        </section>
      </div>
      ${queryLayout() !== 'off' && html`<div class="l-query" aria-label="SPARQL"></div>`}
    </div>`);
}

function drawConfigPane(el: HTMLElement, ctx: LuceneContext) {
  const endpoint = ctx.endpoint!;
  const pasted = get(configKey(endpoint)) ?? '';
  el.innerHTML = String(html`
    <div class="doc lucene-config">
      <header class="doc-head"><h1>Indexes</h1></header>
      ${page.configError && html`<p class="meta error">${page.configError}</p>`}
      ${page.config && html`<div class="e-acts"><button class="link" type="button" data-back>Back to search</button></div>`}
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
  if (!ctx.endpoint) {
    el.innerHTML = String(html`<div class="doc lucene-config"><p class="empty">No SPARQL endpoint</p></div>`);
    ctx.chooseSource();
    return;
  }
  const endpoint = ctx.endpoint;
  if (page.endpoint !== endpoint) {
    Object.assign(page, { endpoint, config: undefined, configError: '', index: '', reference: undefined, form: undefined, editing: false });
    page.stats.clear();
    page.cursorPaging = true;
    page.serverSideways = true;
    values.clear();
    resolved.clear();
    refFacetCache.clear();
    showingConfig = false;
  }
  page.text = q;
  // Shown or hidden is in the address, so back, reload and a copied link keep it.
  page.editing = designerShown(location.search, shippedDesigner(endpoint));
  // The visitor's choice, "fit" included, else the deployment's page size, else fit the window.
  const saved = get(SIZE_KEY);
  const savedSize = Number(saved);
  page.chosenSize = SIZES.includes(savedSize) ? savedSize : saved === 'fit' ? undefined : shippedPageSize(endpoint);
  if (page.chosenSize) page.size = page.chosenSize;
  page.refit = true;
  schemes = ctx.schemes();
  if (!schemes.length) void listSchemes(runner(), ctx.lang).then(s => { schemes = s; }).catch(() => undefined);

  const render = () => {
    if (page.config) void loadStats(el, ctx);
    if (showingConfig || !page.config) { drawConfigPane(el, ctx); return; }
    drawShell(el, ctx);
    drawBar(el);
    drawResults(el, ctx);
    drawQuery(el);
    void drawForm(el, ctx);
    void loadBlockLabels(el, ctx);
    void search(el, ctx);
    // Shown when the page opens, the designer loads what its toggle would.
    if (page.editing) { void loadRefFacets(el, ctx); void loadCoverage(el, ctx); }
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
        if (page.config || page.endpoint !== endpoint) break;
      }
    }
    if (page.endpoint !== endpoint) return;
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
    else if (t.dataset.listFilter) later(() => { page.listFilter.set(t.dataset.listFilter!, t.value); page.expanded.delete(t.dataset.listFilter!); void drawForm(el, ctx); }, 200);
    else if ('editFilter' in t.dataset) later(() => { editFilter = t.value; void drawForm(el, ctx); }, 150);
    else if (t.dataset.name) { const it = item('name', t); it.name = t.value.trim() || undefined; saveForm(); }
    else if (t.dataset.query) later(() => { const it = item('query', t); if (it.source?.kind === 'query') it.source.query = t.value; edited(); }, 600);
  };

  el.onchange = e => {
    const t = e.target as HTMLInputElement & HTMLSelectElement;
    const form = page.form;
    if (t.dataset.slide) { changed(); return; }
    if (t.dataset.pathTick) {
      const set = page.paths.get(t.dataset.pathTick) ?? new Set<string>();
      if (t.checked) set.add(t.value); else set.delete(t.value);
      page.paths.set(t.dataset.pathTick, set);
      changed();
    } else if (t.dataset.tick) {
      const set = page.ticked.get(t.dataset.tick) ?? new Set<string>();
      if (t.checked) set.add(t.value); else set.delete(t.value);
      page.ticked.set(t.dataset.tick, set);
      changed();
    } else if ('queryLayout' in t.dataset) { put(QUERY_LAYOUT_KEY, t.value); placeQuery(el); refitAfterLayout(el, ctx); }
    else if ('sort' in t.dataset) { page.sort = t.value; changed(); }
    else if ('searchIn' in t.dataset) { page.searchIn = t.value; changed(); }
    else if ('order' in t.dataset) { page.order = t.value as 'asc' | 'desc'; changed(); }
    else if ('size' in t.dataset) {
      page.chosenSize = t.value ? Number(t.value) : undefined;
      put(SIZE_KEY, t.value || 'fit');
      if (page.chosenSize) setSize(page.chosenSize); else page.refit = true;
      changed(false);
    }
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
      page.refit = true;
      changed(false);
    } else if ('cardMatches' in t.dataset) {
      (form.card ??= { properties: [], matches: false }).matches = t.checked;
      saveForm();
      page.refit = true;
      changed(false);
    }
    else if (t.dataset.nest) { const it = item('nest', t); it.child = t.value || undefined; page.paths.delete(it.field); page.expanded.delete(it.field); edited(); changed(); }
    else if (t.dataset.collapsed) { item('collapsed', t).collapsed = t.checked || undefined; saveForm(); void drawForm(el, ctx); }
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
    if (d.tray) { setTray(el, d.tray === 'open'); return; }
    if (d.fold) {
      page.folded.set(d.fold, b.getAttribute('aria-expanded') !== 'true');
      void drawForm(el, ctx);
    } else if (d.expand) {
      const m = page.expanded.get(d.expand) ?? new Map<string, boolean>();
      m.set(d.path!, b.getAttribute('aria-expanded') !== 'true');
      page.expanded.set(d.expand, m);
      void drawForm(el, ctx);
    } else if (d.preset) {
      const since = new Date();
      since.setUTCFullYear(since.getUTCFullYear() - Number(d.years));
      page.ranges.set(d.preset, { from: since.toISOString().slice(0, 10), to: '' });
      changed();
    } else if (d.goto) {
      page.start = Math.max(0, Number(d.goto) * page.size);
      changed(false);
      // Scrolled below the search box, the next page would open part way down: bring the box to the top.
      const box = el.querySelector<HTMLElement>('.s-box'), scroll = box && scroller(el);
      if (box && scroll) {
        const at = box.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop - 12;
        if (scroll.scrollTop > at) scroll.scrollTop = at;
      }
    }
    else if (d.copySq) {
      const q = sparqlItems.get(d.copySq);
      if (!q) return;
      const label = b.textContent;
      await navigator.clipboard.writeText(d.with === '1' && q.params ? callText({ text: q.text, params: q.params }) : q.text);
      b.textContent = 'Copied';
      setTimeout(() => { b.textContent = label; }, 1200);
    }
    else if (d.copyQuery) {
      const q = page.queries[Number(d.copyQuery)];
      if (!q) return;
      await navigator.clipboard.writeText(formatQuery(q.text, queryPrefixes()));
      b.textContent = 'Copied';
      setTimeout(() => { b.textContent = 'Copy'; }, 1200);
    } else if (d.queryOpen) {
      const pane = d.queryOpen as QueryPane;
      setQueryOpen(pane, !queryOpen(pane));
      drawQuery(el);
      refitAfterLayout(el, ctx);
    }
    else if (d.open) { page.opened.add(d.open); void drawForm(el, ctx); }
    else if ('clear' in d) { closeSuggest(el); page.paths.clear(); page.typed.clear(); page.ticked.clear(); page.ranges.clear(); page.lookups.clear(); changed(); }
    else if ('edit' in d) {
      if ((d.edit === '1') === page.editing) return;
      page.editing = !page.editing;
      history.pushState(null, '', withDesigner(new URL(location.href), page.editing, shippedDesigner(ctx.endpoint)));
      document.dispatchEvent(new CustomEvent('pathchange'));
      // On a narrow window the editor is in the tray; open it with the editor, close it after.
      if (matchMedia('(max-width: 760px)').matches) setTray(el, page.editing);
      // Changed in place, so the button keeps focus.
      for (const m of el.querySelectorAll<HTMLElement>('.l-mode [data-edit]')) m.setAttribute('aria-pressed', String((m.dataset.edit === '1') === page.editing));
      const tray = el.querySelector<HTMLButtonElement>('[data-tray="open"]');
      if (tray) tray.textContent = page.editing ? 'Form' : 'Filters';
      void drawForm(el, ctx);
      drawResults(el, ctx);
      if (page.editing) { void loadRefFacets(el, ctx); void loadCoverage(el, ctx); }
      // The card editor sat above the results; with it gone, more cards may fit.
      else if (page.chosenSize === undefined) { page.refit = true; changed(false); }
    } else if (d.cardOpen) {
      if (page.cardOpen.has(d.cardOpen)) page.cardOpen.delete(d.cardOpen); else openCardPath(d.cardOpen, el, ctx);
      drawResults(el, ctx);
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

  shown = { el, ctx };
  if (!resizing) {
    resizing = true;
    let t = 0;
    window.addEventListener('resize', () => {
      if (shown && alive(shown.el)) anchorPager(shown.el);
      clearTimeout(t);
      t = window.setTimeout(() => {
        if (!shown || !alive(shown.el) || page.chosenSize !== undefined) return;
        page.refit = true;
        void search(shown.el, shown.ctx);
      }, 300);
    });
  }

  if (page.config && !showingConfig) render(); else void start();
}

/** The element and context the page was last shown with, for the window's resize listener. */
let shown: { el: HTMLElement; ctx: LuceneContext } | undefined;
let resizing = false;

function pickFile(accept: string): Promise<string | undefined> {
  return new Promise(resolve => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.onchange = async () => resolve(await input.files?.[0]?.text());
    input.oncancel = () => resolve(undefined);
    input.click();
  });
}

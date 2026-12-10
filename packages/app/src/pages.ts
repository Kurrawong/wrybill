import { noteCall, resetPart, sparqlButton } from './sparql-chip.ts';
import { highlightQuery } from './sparql-view.ts';
import {
  ConceptSearch, MAPPING_PROPERTIES, QUERIES, SparqlError, ancestorsOf, compact, conceptParent, conceptsOf, pickLiterals,
  readViewSettings, saveSqlibQuery, showValue, table, toTurtle, valuesOf, wellKnownPrefixes, quadsFromRows, resourceRunPlan, resourceQuery, DEFAULT_RESOURCE_DESIGN,
  type Quad, type RdfTerm, type ShownValue, type SiblingOrder, type Tree, type ViewResult, type Vocab,
} from '@wrybill/core';
import { SQLIB, kindOf, runnerFor, sourceInfo } from './runner.ts';
import { closeResourceDesigner, openResourceDesigner, resourceDesignerOpen, retargetResourceDesigner, type ResourceDesignContext } from './resource-designer.ts';
import '@wrybill/canvas';
import {
  html, unsafe, renderInbound, renderListResults, renderResourcePage, resourceHref, resourceTop,
  type ListColumn, type ListRow, type ListSort, type ResourceRow, type ResourceSection,
} from '@wrybill/render';
import { labelNow, labelsFor } from './labels.ts';
import { listChoice } from './list-columns.ts';
import { SKOS, noteUnlabelled, term, RDFS_RESOURCE } from './terms.ts';
import { RADIUS, SPACE, TEXT } from '@wrybill/style';
import { currentPalette } from './palette.ts';
import { PAGES_OF_KIND, createdIn, exportViews, importViews, kindOfView, loadViews, deleteView, membersOf, saveView, type SavedView, type ViewPage } from './views.ts';
import { fieldSummary, queryContract } from './view-contract.ts';

/** What the list and concept pages draw from: the scheme currently loaded in the app. */
export interface Dataset {
  vocab: Vocab;
  tree: Tree;
  view?: ViewResult;
  viewName?: string;
  lang: string;
  /** How siblings are ordered, shared by Canvas, Browse and List, and the way to change it. */
  order: SiblingOrder;
  setOrder: (order: SiblingOrder) => void;
  /** Browse row density, and the way to change it. */
  density: 'compact' | 'comfortable';
  setDensity: (density: 'compact' | 'comfortable') => void;
  /** Changes the label language of what is loaded. */
  setLang: (lang: string) => void;
  /** Labels for IRIs the loaded data does not label, from the label lookup (labels.ts). */
  labels?: (iris: string[]) => Promise<Map<string, string>>;
  /** The label the lookup already gave for an IRI, or undefined when not yet asked (labels.ts labelNow). */
  labelNow?: (iri: string) => string | null | undefined;
  /** For a SKOS scheme: whether the scheme designer is open, and the way to open or close it. */
  design?: { open: boolean; toggle: () => void };
}

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

const key = (vocab: Vocab, p: string) => compact(p, vocab.prefixes) ?? p;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Values to show for a property: literals in the preferred language (else all), plus every IRI. */
function shown(d: Dataset, subject: string, property: string): ShownValue[] {
  const terms = valuesOf(d.vocab, subject, property);
  const keep = new Set(pickLiterals(terms, d.lang));
  return terms.filter(t => t.termType !== 'Literal' || keep.has(t.value)).map(t => showValue(t, d.vocab));
}

const noData = (el: HTMLElement) => {
  el.innerHTML = String(html`<div class="doc"><p class="empty">Nothing loaded</p><a class="btn" href="/open" data-nav>Open data</a></div>`);
};

// ---------- list ----------

const listState = { q: '', sort: 'tree' as ListSort, start: 0 };
const PAGE = 50;
const searches = new WeakMap<Tree, ConceptSearch>();

/**
 * The List columns (see `listChoice`) with their headers and values. A parent property's values
 * are the member's parents in the tree, as concept chips, the one it is drawn under first.
 */
function listColumns(d: Dataset): { columns: ListColumn[]; cell: (id: string) => ShownValue[][] } {
  const choice = listChoice(d.tree, d.view);
  const columns: ListColumn[] = choice.map(({ property: p, part }) => ({
    key: p, label: term(p, d.vocab.prefixes), title: p,
    ...(part === 'notation' ? { sort: 'notation' as const, mono: true } : {}),
  }));
  const cell = (id: string): ShownValue[][] => {
    const c = d.tree.nodes.get(id)!.concept;
    if (!c) return choice.map(() => []);
    return choice.map(({ property: p, part }) => {
      if (part !== 'parent') return shown(d, id, p);
      const parent = conceptParent(d.tree, id);
      // With several parent properties, each column holds its own.
      const values = d.view && d.view.roles.parent.length > 1 ? new Set(valuesOf(d.vocab, id, p).map(t => t.value)) : undefined;
      return c.broader.filter(b => d.tree.nodes.has(b) && (!values || values.has(b)))
        .sort((a, b) => (a === parent ? -1 : b === parent ? 1 : 0))
        .map(b => showValue({ termType: 'NamedNode', value: b } as RdfTerm, d.vocab));
    });
  };
  return { columns, cell };
}

/** What the members of the open item are, for headings: concepts, a class's instances, or an ontology's terms. */
export function memberNames(d: Dataset): { eyebrow: string; one: string; many: string } {
  if (d.vocab.style === 'owl') return { eyebrow: 'Terms', one: 'term', many: 'terms' };
  if (d.vocab.instancesOf) return { eyebrow: d.tree.nodes.get(d.tree.root)!.label, one: 'instance', many: 'instances' };
  return { eyebrow: 'Concepts', one: 'concept', many: 'concepts' };
}

/** The list's state in the URL, so a page can be shared and comes back on reload. */
function writeListUrl() {
  const url = new URL(location.href);
  const set = (k: string, v: string) => (v ? url.searchParams.set(k, v) : url.searchParams.delete(k));
  set('q', listState.q.trim());
  set('sort', listState.sort === 'tree' ? '' : listState.sort);
  set('page', listState.start ? String(listState.start / PAGE + 1) : '');
  history.replaceState(null, '', url);
}

function readListUrl() {
  const params = new URLSearchParams(location.search);
  listState.q = params.get('q') ?? '';
  const sort = params.get('sort');
  listState.sort = sort === 'label' || sort === 'notation' ? sort : 'tree';
  listState.start = Math.max(0, (Number(params.get('page')) || 1) - 1) * PAGE;
}

function renderList(el: HTMLElement, d: Dataset) {
  const results = el.querySelector<HTMLElement>('#list-results')!;
  // Tree order already follows `d.order`, so hierarchy order is the tree's own.
  let ids = conceptsOf(d.tree);
  if (listState.q.trim()) {
    let s = searches.get(d.tree);
    if (!s) searches.set(d.tree, (s = new ConceptSearch(d.tree)));
    const hits = new Set(s.search(listState.q).map(h => h.id));
    ids = ids.filter(id => hits.has(id));
  }
  const node = (id: string) => d.tree.nodes.get(id)!;
  const notation = (id: string) => node(id).concept?.notation;
  const { columns, cell } = listColumns(d);
  const notationColumn = columns.some(c => c.sort === 'notation');
  if (listState.sort === 'notation' && !notationColumn) listState.sort = 'tree';
  if (listState.sort === 'label') ids = [...ids].sort((a, b) => collator.compare(node(a).label, node(b).label));
  if (listState.sort === 'notation') ids = [...ids].sort((a, b) => collator.compare(notation(a) ?? '\uffff', notation(b) ?? '\uffff') || collator.compare(node(a).label, node(b).label));
  if (listState.start >= ids.length) listState.start = Math.max(0, ids.length - PAGE - ((ids.length - PAGE) % PAGE));
  const names = memberNames(d);
  const rows: ListRow[] = ids.slice(listState.start, listState.start + PAGE).map(id => {
    const n = node(id);
    // The notation is the card's second line; a notation column shows it already.
    return { id, label: n.label, unlabelled: n.unlabelled, sub: notationColumn && notation(id) ? '' : n.sub, cells: cell(id), missing: n.missing ?? [] };
  });
  results.innerHTML = String(renderListResults({
    columns, rows, total: ids.length, start: listState.start, showMissing: !!d.view?.required.length, sort: listState.sort, noun: names,
  }));
  writeListUrl();
}

export function showList(el: HTMLElement, d: Dataset | undefined) {
  if (!d) return noData(el);
  readListUrl();
  const root = d.tree.nodes.get(d.tree.root)!;
  const names = memberNames(d);
  const count = conceptsOf(d.tree).length;
  el.innerHTML = String(html`
    <div class="doc">
      <header class="doc-head">
        <div class="eyebrow">${names.eyebrow}</div>
        <h1 class="${root.unlabelled ? 'iri' : ''}">${root.label}</h1>
        <div class="meta">${count} ${count === 1 ? names.one : names.many}${d.viewName ? ` · ${d.viewName}` : ''}</div>
      </header>
      <div class="list-tools">
        <input type="search" id="list-q" placeholder="Filter" aria-label="${`Filter ${names.many}`}" autocomplete="off" value="${listState.q}">
        ${unsafe(sparqlButton('closure'))}
        ${d.design && html`<button class="btn design-btn" type="button" data-design aria-pressed="${d.design.open}" title="Design what this page fetches and shows"><svg class="i sm" aria-hidden="true"><use href="#i-design"/></svg> Design</button>`}
      </div>
      <div id="list-results"></div>
    </div>`);
  const q = el.querySelector<HTMLInputElement>('#list-q')!;
  el.querySelector('[data-design]')?.addEventListener('click', () => d.design?.toggle());
  let t = 0;
  q.addEventListener('input', () => { clearTimeout(t); t = window.setTimeout(() => { listState.q = q.value; listState.start = 0; renderList(el, d); }, 120); });
  el.querySelector('#list-results')!.addEventListener('click', e => {
    const sort = (e.target as Element).closest<HTMLButtonElement>('[data-sort]');
    if (sort) {
      // The active header, pressed again, returns to hierarchy order.
      const key = sort.dataset.sort as ListSort;
      listState.sort = listState.sort === key ? 'tree' : key;
      listState.start = 0;
      renderList(el, d);
      return;
    }
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-page]');
    if (!b || b.disabled) return;
    listState.start = Math.max(0, listState.start + Number(b.dataset.page) * PAGE);
    renderList(el, d);
    el.querySelector('.list')?.scrollIntoView({ block: 'start' });
  });
  renderList(el, d);
}

// ---------- resource ----------

const LABEL_PROPS = new Set(['prefLabel', 'altLabel'].map(k => SKOS + k).concat([
  'http://www.w3.org/2000/01/rdf-schema#label', 'http://purl.org/dc/terms/title', 'https://schema.org/name']));
/** Matched by search, never shown: not in Labels, not in Properties. */
const HIDDEN_LABEL = SKOS + 'hiddenLabel';
const ALT_LABEL = SKOS + 'altLabel';
const RELATION_PROPS = ['broader', 'narrower', 'related'].map(k => SKOS + k);
const DEFINITION_PROPS = [SKOS + 'definition', 'http://purl.org/dc/terms/description', 'https://schema.org/description'];

export interface ResourceSource {
  /** The key of the source to read the resource from (see runner.ts). */
  endpoint?: string;
  /** The source's name, shown as where the triples came from. */
  name?: string;
  /** The page the resource was opened from. */
  back?: { href: string; label: string };
  /** The resource design in use for the source and the way to change it. Without it the page reads with the named queries and has no Design button. */
  design?: {
    active(): { id: string; query: string } | undefined;
    /** A saved design's id, 'unsaved' with its text, or '' for the default. */
    use(id: string, query?: string): void;
  };
}

/** Inbound references per page; a resource can have very many. One more is asked for, to know whether there are more. */
const INBOUND_PAGE = 5;

type Referrer = { s: string; p: string };

/** One page of the resources that refer to `iri`, and whether there are more after it. */
async function referrersPage(endpoint: string, iri: string, offset: number): Promise<{ referrers: Referrer[]; more: boolean }> {
  const rows = await runnerFor(endpoint).select('wrybill-referrers', { tables: [table('resource', [iri])], limits: { 1: INBOUND_PAGE + 1 }, offsets: { 2: offset } });
  const all = rows.filter(r => r.s && r.p).map(r => ({ s: r.s!.value, p: r.p!.value }));
  return { referrers: all.slice(0, INBOUND_PAGE), more: rows.length > INBOUND_PAGE };
}

type Described = { quads: Quad[]; referrers: Referrer[]; more: boolean; inbound: boolean };
const described = new Map<string, Promise<Described>>();
/** Reads kept; a designer trying settings makes a new one per change. */
const DESCRIBED_MAX = 64;

/** Runs a designed resource query, or one saved and edited elsewhere, as DESCRIBE or SELECT as its text says. */
async function designedRead(endpoint: string, iri: string, query: string): Promise<Described> {
  const runner = runnerFor(endpoint);
  const arg = { tables: [table('resource', [iri])] };
  const plan = resourceRunPlan(query);
  const [quads, page] = await Promise.all([
    plan.describe ? runner.constructText(query, arg).then(qs => [...qs]) : runner.selectText(query, arg).then(rows => quadsFromRows(rows)),
    plan.inbound ? referrersPage(endpoint, iri, 0) : { referrers: [], more: false },
  ]);
  return { quads, ...page, inbound: plan.inbound };
}

/**
 * A resource as the design in use reads it: its triples and the blank nodes under it, plus what
 * refers to it, cached for the session. Without a query, the default design (DESCRIBE).
 */
function describe(endpoint: string, iri: string, query = resourceQuery(DEFAULT_RESOURCE_DESIGN)) {
  const key = `${endpoint} ${iri} ${query}`;
  // Recorded on every read, cached or not, so the page's SPARQL button shows this resource's arguments.
  resetPart('resource');
  noteCall('resource', { text: query, params: { tables: [table('resource', [iri])] } });
  if (resourceRunPlan(query).inbound) noteCall('resource', { name: 'wrybill-referrers', text: QUERIES['wrybill-referrers'], params: { tables: [table('resource', [iri])], limits: { 1: INBOUND_PAGE + 1 }, offsets: { 2: 0 } } });
  let p = described.get(key);
  if (!p) {
    p = designedRead(endpoint, iri, query);
    p.catch(() => described.delete(key));
    described.set(key, p);
    if (described.size > DESCRIBED_MAX) described.delete(described.keys().next().value!);
  }
  return p;
}

/** The resource's own properties as the default design reads them, in the order the source returns them. */
const defaultPredicates = (endpoint: string, iri: string) =>
  describe(endpoint, iri).then(r => [...new Set(r.quads.filter(q => q.subject.value === iri).map(q => q.predicate.value))]);

let resourceTicket = 0;

/** A resource page's outline, as grey bars, while its triples and names are read. */
const RESOURCE_SKELETON = `<div class="doc res-skel" aria-busy="true" aria-label="Loading">
  <p><span class="lbl-wait" style="width:6em"></span></p>
  <h1><span class="lbl-wait" style="width:14em"></span></h1>
  ${'<p><span class="lbl-wait" style="width:8em"></span> <span class="lbl-wait" style="width:18em"></span></p>'.repeat(5)}
</div>`;

/**
 * One resource: what the source says about it, grouped, with labels from the label cache. `keep`
 * leaves the page drawn while it reads again, as when a designer changes the query.
 */
export async function showResource(el: HTMLElement, d: Dataset | undefined, iri: string, src: ResourceSource, keep = false) {
  const my = ++resourceTicket;
  el.onsubmit = e => {
    const f = (e.target as Element).closest<HTMLFormElement>('[data-goto]');
    if (!f) return;
    e.preventDefault();
    const next = new FormData(f).get('iri')?.toString().trim();
    if (next) el.dispatchEvent(new CustomEvent('navigate', { bubbles: true, detail: { path: resourceHref(next) } }));
  };
  if (!iri) {
    closeResourceDesigner();
    el.innerHTML = String(html`<div class="doc">${resourceTop(src.back)}</div>`);
    el.querySelector<HTMLInputElement>('[data-goto] input')?.focus();
    return;
  }
  if (!src.endpoint) { closeResourceDesigner(); return noData(el); }
  const endpoint: string = src.endpoint;
  // A skeleton until the page can be drawn with its names: it shows only if reading takes more
  // than a moment (app.css .lbl-wait), so a fast page goes straight from the last one to this one.
  if (!keep) el.innerHTML = RESOURCE_SKELETON;

  let quads: Quad[];
  let referrers: Referrer[];
  let more: boolean;
  let withInbound: boolean;
  try {
    ({ quads, referrers, more, inbound: withInbound } = await describe(endpoint, iri, src.design?.active()?.query));
  } catch (e) {
    if (my !== resourceTicket) return;
    el.innerHTML = String(html`<div class="doc"><p class="empty">${e instanceof SparqlError ? e.message : String(e)}</p></div>`);
    return;
  }
  const lang = d?.lang ?? 'en';
  const about = quads.filter(q => q.subject.value === iri);
  const vocab = d?.vocab ?? emptyVocab(quads);
  // Labels for the resource's properties and values, and for those of the blank nodes under it.
  const shownQuads = quads.filter(q => q.subject.value === iri || q.subject.termType === 'BlankNode');
  const iris = [iri, ...shownQuads.map(q => q.predicate.value), ...shownQuads.filter(q => q.object.termType === 'NamedNode').map(q => q.object.value),
    ...referrers.flatMap(r => [r.s, r.p])];
  // The page is drawn once, when every name on it is known: at once when the label lookup has
  // answered for all of them in this page load, otherwise after it answers. No IRI is drawn
  // and then replaced by its label.
  const want = [...new Set(iris.filter(i => !vocab.concepts.has(i)))];
  const known = new Map<string, string>();
  const unasked = want.filter(i => {
    const l = labelNow(src.endpoint, i, lang);
    if (typeof l === 'string') known.set(i, l);
    return l === undefined;
  });
  const labels = known;
  if (unasked.length) {
    try {
      for (const [k, v] of await labelsFor(src.endpoint, unasked, lang)) labels.set(k, v);
    } catch { /* names the lookup could not give are shown as IRIs */ }
    if (my !== resourceTicket) return;
  }
  for (const i of new Set(iris)) {
    const c = vocab.concepts.get(i);
    if (c ? c.unlabelled : !labels.has(i)) noteUnlabelled(i, 'resource page');
  }
  draw(labels);

  function draw(labels: Map<string, string>) {
    const keyOf = (p: string) => labels.get(p) ?? key(vocab, p);
    // A blank node is shown with its own properties, nested, as deep as the resource query reads
    // them; the depth limit also stops a blank node that refers back to itself.
    const show = (t: RdfTerm, depth = 0): ShownValue => {
      if (t.termType !== 'BlankNode' || depth >= 4) return showValue(t, vocab, labels);
      const own = quads.filter(q => q.subject.termType === 'BlankNode' && q.subject.value === t.value);
      const byProp = new Map<string, RdfTerm[]>();
      for (const q of own) byProp.set(q.predicate.value, [...(byProp.get(q.predicate.value) ?? []), q.object]);
      const rows = [...byProp].map(([p, os]) => ({ key: keyOf(p), title: p, values: os.map(o => show(o, depth + 1)) }))
        .sort((a, b) => collator.compare(a.key, b.key));
      return { kind: 'blank', text: '(blank node)', rows };
    };
    const named = (id: string) => show({ termType: 'NamedNode', value: id } as RdfTerm);
    const values = (p: string) => about.filter(q => q.predicate.value === p).map(q => show(q.object));
    const props = [...new Set(about.map(q => q.predicate.value))].filter(p => p !== HIDDEN_LABEL);
    const row = (p: string): ResourceRow => ({ key: keyOf(p), title: p, values: values(p) });
    const altRow = (p: string): ResourceRow => ({ key: 'also called', title: p, values: values(p), chips: true });
    // A mapping target as a chip with its scheme's prefix; the label when the loaded scheme knows it.
    const mappingRow = (p: string): ResourceRow => {
      const targets = about.filter(q => q.predicate.value === p).map(q => q.object);
      return { key: keyOf(p), title: p, values: targets.map(t => show(t)), chips: true, tags: targets.map(t => t.termType === 'NamedNode' ? schemeTag(t.value, vocab.prefixes) : undefined) };
    };

    const n = d?.tree.nodes.get(iri);
    const c = vocab.concepts.get(iri);
    const ownLabel = c && !c.unlabelled ? c.label : n && !n.unlabelled ? n.label : labels.get(iri);
    const path: ShownValue[] = [];
    const alsoPaths: ShownValue[][] = [];
    if (n && d) {
      const root = d.tree.nodes.get(d.tree.root)!;
      const pathOf = (ids: string[]) => ids.map(id => id === root.id ? { kind: 'concept' as const, id: root.id, text: root.label, unlabelled: root.unlabelled } : named(id));
      if (iri !== root.id) path.push(...pathOf(ancestorsOf(d.tree, iri)));
      // Every other broader concept in the tree gives a second path.
      const parent = conceptParent(d.tree, iri);
      for (const b of c?.broader ?? []) if (b !== parent && d.tree.nodes.has(b)) alsoPaths.push(pathOf([...ancestorsOf(d.tree, b), b]));
    }
    const definition = DEFINITION_PROPS.map(p => pickLiterals(about.filter(q => q.predicate.value === p).map(q => q.object), lang)[0]).find(Boolean);
    const types = about.filter(q => q.predicate.value === RDF_TYPE).map(q => named(q.object.value).text);

    // Each triple pointing here, as subject then property, in the order the source returned them,
    // so rows already shown stay where they are when more are loaded.
    const inboundRow = (r: Referrer, names: (id: string) => ShownValue, keys: (p: string) => string) => ({ subject: names(r.s), key: keys(r.p), title: r.p });
    const inbound = referrers.map(r => inboundRow(r, named, keyOf));

    const sections: ResourceSection[] = [
      { title: 'Labels', rows: props.filter(p => LABEL_PROPS.has(p)).map(p => (p === ALT_LABEL ? altRow(p) : row(p))) },
      { title: 'Relations', rows: RELATION_PROPS.filter(p => props.includes(p)).map(row) },
      { title: 'Mappings', rows: MAPPING_PROPERTIES.filter(p => props.includes(p)).map(mappingRow) },
      { title: 'Properties', rows: props.filter(p => !LABEL_PROPS.has(p) && !RELATION_PROPS.includes(p) && !MAPPING_PROPERTIES.includes(p) && p !== RDF_TYPE && !DEFINITION_PROPS.includes(p)).sort((a, b) => keyOf(a).localeCompare(keyOf(b))).map(row) },
    ];
    el.innerHTML = String(renderResourcePage({
      id: iri, label: ownLabel ?? iri, unlabelled: !ownLabel,
      eyebrow: types.length ? types.join(' · ') : term(RDFS_RESOURCE),
      path, alsoPaths, definition, missing: n?.missing ?? [], context: !!n,
      actions: d && iri === d.tree.root ? [{ href: '/list', label: 'List concepts' }] : [],
      sections, turtle: toTurtle(quads, vocab.prefixes),
      source: src.name ?? endpoint,
      back: src.back,
      inbound: withInbound ? inbound : undefined,
      inboundMore: more,
      design: src.design && { open: resourceDesignerOpen() },
      sparql: 'resource',
    }));

    // The designer for the page's query, open beside it while the page redraws with each change.
    const designCtx = (design: NonNullable<ResourceSource['design']>): ResourceDesignContext => ({
      endpoint, iri, subject: ownLabel ?? iri, lang, prefixes: vocab.prefixes,
      delay: kindOf(endpoint) === 'page' ? 150 : 700,
      predicates: () => defaultPredicates(endpoint, iri),
      active: () => design.active(),
      use: (id, query) => design.use(id, query),
      redraw: () => { if (el.isConnected) void showResource(el, d, iri, src, true); },
      pressed: open => el.querySelector('[data-design]')?.setAttribute('aria-pressed', String(open)),
    });
    if (src.design && resourceDesignerOpen()) retargetResourceDesigner(designCtx(src.design));

    // Show more: the next page of inbound references, with their labels, appended in place.
    let offset = INBOUND_PAGE;
    el.onclick = async e => {
      const t = (e.target as Element).closest<HTMLButtonElement>('[data-design]');
      if (t && src.design) {
        if (resourceDesignerOpen()) closeResourceDesigner(); else openResourceDesigner(designCtx(src.design));
        return;
      }
      const b = (e.target as Element).closest<HTMLButtonElement>('[data-more-inbound]');
      if (!b) return;
      b.disabled = true;
      let page;
      try { page = await referrersPage(endpoint, iri, offset); } catch (err) {
        b.disabled = false;
        b.title = err instanceof SparqlError ? err.message : String(err);
        return;
      }
      if (my !== resourceTicket) return;
      offset += INBOUND_PAGE;
      const fresh = await labelsFor(src.endpoint, page.referrers.flatMap(r => [r.s, r.p]).filter(i => !vocab.concepts.has(i) && !labels.has(i)), lang);
      if (my !== resourceTicket) return;
      for (const [k, v] of fresh) labels.set(k, v);
      inbound.push(...page.referrers.map(r => inboundRow(r, named, keyOf)));
      el.querySelector('[data-inbound]')!.outerHTML = String(renderInbound(inbound, ownLabel ?? iri, page.more));
    };
    const slot = el.querySelector<HTMLElement>('[data-context-canvas]');
    if (!slot || !d) return;
    const canvas = document.createElement('wrybill-canvas');
    canvas.setAttribute('view', 'nested');
    slot.appendChild(canvas);
    canvas.tree = d.tree;
    canvas.showPosition(iri);
    canvas.addEventListener('select', e => {
      const id = (e as CustomEvent<{ id: string }>).detail.id;
      if (id !== iri) slot.dispatchEvent(new CustomEvent('navigate', { bubbles: true, detail: { path: resourceHref(id) } }));
    });
  }
}

/** The prefix of a mapping target's namespace, as its scheme's tag; its host when no prefix fits. */
function schemeTag(iri: string, prefixes: Record<string, string>): string | undefined {
  const curie = compact(iri, prefixes);
  if (curie) return curie.slice(0, curie.indexOf(':'));
  try { return new URL(iri).host; } catch { return undefined; }
}

/** A vocabulary holding only prefixes, for showing values when no scheme is loaded. */
function emptyVocab(quads: Quad[]): Vocab {
  return { schemes: [], concepts: new Map(), prefixes: wellKnownPrefixes(), languages: [], quads };
}

// ---------- saved views ----------

export interface ViewsPageHooks {
  openCanvas(v: SavedView): void;
  openList(v: SavedView): void;
  edit(v: SavedView): void;
  /** The scheme's label if the app knows it, for views saved without one. */
  schemeLabel(v: SavedView): string | undefined;
  /** The scheme or class open now, which List, Canvas and Edit open a view of its kind on. */
  current?(): { kind: 'scheme' | 'class'; label: string } | undefined;
  /** Puts a resource or search design in use for its source and opens its page. */
  use(v: SavedView): void;
  /** A sqlib query's page in sqlib's web app, when the deployment names one. */
  sqlibHref?(id: string): string | undefined;
}

const PAGE_NAMES: Record<ViewPage, string> = { canvas: 'Canvas', browse: 'Stepped', list: 'List', resource: 'Resource', search: 'Search', form: 'Form' };

/** A view's queries. A view has one today; the list leaves room for views with several. */
const queriesOf = (v: SavedView) => [{ text: v.query, sqlibId: v.sqlibQuery }];

/** A query's name: its first comment line, or "Query". */
const queryName = (text: string) =>
  text.split('\n').find(l => /^#\s*\S/.test(l) && !l.startsWith('# wrybill-design:'))?.replace(/^#\s*/, '').slice(0, 40) ?? 'Query';

export function showViews(el: HTMLElement, hooks: ViewsPageHooks, message?: string) {
  closeQueryPanel();
  const views = loadViews().sort((a, b) => a.name.localeCompare(b.name));
  const current = hooks.current?.();
  el.innerHTML = String(html`
    <div class="doc views-doc">
      <header class="doc-head">
        <h1>Views</h1>
        <div class="meta">${views.length} view${views.length === 1 ? '' : 's'}</div>
      </header>
      <div class="list-tools">
        <button class="btn" type="button" data-act="export"${!views.length && html` disabled`} title="Download every saved view as a JSON file">Export</button>
        <button class="btn" type="button" data-act="import" title="Add views from an exported file">Import…</button>
        <input type="file" accept=".json,application/json" hidden data-import>
        ${message && html`<span class="b-msg" role="status">${message}</span>`}
      </div>
      ${views.length ? html`<table class="table views-table">
        <thead><tr><th>View</th><th>Pages</th><th title="What each query takes and returns, and for a scheme view how its fields are shown">Contract</th><th></th><th></th></tr></thead>
        <tbody>${views.map(v => {
          const kind = kindOfView(v);
          const label = kind === 'scheme' ? v.schemeLabel ?? hooks.schemeLabel(v) ?? v.scheme : undefined;
          const info = sourceInfo(v.endpoint);
          const from = createdIn(v);
          const forClass = kind === 'scheme' && membersOf(v) === 'type';
          // List, Canvas and Edit open the view on the scheme or class open now when it is of the view's kind.
          const on = current && kind === 'scheme' && (current.kind === 'class') === forClass ? current.label : label;
          return html`<tr>
          <td class="v-name">
            <div class="name" title="${`Saved ${new Date(v.saved).toLocaleString()}`}">${v.name}</div>
            <div class="meta" title="${`${info.detail}${kind === 'scheme' ? `\n${v.scheme}` : ''}`}">Saved from ${info.name}${label && html`, ${label}`}</div>
          </td>
          <td class="v-pages"><dl class="v-io">
            <dt>Created in</dt><dd>${PAGE_NAMES[from]}</dd>
            <dt>Works with</dt><dd>${PAGES_OF_KIND[kind].map(p => PAGE_NAMES[p]).join(' · ')}</dd>
            ${kind === 'scheme' && html`<dt>For</dt><dd>${forClass ? 'any class' : 'any scheme'}</dd>`}
          </dl></td>
          <td class="v-contract">${contractCell(v)}</td>
          <td class="acts">
            ${kind === 'scheme' ? html`<button class="link" type="button" data-act="list" data-id="${v.id}" title="${`List of ${on}`}">List</button>
            <button class="link" type="button" data-act="canvas" data-id="${v.id}" title="${`Canvas of ${on}`}">Canvas</button>
            <button class="link" type="button" data-act="edit" data-id="${v.id}" title="${`Edit in ${PAGE_NAMES[from]}, on ${on}`}">Edit</button>`
              : html`<button class="link" type="button" data-act="use" data-id="${v.id}" title="${kind === 'resource' ? 'Read resource pages with this design' : kind === 'form' ? 'Open the form' : 'Search with this design'}">${kind === 'form' ? 'Open' : 'Use'}</button>`}
            <button class="link" type="button" data-act="definition" data-id="${v.id}" title="Download this view's definition as a views file, which Import reads back">Definition</button>
            ${SQLIB && html`<button class="link" type="button" data-act="sqlib" data-id="${v.id}" title="${v.sqlibQuery ? `Save a new version of ${v.sqlibQuery} in ${SQLIB.library}` : `Save as a query in ${SQLIB.library}`}">${v.sqlibQuery ? 'Update in sqlib' : 'Save to sqlib'}</button>`}
            <button class="link danger" type="button" data-act="delete" data-id="${v.id}">Delete</button>
          </td>
          <td class="v-sparql"><button class="btn sm" type="button" data-act="query" data-id="${v.id}" aria-expanded="false" title="The view's query">SPARQL</button></td>
        </tr>`; })}</tbody>
      </table>` : html`<p class="empty">No saved views</p>`}
    </div>`);
  const input = el.querySelector<HTMLInputElement>('[data-import]')!;
  el.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>('[data-act]');
    if (!b) return;
    const v = views.find(x => x.id === b.dataset.id);
    switch (b.dataset.act) {
      case 'export': downloadJson(exportViews(), 'wrybill-views.json'); break;
      case 'import': input.click(); break;
      case 'canvas': if (v) hooks.openCanvas(v); break;
      case 'list': if (v) hooks.openList(v); break;
      case 'edit': if (v) hooks.edit(v); break;
      case 'use': if (v) hooks.use(v); break;
      case 'query': if (v) toggleQueryPanel(b, v, hooks); break;
      case 'definition': if (v) downloadJson(exportViews([v]), `${fileName(v.name)}.view.json`); break;
      case 'sqlib': if (v) void saveToSqlib(el, hooks, v); break;
      case 'delete': if (v) { deleteView(v.id); showViews(el, hooks, 'Deleted'); } break;
    }
  };
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    let msg: string;
    try { const n = importViews(JSON.parse(await f.text())); msg = `Imported ${n}`; } catch (e) { msg = (e as Error).message; }
    showViews(el, hooks, msg);
  };
}

// The query panel: a view's SPARQL, read-only, in a panel at the right edge of the window.
let queryPanel: HTMLElement | undefined;
let queryFor: HTMLElement | undefined;

/** Closes the Views page's query panel, if it is open. */
export function closeQueryPanel() {
  queryPanel?.remove();
  queryPanel = undefined;
  queryFor?.setAttribute('aria-expanded', 'false');
  queryFor = undefined;
  document.removeEventListener('keydown', escCloses);
}

function escCloses(e: KeyboardEvent) {
  if (e.key === 'Escape') closeQueryPanel();
}

function toggleQueryPanel(btn: HTMLElement, v: SavedView, hooks: ViewsPageHooks) {
  const same = queryFor === btn;
  closeQueryPanel();
  if (same) return;
  const prefixes = { ...wellKnownPrefixes(), ...readViewSettings(v.query)?.prefixes };
  const panel = document.createElement('aside');
  panel.className = 'query-panel';
  panel.setAttribute('aria-label', `SPARQL of ${v.name}`);
  panel.innerHTML = String(html`
    <header class="qp-head">
      <b class="qp-title">${v.name}</b>
      <button class="btn sm icon" type="button" data-qp-close aria-label="Close" title="Close (Esc)">×</button>
    </header>
    ${queriesOf(v).map(q => { const href = q.sqlibId ? hooks.sqlibHref?.(q.sqlibId) : undefined; return html`<section class="qp-query">
      <div class="qp-tools">
        <span class="mono">${queryName(q.text)}</span><span class="spacer"></span>
        <button class="btn sm" type="button" data-qp-copy>Copy</button>
        ${href && html`<a class="btn sm" href="${href}" target="_blank" rel="noopener" title="${`Open ${q.sqlibId} in sqlib`}">Open in sqlib <svg class="i sm" aria-hidden="true"><use href="#i-open"/></svg></a>`}
      </div>
      <pre class="sq">${highlightQuery(q.text.replace(/^# wrybill-design: .*\n/, ''), prefixes)}</pre>
    </section>`; })}`);
  panel.addEventListener('click', e => {
    const t = e.target as Element;
    if (t.closest('[data-qp-close]')) { closeQueryPanel(); return; }
    const copy = t.closest<HTMLButtonElement>('[data-qp-copy]');
    if (copy) void navigator.clipboard?.writeText(v.query).then(() => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); });
  });
  document.body.append(panel);
  // The panel slides in on the next frame, from its starting place off the right edge.
  requestAnimationFrame(() => panel.classList.add('open'));
  document.addEventListener('keydown', escCloses);
  queryPanel = panel;
  queryFor = btn;
  btn.setAttribute('aria-expanded', 'true');
}

/**
 * Saves a view's query in the configured sqlib library, as a new query or as a new version of the
 * one it was saved as before, and records the stored query on the view.
 */
async function saveToSqlib(el: HTMLElement, hooks: ViewsPageHooks, v: SavedView) {
  if (!SQLIB) return;
  try {
    const id = await saveSqlibQuery(v.query, { api: SQLIB.api, library: SQLIB.library, name: v.name, queryId: v.sqlibQuery, comment: `Saved from wrybill: ${kindOfView(v) === 'scheme' ? v.scheme : `${kindOfView(v)} design`}` });
    saveView({ ...v, sqlibQuery: id });
    showViews(el, hooks, 'Saved to sqlib');
  } catch (e) {
    showViews(el, hooks, e instanceof SparqlError ? e.message : String(e));
  }
}

/** A file name from a view's name. */
const fileName = (name: string) => name.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'view';

function downloadJson(data: unknown, name: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * A view's contract: for each query, the parameters it takes and the variables it returns; for a
 * scheme view, also its field table as parts and surfaces.
 */
/** How many fields a Contract fields line lists before "and n more"; its tooltip lists them all. */
const FIELDS_SHOWN = 6;

function contractCell(v: SavedView) {
  const queries = queriesOf(v);
  const fields = kindOfView(v) === 'scheme' ? fieldSummary(v.query) : undefined;
  const none = html`<span class="muted">none</span>`;
  return html`${queries.map(q => { const c = queryContract(q.text); return html`<dl class="v-io">
      ${queries.length > 1 && html`<dt class="v-qname">${queryName(q.text)}</dt><dd></dd>`}
      <dt title="The VALUES parameters, one tuple per clause">Inputs</dt><dd>${c.inputs.length ? c.inputs.map(t => html`<code class="v-tuple">(${t.join(' ')})</code>`) : none}</dd>
      ${c.pages.length && html`<dt>Limit / offset</dt><dd>${c.pages.map(p => html`<code>${p}</code>`)}</dd>`}
      <dt>Outputs</dt><dd>${c.outputs.length ? c.outputs.map(x => html`<code>${x}</code>`) : none}</dd>
    </dl>`; })}
    ${fields && html`<details class="v-fields"><summary>Contract fields</summary><dl class="v-io">${fields.map(g => html`<dt>${g.name}</dt><dd>${g.code
      ? html`<code class="v-focus" title="${g.code.full}">${g.fields[0].split(' ').map((w, i) => html`${i ? ' ' : ''}<span>${w}</span>`)}</code>`
      : html`<span title="${g.full?.join('\n') ?? ''}">${g.fields.length > FIELDS_SHOWN ? `${g.fields.slice(0, FIELDS_SHOWN).join(', ')} and ${g.fields.length - FIELDS_SHOWN} more` : g.fields.join(', ')}</span>`}</dd>`)}</dl></details>`}`;
}

// ---------- styles ----------

/**
 * Every token and primitive from @wrybill/style, in the light and the dark theme side by side,
 * with a small canvas in each. Labels are the token and class names, for anyone theming an embed.
 */
export function showStyles(el: HTMLElement, sample: Tree) {
  const column = (theme: 'light' | 'dark') => {
    const pal = currentPalette();
    const c = pal[theme];
    const { branches, ...colors } = c;
    const kebab = (s: string) => s.replace(/[A-Z]/g, ch => `-${ch.toLowerCase()}`);
    return html`
      <div class="specimen" data-theme="${theme}">
        <h2>${theme === 'light' ? 'Light' : 'Dark'}</h2>
        <section><div class="eyebrow">Colour</div>
          <div class="swatches">${Object.entries(colors).map(([k, v]) => html`
            <div class="swatch"><span style="${`background:${v}`}"></span><code>--wb-${kebab(k)}</code><code class="muted">${v}</code></div>`)}
          </div>
          <div class="swatches branches">${branches.map((v, i) => html`
            <div class="swatch"><span style="${`background:${v}`}"></span><code>--wb-b${i}</code></div>`)}
          </div>
        </section>
        <section><div class="eyebrow">Type</div>
          ${Object.entries(TEXT).reverse().map(([k, v]) => html`<div class="type-row"><code class="muted">--wb-text-${k} · ${v}px</code><span style="${`font-size:${v}px`}">Sedimentary rock</span></div>`)}
          <div class="type-row"><code class="muted">--wb-serif</code><span class="serif" style="font-size:20px;font-weight:600">Sedimentary rock</span></div>
          <div class="type-row"><code class="muted">--wb-mono</code><span class="mono">rt:sedimentary</span></div>
        </section>
        <section><div class="eyebrow">Space and corners</div>
          ${Object.entries(SPACE).sort((a, b) => a[1] - b[1]).map(([k, v]) => html`<div class="space-row"><code class="muted">--wb-space-${k}</code><i style="${`width:${v}px`}"></i></div>`)}
          <div class="radii">${Object.entries({ ...pal.radius, pill: RADIUS.pill }).map(([k, v]) => html`<div><span style="${`border-radius:${Math.min(v, 24)}px`}"></span><code class="muted">${k}</code></div>`)}</div>
        </section>
        <section><div class="eyebrow">Controls</div>
          <div class="demo">
            <button class="btn" type="button">.btn</button>
            <button class="btn primary" type="button">.btn.primary</button>
            <button class="btn" type="button" disabled>disabled</button>
            <button class="btn icon" type="button" aria-label="Next">↓</button>
            <button class="btn ghost" type="button">.btn.ghost</button>
            <button class="btn sm" type="button">.btn.sm</button>
            <button class="link" type="button">.link</button>
            <button class="link danger" type="button">.link.danger</button>
          </div>
          <div class="demo">
            <div class="seg" role="group" aria-label="Layout"><button aria-pressed="true">Nested</button><button aria-pressed="false">Compact</button><button aria-pressed="false">Layered</button></div>
          </div>
          <div class="tabs" role="tablist"><button role="tab" aria-selected="true">Turtle</button><button role="tab" aria-selected="false">SPARQL</button></div>
          <div class="demo">
            <input type="search" placeholder="Filter" aria-label="Filter">
            <select aria-label="Order"><option>Label</option><option>Notation</option></select>
            <label class="tog"><input type="checkbox" checked> Related</label>
          </div>
          <label class="field-stack"><span>.field-stack</span><input type="text" value="Provenance check"></label>
        </section>
        <section><div class="eyebrow">Labels and counts</div>
          <div class="chips">
            <a class="chip" href="#" style="--branch: var(--wb-b0)"><span class="dot"></span>.chip</a>
            <a class="chip" href="#" style="--branch: var(--wb-b2)"><span class="dot"></span>Sedimentary rock</a>
            <a class="chip iri" href="#">.chip.iri https://example.org/x</a>
            <span class="chip removable" style="--branch: var(--wb-b3)"><span class="facet">level</span>2<span class="x" aria-hidden="true">×</span></span>
            <span class="chip deprecated" style="--branch: var(--wb-b1)"><span class="dot"></span>.chip.deprecated</span>
          </div>
          <div class="chips">
            <span class="chip" style="--branch: var(--wb-b4)"><span class="dot"></span>class</span>
            <span class="chip" style="--branch: var(--wb-b4)"><span class="dot k-property"></span>.k-property</span>
            <span class="chip" style="--branch: var(--wb-b4)"><span class="dot k-datatype"></span>.k-datatype</span>
            <span class="chip" style="--branch: var(--wb-b4)"><span class="dot k-individual"></span>.k-individual</span>
          </div>
          <div class="demo">
            <span class="pill">12</span><span class="pill accent">3</span><span class="pill warn">2 missing</span>
            <span class="pill branch" style="--branch: var(--wb-b1)">+4</span><span class="tag">@en</span><span class="tag">xsd:date</span>
          </div>
          <div><div class="eyebrow">.eyebrow</div><div class="meta">.meta · 77 concepts</div><p class="empty">.empty</p></div>
          <div class="empty">.empty .actions<div class="actions"><button class="btn sm" type="button">Clear filter</button><button class="btn sm" type="button">Browse</button></div></div>
        </section>
        <section><div class="eyebrow">Rows, groups and overviews</div>
          <div class="demo ghost-demo">
            <span class="item" style="--branch: var(--wb-b2)"><span class="dot"></span>.item</span>
            <span class="item ghost" style="--branch: var(--wb-b2)"><span class="dot"></span>.item.ghost</span>
            <span class="chip lit" style="--branch: var(--wb-b5)"><span class="dot"></span>.lit</span>
            <span class="chip dim" style="--branch: var(--wb-b5)"><span class="dot"></span>.dim</span>
          </div>
          <div class="group group-demo"><div class="label">.group · milk by source animal</div><div class="chips">
            <span class="chip" style="--branch: var(--wb-b0)"><span class="dot"></span>Cow milk</span><span class="chip" style="--branch: var(--wb-b0)"><span class="dot"></span>Goat milk</span>
          </div></div>
          <div class="demo overview-demo">
            <div class="spine"><span class="t">.spine · Volcanic rock</span><span class="pill">12</span></div>
            <div class="minimap-demo"><div class="minimap"><svg viewBox="0 0 160 110" width="160" height="110" aria-hidden="true">
              <rect class="mark" x="12" y="14" width="22" height="10" rx="1"></rect><rect class="mark" x="42" y="14" width="22" height="10" rx="1"></rect>
              <rect class="mark" x="12" y="34" width="22" height="10" rx="1"></rect><rect class="mark" x="72" y="34" width="22" height="10" rx="1"></rect>
              <rect class="mark" x="102" y="54" width="22" height="10" rx="1"></rect><rect class="mark" x="42" y="74" width="22" height="10" rx="1"></rect>
              <rect class="frame" x="30" y="24" width="70" height="48"></rect></svg></div><code class="muted">.minimap</code></div>
          </div>
          <div class="suggest-demo"><ul class="suggest">
            <li class="eyebrow">.suggest</li>
            <li><a href="#" class="active" style="--branch: var(--wb-b2)"><span class="dot"></span><span class="lbl">Bas<b>alt</b></span><span class="path">Igneous rock › Volcanic rock</span></a></li>
            <li><a href="#" style="--branch: var(--wb-b0)"><span class="dot"></span><span class="lbl">Obsidian</span><span class="also">also: basalt glass</span></a></li>
          </ul></div>
          <p class="prose serif">.prose · A rock formed by the cooling and solidification of magma or lava, classed by where it cooled and by the minerals it holds; a line of it is capped at sixty-five characters so the eye returns easily to the next.</p>
        </section>
        <section><div class="eyebrow">Card and table</div>
          <div class="card">.card</div>
          <div class="demo"><span class="meta">Next match</span><kbd>Enter</kbd><span class="meta">Clear</span><kbd>Esc</kbd></div>
          <table class="table"><thead><tr><th>Concept</th><th>Broader</th></tr></thead>
            <tbody><tr><td>Granite</td><td>Plutonic rock</td></tr><tr><td>Basalt</td><td>Volcanic rock</td></tr></tbody></table>
        </section>
        <section><div class="eyebrow">Canvas</div><div class="ctx-canvas" data-specimen-canvas="${theme}"></div></section>
      </div>`;
  };
  el.innerHTML = String(html`
    <div class="doc wide">
      <header class="doc-head"><div class="eyebrow">@wrybill/style · ${currentPalette().name}</div><h1>Styles</h1></header>
      <div class="specimens">${column('light')}${column('dark')}</div>
    </div>`);
  for (const slot of el.querySelectorAll<HTMLElement>('[data-specimen-canvas]')) {
    const c = document.createElement('wrybill-canvas');
    c.setAttribute('theme', slot.dataset.specimenCanvas!);
    c.setAttribute('view', 'compact');
    slot.appendChild(c);
    c.tree = sample;
    c.collapseAll();
  }
}

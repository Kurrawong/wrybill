import '@wrybill/canvas';
import {
  ALL_CONCEPTS, ONTOLOGY_VIEW, PARTS, ParseError, SparqlError, UNSCHEMED, ancestorsOf, buildClassTree, buildTree, compact, conceptsOf, discover, firstItem, holds, isPathKey, loadItem, prefixesOf,
  sameItem, vocabOf, wellKnownPrefixes,
  type Contents, type Item, type Loaded, type SiblingOrder, type Tree, type View, type ViewResult, type Vocab,
  type SearchDocuments, type SparqlSearch,
} from '@wrybill/core';
import { renderMarkdown, resourceHref } from '@wrybill/render';
import { GUESSES, rolesFor, saveRoles } from './lucene-indexes.ts';
import { knownFacts, probeStore } from './store-probe.ts';
import { resetPart, scoped, setSqlibUi } from './sparql-chip.ts';
import { IN_PAGE_LUCENE, IN_PAGE_SPARQL, SQLIB, SQLIB_KEY, declaredFor, inPageSearchReady, kindOf, openStore, pageSizeFor, runnerFor, setInPageSearch, sourceInfo } from './runner.ts';
import { closeSchemeDesigner, designedScheme, openSchemeDesigner, schemeDesignerOpen } from './scheme-designer.ts';
import { decorate } from './decorate.ts';
import { showBrowse, browseNote } from './browse.ts';
import { closeQueryPanel, showList, showResource, showStyles, showViews, type Dataset } from './pages.ts';
import { showOntology } from './ontology.ts';
import { forgetModel, showModel, type ModelHooks } from './model.ts';
import { leaveForm, showForm } from './form.ts';
import { preloadBuilder, preloadClasses, showIndexBuilder, type DataChoice } from './index-builder.ts';
import { forgetTour, tourRouted } from './tour.ts';
import { loadLucene, showSearchPage, type Scope } from './search.ts';
import { closeSearchDesigner } from './search-designer.ts';
import { closeResourceDesigner } from './resource-designer.ts';
import { EXAMPLES } from './examples.ts';
import { openStatus, showOpen, sourceFor, type OpenHooks, type OpenItem } from './open.ts';
import { noteRecent, type Recent } from './recent.ts';
import { createdIn, designsFor, loadViews, membersOf, viewsFor, type SavedView } from './views.ts';
import '@wrybill/style/tokens.css';
import '@wrybill/style/base.css';
import '@wrybill/style/primitives.css';
import './app.css';
import { currentColors, effectiveTheme } from './palette.ts';
import { renderPanel, type PanelOptions } from './panel.ts';
import { loadTerms, members, nameFields, unlabelledCount, unlabelledReport } from './terms.ts';
import { labelNow, labelsFor, setLabelCache } from './labels.ts';
import { currentPath, keepLinksUnderBase, siteHref, siteKey } from './base.ts';
import { applyBrand, canvasPath, deployment, fixedLucene, fixedLuceneEndpoint, loadDeployment, shippedFiles } from './deployment.ts';
import { drawSiteBar, hideClosedLinks, keepsAppPath, markSiteLink, showNotFound, showSiteRoute, siteRoute, type SiteRoute } from './site.ts';
import { DEV_PAGE, devData, devRouted, loadDev, showDevPage } from './dev.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLElementTagNameMap['wrybill-canvas']>('canvas');
const ttl = $<HTMLTextAreaElement>('ttl');
const exampleSel = $<HTMLSelectElement>('example');
const langSel = $<HTMLSelectElement>('lang');
const status = $<HTMLDivElement>('status');
const panel = $<HTMLElement>('panel');
const relatedBox = $<HTMLInputElement>('related');

interface State {
  /** The source tab: Turtle in the editor, a Turtle file on the web, or a SPARQL source. */
  mode: 'turtle' | 'sparql' | 'url';
  /** The Turtle file last loaded from the web, fetched again when the page loads. */
  url: string;
  source: string; text: string; view: View; related: boolean; lang: string;
  /** The name of the file last opened into the editor. */
  fileName?: string;
  endpoint: string;
  /** How the SPARQL tab runs queries: in this page, sent to the endpoint, or through the sqlib server. */
  via: 'direct' | 'sqlib';
  /** What each source last showed, by source key (see runner.ts). */
  open: Record<string, Item>;
  /** Saved view in use for the open scheme; none means every property. */
  viewId?: string;
  /** For an ontology: a tree of classes with their properties on each card, or of every term under its type. */
  owlTree: 'classes' | 'terms';
  /** Whether the details panel is shown on the canvas page. */
  panel: boolean;
  /** How siblings are ordered, in every view: by notation (then label) or by label. */
  order: SiblingOrder;
  /** Browse rows: one line, or with the first line of the definition under the label. */
  density: Density;
  /** What was last chosen for each scheme or ontology, by IRI: the layout, the order, the density and the open cards. */
  schemes: Record<string, SchemeMemory>;
  /** The resource and search designs in use, per source key: a saved design's id. Absent: the default. */
  designs: Record<string, Partial<Record<'resource' | 'search', string>>>;
}

export type Density = 'compact' | 'comfortable';

/** Per-scheme memory, kept in this browser. */
interface SchemeMemory {
  view?: View;
  order?: SiblingOrder;
  density?: Density;
  /** The cards left open on the canvas, when fewer than the limit. */
  expanded?: string[];
}

const KEY = siteKey('wrybill:state');
/** True on a browser that has never saved state: the first visit opens the Open screen. */
let firstVisit = false;
const load = (): State => {
  const fallback: State = { mode: 'turtle', source: EXAMPLES[0].id, text: EXAMPLES[0].text, view: 'nested', related: false, lang: 'en', endpoint: '', url: '', via: 'direct', open: {}, owlTree: 'classes', panel: true, order: 'notation', density: 'compact', schemes: {}, designs: {} };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!s) { firstVisit = true; return fallback; }
    const ex = EXAMPLES.find(e => e.id === s.source);
    const st: State = { ...fallback, ...s, text: ex ? ex.text : s.text ?? fallback.text, open: { ...(s.open ?? {}) }, schemes: { ...(s.schemes ?? {}) }, designs: { ...(s.designs ?? {}) } };
    if (st.via === 'sqlib' && !SQLIB) st.via = 'direct';
    return st;
  } catch { return fallback; }
};
const state = load();
const save = () => {
  // Example text is not stored; it is read from the bundled example when the page loads.
  const stored = EXAMPLES.some(e => e.id === state.source) ? { ...state, text: '' } : state;
  try { localStorage.setItem(KEY, JSON.stringify(stored)); } catch { /* storage unavailable */ }
};

let vocab: Vocab | undefined;
let tree: Tree | undefined;

/** The memory for the open scheme or ontology, made on first use. */
function memory(): SchemeMemory | undefined {
  const item = state.open[sourceKey()];
  if (!item) return undefined;
  return (state.schemes[item.iri] ??= {});
}

/** Records a choice for the open scheme, keeping the newest 40 schemes. */
function remember(patch: Partial<SchemeMemory>) {
  const m = memory();
  if (!m) return;
  Object.assign(m, patch);
  const keys = Object.keys(state.schemes);
  if (keys.length > 40) for (const k of keys.slice(0, keys.length - 40)) delete state.schemes[k];
  save();
}

// ---------- resource and search designs ----------

/** Designs being edited and not saved, per source key and kind: their query text. Kept for the session only. */
const unsavedDesigns = new Map<string, string>();

/**
 * The resource or search design in use for the current source: 'unsaved' with its text, a saved
 * design's id with its text, or undefined for the default (the named queries).
 */
export function activeDesign(kind: 'resource' | 'search'): { id: string; query: string } | undefined {
  const key = sourceKey();
  const id = state.designs[key]?.[kind];
  if (!id) return undefined;
  if (id === 'unsaved') { const query = unsavedDesigns.get(`${key} ${kind}`); return query ? { id, query } : undefined; }
  const v = designsFor(kind).find(d => d.id === id);
  return v ? { id, query: v.query } : undefined;
}

/** Puts a design in use for the current source: a saved id, 'unsaved' with its text, or '' for the default. */
export function useDesign(kind: 'resource' | 'search', id: string, query?: string) {
  const key = sourceKey();
  if (id === 'unsaved' && query !== undefined) unsavedDesigns.set(`${key} ${kind}`, query);
  const d = { ...(state.designs[key] ?? {}) };
  if (id) d[kind] = id; else delete d[kind];
  state.designs[key] = d;
  save();
}

/** The key of the current source, for designs saved against it. */
export const currentSource = () => sourceKey();

/** Sets the sibling order for every view and redraws what is open. */
export function setOrder(order: SiblingOrder) {
  if (order === state.order) return;
  state.order = order;
  remember({ order });
  drawOrder();
  apply();
}

/** Sets the row density of Browse. */
export function setDensity(density: Density) {
  if (density === state.density) return;
  state.density = density;
  remember({ density });
  if (page === 'browse') renderPage();
}

// ---------- sources ----------

/**
 * The key of the source the tabs name, which `runnerFor` resolves: `page:<example or custom>` for
 * the editor, `url:<url>` for a fetched file, the endpoint URL, or `sqlib:`. Empty when the tab
 * names nothing yet.
 */
function sourceKey(): string {
  if (state.mode === 'turtle') return `page:${state.source}`;
  if (state.mode === 'url') return state.url ? `url:${state.url}` : '';
  return state.via === 'sqlib' ? SQLIB_KEY : state.endpoint;
}

/** The name of an editor source: the example's, the opened file's, or none for pasted text. */
const sourceName = (): string | undefined => state.mode !== 'turtle' ? undefined
  : EXAMPLES.find(e => e.id === state.source)?.label ?? state.fileName ?? 'Your Turtle';

interface Shown extends Loaded { key: string; ms: number; viewName?: string }

/** What each source holds, and what was last loaded from it, kept so switching tabs does not query again. */
const contentsBy = new Map<string, Contents>();
const loadedBy = new Map<string, Shown>();
const forget = (key: string) => { contentsBy.delete(key); loadedBy.delete(key); forgetModel(key); };

let currentView: ViewResult | undefined;
/** True while a source is being read, so pages can say so instead of "No scheme loaded". */
let loading = true;
/** The unsaved view: the scheme designer's query, loaded without saving. */
let unsaved: string | undefined;
let inflight: AbortController | undefined;
/** The Turtle fetched for the URL tab, and the URL it came from. */
let fetched: { url: string; text: string } | undefined;

const errorText = (e: unknown) => e instanceof ParseError ? `${e.line ? `Line ${e.line}: ` : ''}${e.message}`
  : e instanceof SparqlError ? e.message : String(e instanceof Error ? e.message : e);

function setOptions(sel: HTMLSelectElement, field: HTMLElement, opts: [string, string][], value: string) {
  sel.innerHTML = opts.map(([v, l]) => `<option value="${v.replace(/"/g, '&quot;')}">${l.replace(/</g, '&lt;')}</option>`).join('');
  sel.value = value;
  field.hidden = opts.length < 2;
}

function fillExamples() {
  exampleSel.innerHTML =
    EXAMPLES.map(e => `<option value="${e.id}">${e.label}</option>`).join('') +
    `<option value="custom"${state.source === 'custom' ? '' : ' hidden'}>${(state.fileName ?? 'Your Turtle').replace(/</g, '&lt;')}</option>`;
  exampleSel.value = state.source;
}

function showStatus(text: string, error = false) {
  status.classList.toggle('error', error);
  status.textContent = text;
  if (page === 'open') openStatus(pageEl, text, error);
}

/** Shows a vocabulary built by `make`, rebuilding it once if the preferred language is absent. */
function show(make: (lang: string) => Vocab, rootIri: string | undefined, note: string, view?: ViewResult) {
  vocab = make(state.lang);
  if (vocab.languages.length && !vocab.languages.includes(state.lang)) {
    state.lang = vocab.languages.includes('en') ? 'en' : vocab.languages[0];
    vocab = make(state.lang);
  }
  setOptions(langSel, $('lang-field'), vocab.languages.map(l => [l, l]), state.lang);
  // What this scheme was last shown with, in this browser.
  const m = memory();
  if (m?.order && m.order !== state.order) state.order = m.order;
  if (m?.density && m.density !== state.density) state.density = m.density;
  if (m?.view && m.view !== state.view) setView(m.view, false);
  const owl = vocab.style === 'owl', classes = owl && state.owlTree === 'classes';
  tree = classes ? buildClassTree(vocab, rootIri, { order: state.order }) : buildTree(vocab, rootIri, { order: state.order });
  showTreeChoice(owl);
  canvas.legend = classes ? ['subclass', '2nd superclass', 'object property'] : owl ? ['child', '2nd parent', 'link'] : ['narrower', '2nd broader', 'related'];
  relatedLabel.title = classes ? 'Show every object property between classes' : owl ? 'Show every domain, range and equivalence link' : 'Show all skos:related links';
  currentView = view;
  if (view) nameFields(view.names);
  if (view) decorate(tree, vocab, view, state.lang);
  canvas.tree = tree;
  // The properties a view gives parts to name the details panel's rows and List's columns.
  const named = view && !owl ? [...PARTS.flatMap(p => view.roles[p]), ...view.list].filter(p => !isPathKey(p)) : [];
  void loadTerms(sourceKey() || undefined, state.lang, named).then(changed => {
    if (!changed || !vocab || !tree) return;
    renderPanel(panel, vocab, tree, tree.root, currentView, panelOpts());
    if (redrawsWithData()) renderPage();
  });
  // Compact and layered are wide; fitting the whole tree makes it unreadable, so start two levels deep.
  if (state.view !== 'nested') canvas.expandToDepth(2);
  onCanvasShown();
  renderPanel(panel, vocab, tree, tree.root, view, panelOpts());
  loading = false;
  const n = conceptsOf(tree).length;
  const noun = (k: number) => classes ? (k === 1 ? 'class' : 'classes') : owl ? (k === 1 ? 'term' : 'terms') : members(vocab, k);
  rememberRecent(tree, n, noun(n));
  onDataChanged();
  showStatus(`${n} ${noun(n)} · ${note}`, !n);
  save();
}

/** Adds what was just shown to the recent list on the Open screen. */
function rememberRecent(t: Tree, n: number, what: string) {
  const key = sourceKey(), item = state.open[key];
  if (!key) return;
  const entry = { label: t.nodes.get(t.root)!.label, note: `${n} ${what}`, item };
  if (state.mode === 'sparql') noteRecent({ ...entry, kind: state.via === 'sqlib' ? 'sqlib' : 'endpoint', ref: key });
  else if (state.mode === 'url') noteRecent({ ...entry, kind: 'url', ref: state.url });
  else if (state.source !== 'custom') noteRecent({ ...entry, kind: 'example', ref: state.source });
  else noteRecent({ ...entry, kind: 'text', ref: state.fileName ?? 'pasted', label: state.fileName ?? entry.label, text: state.text });
}

/** Clears the canvas and the panel, so nothing from another source is shown under this one's name. */
function clearShown() {
  vocab = tree = currentView = undefined;
  canvas.tree = undefined;
  panel.innerHTML = '';
  onDataChanged();
}

/** Shows what was last loaded from the current source, if anything. Returns false when nothing was. */
function apply(): boolean {
  const l = loadedBy.get(sourceKey());
  if (!l) return false;
  const prefixes = prefixesOf(l, declaredFor(l.key));
  const rootLabel = l.item.kind === 'class' ? classLabelsBy.get(l.key)?.get(l.item.iri) : undefined;
  show(lang => vocabOf(l, prefixes, lang, rootLabel), l.item.kind === 'unschemed' ? undefined : l.item.iri,
    `${l.viewName ? `${l.viewName} · ` : ''}loaded in ${l.ms < 1000 ? `${Math.round(l.ms)} ms` : `${(l.ms / 1000).toFixed(1)} s`}`,
    l.item.kind === 'ontology' ? ONTOLOGY_VIEW : l.view);
  return true;
}

/** Reads the current source: loads Turtle into a store when it is in the page, then lists what the source holds and opens an item. */
async function connect() {
  const key = sourceKey();
  inflight?.abort();
  const ctl = inflight = new AbortController();
  renderItems();
  renderViews();
  renderContext();
  if (!key) { loading = false; showStatus(''); onDataChanged(); return; }
  loading = true;
  showStatus(kindOf(key) === 'page' ? 'Reading…' : 'Connecting…');
  const t0 = performance.now();
  let contents: Contents;
  try {
    if (state.mode === 'turtle') await openStore(key, [{ content: state.text, graph: `urn:wrybill:page:${state.source}` }]);
    if (state.mode === 'url') {
      // The store is registered before its files arrive, so a page that queries it meanwhile
      // waits for them.
      const [first, ...more] = shippedFiles(state.url);
      await openStore(key, (async () => {
        const docs = [{ content: await fetchUrl(first, ctl.signal), graph: first, baseIri: first }];
        for (const u of more) {
          const res = await fetch(u, { signal: ctl.signal });
          if (!res.ok) throw new Error(`Could not load ${u}: ${res.status}`);
          docs.push({ content: await res.text(), graph: u, baseIri: u });
        }
        return docs;
      })());
    }
    resetPart('discover');
    contents = await discover(scoped('discover', runnerFor(key)), state.lang, ctl.signal);
  } catch (e) {
    if ((e as Error).name === 'AbortError' || ctl !== inflight) return;
    showStatus(errorText(e), true);
    loading = false;
    onDataChanged();
    return;
  }
  if (ctl !== inflight) return;
  contentsBy.set(key, contents);
  // An endpoint is asked what it runs, for the Data page, once per page load.
  if (kindOf(key) === 'direct' && !knownFacts.has(key)) void probeStore(key, runnerFor(key)).then(() => { if (page === 'open' && key === sourceKey()) renderPage(); }, () => undefined);
  forgetModel(key);
  drawModelNav();
  void labelClasses(key, contents);
  renderItems();
  if (page === 'views' || page === 'open' || page === 'model') renderPage();
  // A scheme the address named before the contents were known comes first.
  const named: Item | undefined = wantScheme ? { kind: 'scheme', iri: wantScheme } : undefined;
  wantScheme = undefined;
  const want = named && holds(contents, named) ? named : state.open[key];
  void openItem(want && holds(contents, want) ? want : firstItem(contents), performance.now() - t0);
}

/** Labels of the classes each source holds, from the label cache, by source key. */
const classLabelsBy = new Map<string, Map<string, string>>();

/** Fetches the labels of a source's classes, then redraws what names them. */
async function labelClasses(key: string, contents: Contents) {
  if (!contents.classes.length) return;
  const found = await labelsFor(key, contents.classes.map(c => c.iri), state.lang).catch(() => new Map<string, string>());
  if (!found.size || contentsBy.get(key) !== contents) return;
  classLabelsBy.set(key, found);
  if (key !== sourceKey()) return;
  renderItems();
  if (page === 'open') renderPage();
  const item = state.open[key];
  // The open class is the root of what is drawn, so its label is drawn again.
  if (item?.kind === 'class' && found.has(item.iri) && loadedBy.get(key)?.item.iri === item.iri) apply();
}

/** A class's label from the label cache; until it arrives, its prefixed name or IRI. */
function classLabel(key: string, iri: string): { label: string; unlabelled: boolean } {
  const label = classLabelsBy.get(key)?.get(iri);
  return label ? { label, unlabelled: false } : { label: compact(iri, { ...wellKnownPrefixes(), ...declaredFor(key) }) ?? iri, unlabelled: true };
}

/** The label the discover queries or the label cache gave an item. */
function itemLabel(key: string, item: Item): string {
  const c = contentsBy.get(key);
  if (item.kind === 'class') return classLabel(key, item.iri).label;
  const found = item.kind === 'scheme' ? c?.schemes.find(s => s.iri === item.iri) : item.kind === 'ontology' ? c?.ontologies.find(o => o.iri === item.iri) : undefined;
  return found?.label ?? (item.kind === 'unschemed' ? 'All concepts' : item.iri);
}

/** Whether a source lists the concepts in no scheme: it has no schemes or ontologies, and has concepts or no classes at all. */
const listsUnschemed = (c: Contents) => !c.schemes.length && !c.ontologies.length && (!c.classes.length || c.classes.some(k => k.iri === SKOS_CONCEPT));
const SKOS_CONCEPT = 'http://www.w3.org/2004/02/skos/core#Concept';

/** Runs an item's closure query on the current source and shows the result. `spent` is time already spent reading the source. */
async function openItem(item: Item, spent = 0) {
  const key = sourceKey();
  inflight?.abort();
  const ctl = inflight = new AbortController();
  if (!sameItem(state.open[key], item)) { state.viewId = undefined; unsaved = undefined; }
  state.open[key] = item;
  save();
  renderItems(item);
  renderViews();
  const { query, name } = item.kind === 'scheme' || item.kind === 'class' ? currentQuery() : {};
  const label = itemLabel(key, item);
  loading = true;
  showStatus(`Loading ${label}…`);
  const t0 = performance.now();
  try {
    resetPart('closure');
    const l = await loadItem(scoped('closure', runnerFor(key)), item, { signal: ctl.signal, query, pageSize: pageSizeFor(key), onProgress: n => showStatus(`Loading ${label}… ${n}`) });
    if (ctl !== inflight) return;
    loadedBy.set(key, { ...l, key, ms: spent + performance.now() - t0, viewName: name });
  } catch (e) {
    if ((e as Error).name !== 'AbortError' && ctl === inflight) { showStatus(errorText(e), true); loading = false; onDataChanged(); }
    return;
  }
  apply();
  if (wantDesign) openDesign();
}

// ---------- contents list ----------

const itemList = $<HTMLDivElement>('items');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** Lists what the current source holds, schemes, ontologies and classes in their own groups, with the open item selected. */
function renderItems(selected = state.open[sourceKey()]) {
  const c = contentsBy.get(sourceKey());
  if (!c) { itemList.innerHTML = ''; return; }
  const option = (item: Item, label: string, unlabelled: boolean, n: string, tip: string) =>
    `<button class="scheme" role="option" data-kind="${item.kind}" data-iri="${esc(item.iri)}" aria-selected="${sameItem(item, selected)}" title="${esc(item.iri)}">` +
    `<span class="name${unlabelled ? ' iri' : ''}">${esc(label)}</span>${n ? `<span class="n" title="${tip}">${n}</span>` : ''}</button>`;
  const groups: [string, string[]][] = [];
  if (c.schemes.length) groups.push(['Schemes', c.schemes.map(s => option({ kind: 'scheme', iri: s.iri }, s.label, s.unlabelled, String(s.concepts), 'Concepts with skos:inScheme'))]);
  if (c.ontologies.length) groups.push(['Ontologies', c.ontologies.map(o => option({ kind: 'ontology', iri: o.iri }, o.label, o.unlabelled, String(o.terms), 'Classes and properties'))]);
  if (listsUnschemed(c)) groups.push(['', [option(UNSCHEMED, 'All concepts', false, '', '')]]);
  if (c.classes.length) groups.push(['Classes', c.classes.map(k => {
    const { label, unlabelled } = classLabel(sourceKey(), k.iri);
    return option({ kind: 'class', iri: k.iri }, label, unlabelled, String(k.instances), 'Instances');
  })]);
  itemList.innerHTML = groups.map(([title, opts]) =>
    (groups.length > 1 && title ? `<div class="group eyebrow" role="presentation">${title}</div>` : '') + opts.join('')).join('');
}

itemList.addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLElement>('[data-iri]');
  if (b) void openItem({ kind: b.dataset.kind as Item['kind'], iri: b.dataset.iri! });
});

// ---------- views ----------

const viewRow = $('view-row'), viewSel = $<HTMLSelectElement>('view-sel');

/** The scheme or class open in the current source, which views apply to. */
const openViewItem = (): { kind: 'scheme' | 'class'; iri: string } | undefined => {
  const item = state.open[sourceKey()];
  return (item?.kind === 'scheme' || item?.kind === 'class') && contentsBy.has(sourceKey()) ? { kind: item.kind, iri: item.iri } : undefined;
};
/** The IRI of the scheme or class open in the current source, which views are saved against. */
const openScheme = (): string | undefined => openViewItem()?.iri;

function currentQuery(): { query?: string; name?: string } {
  if (state.viewId === 'unsaved' && unsaved) return { query: unsaved, name: 'Unsaved view' };
  const item = openViewItem();
  const v = item ? viewsFor(item).find(v => v.id === state.viewId) : undefined;
  return v ? { query: v.query, name: v.name } : {};
}

function renderViews() {
  const scheme = openScheme();
  viewRow.hidden = !scheme;
  // The scheme designer belongs to the scheme it was opened for.
  const designing = designedScheme();
  if (designing && (designing.source !== sourceKey() || designing.scheme !== scheme)) closeSchemeDesigner();
  drawDesignButtons();
  const item = openViewItem();
  if (!item) return;
  const views = viewsFor(item);
  if (state.viewId && state.viewId !== 'unsaved' && !views.some(v => v.id === state.viewId)) state.viewId = undefined;
  viewSel.innerHTML = '<option value="">All properties</option>' +
    (unsaved && state.viewId === 'unsaved' ? '<option value="unsaved">Unsaved view</option>' : '') +
    views.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('');
  viewSel.value = state.viewId ?? '';
}

viewSel.addEventListener('change', () => {
  state.viewId = viewSel.value || undefined;
  save();
  const item = openViewItem();
  if (item) void openItem(item);
});

// ---------- source tabs ----------

const endpointInput = $<HTMLInputElement>('endpoint');
const tabs = [...document.querySelectorAll<HTMLButtonElement>('.tabs [role=tab]')];

function setMode(mode: State['mode']) {
  state.mode = mode;
  tabs.forEach(t => t.setAttribute('aria-selected', String(t.dataset.mode === mode)));
  $('pane-turtle').hidden = mode !== 'turtle';
  $('pane-sparql').hidden = mode !== 'sparql';
  $('pane-url').hidden = mode !== 'url';
  save();
}

/** Shows the current source: what was last loaded from it, or reads it. */
function useSource() {
  inflight?.abort();
  renderItems();
  renderViews();
  if (apply()) return;
  const empty = state.mode === 'sparql' && state.via === 'direct' && !state.endpoint ? endpointInput
    : state.mode === 'url' && !state.url ? urlInput : undefined;
  loading = !empty;
  clearShown();
  if (empty) { showStatus(''); empty.focus(); return; }
  void connect();
}

tabs.forEach(t => t.addEventListener('click', () => {
  const mode = t.dataset.mode as State['mode'];
  if (mode === state.mode) return;
  setMode(mode);
  useSource();
}));

const viaButtons = [...document.querySelectorAll<HTMLButtonElement>('#via-seg button')];
function setVia(via: State['via']) {
  state.via = via;
  viaButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.via === via)));
  $('ep-form').hidden = via !== 'direct';
  $('sqlib-form').hidden = via !== 'sqlib';
  save();
}
viaButtons.forEach(b => b.addEventListener('click', () => {
  const via = b.dataset.via as State['via'];
  if (via === state.via) return;
  setVia(via);
  useSource();
}));
if (SQLIB) {
  const info = sourceInfo(SQLIB_KEY);
  $('via-seg').hidden = false;
  $('via-sqlib').title = info.detail;
  $('sqlib-name').textContent = info.name;
  $('sqlib-name').title = info.detail;
}

/** Connects the SPARQL tab to an endpoint, reading its contents again. */
function useEndpoint(url: string) {
  if (!url) return;
  inflight?.abort();
  setMode('sparql');
  setVia('direct');
  state.endpoint = endpointInput.value = url;
  forget(url);
  save();
  void connect();
}

/** Connects the SPARQL tab to the sqlib server, reading its contents again. */
function useSqlib() {
  inflight?.abort();
  setMode('sparql');
  setVia('sqlib');
  forget(SQLIB_KEY);
  void connect();
}


// ---------- Turtle source ----------

let typing = 0;
ttl.addEventListener('input', () => {
  state.text = ttl.value;
  if (state.source !== 'custom') { state.source = 'custom'; state.fileName = undefined; fillExamples(); }
  forget('page:custom');
  clearTimeout(typing);
  typing = window.setTimeout(() => void connect(), 350);
});

exampleSel.addEventListener('change', () => openExample(exampleSel.value));

/** Puts Turtle in the editor as the custom source and reads it. */
function openText(text: string, fileName?: string) {
  inflight?.abort();
  state.text = ttl.value = text;
  state.source = 'custom';
  state.fileName = fileName;
  delete state.open['page:custom'];
  forget('page:custom');
  fillExamples();
  setMode('turtle');
  void connect();
}

/** Opens a bundled example in the editor. */
function openExample(id: string) {
  const ex = EXAMPLES.find(e => e.id === id);
  if (!ex) return;
  state.source = ex.id;
  state.text = ttl.value = ex.text;
  fillExamples();
  setMode('turtle');
  useSource();
}

const fileInput = $<HTMLInputElement>('file');
$('open').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const f = fileInput.files?.[0];
  if (!f) return;
  openText(await f.text(), f.name);
  fileInput.value = '';
});

// ---------- URL source ----------

const urlInput = $<HTMLInputElement>('url');
const urlTtl = $<HTMLTextAreaElement>('url-ttl');

/** A GitHub page for a file (github.com/…/blob/…) becomes its raw file. */
function rawUrl(u: string): string {
  const m = u.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : u;
}

/** The Turtle at a URL, fetched once per URL until Load is pressed again. */
const BUILDER_DATA_KEY = 'page:index-builder-data';
let builderDataOpened = false;

/** Opens the index builder's own data (wrybill.json `indexBuilder.data`) once per page load; returns its key. */
function builderData(urls: string[]): string {
  if (!builderDataOpened) {
    builderDataOpened = true;
    const docs = Promise.all(urls.map(async u => {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`${u}: ${r.status}`);
      return { content: await r.text(), graph: u, baseIri: u, ...(/\.nt$/.test(u) ? { format: 'application/n-triples' } : {}) };
    }));
    openStore(BUILDER_DATA_KEY, docs).catch(e => { builderDataOpened = false; console.error(`Index builder data: ${(e as Error).message}`); });
  }
  return BUILDER_DATA_KEY;
}

/**
 * The index builder's data when the reader chose their own in place of the site's example: files
 * read into a store in the page, or a SPARQL endpoint. Held for this page load.
 */
const BUILDER_FILES_KEY = 'page:index-builder-files';
let builderOwn: { kind: 'files'; name: string } | { kind: 'endpoint'; url: string } | undefined;

/** The media type for a data file, from its extension; Turtle for any other. */
function fileFormat(name: string): string | undefined {
  const ext = name.toLowerCase().split('.').pop();
  return ext === 'nt' ? 'application/n-triples'
    : ext === 'rdf' || ext === 'owl' || ext === 'xml' ? 'application/rdf+xml'
      : ext === 'jsonld' || ext === 'json' ? 'application/ld+json' : undefined;
}

function chooseBuilderData(c: DataChoice) {
  if (c.kind === 'example') builderOwn = undefined;
  else if (c.kind === 'endpoint') builderOwn = { kind: 'endpoint', url: c.url };
  else {
    const docs = Promise.all(c.files.map(async f => {
      const format = fileFormat(f.name);
      return { content: await f.text(), graph: `urn:wrybill:file:${encodeURIComponent(f.name)}`, label: f.name, ...(format ? { format } : {}) };
    }));
    openStore(BUILDER_FILES_KEY, docs).catch(e => showStatus(`Data: ${(e as Error).message}`, true));
    builderOwn = { kind: 'files', name: c.files.length === 1 ? c.files[0].name : `${c.files.length} files` };
  }
  route();
}

async function fetchUrl(url: string, signal: AbortSignal): Promise<string> {
  if (fetched?.url === url) return fetched.text;
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    // A network error from fetch is usually the server refusing cross-origin requests.
    throw new Error('Not reachable from this page (CORS or network)');
  }
  if (!res.ok) throw new Error(`Could not load: ${`${res.status} ${res.statusText}`.trim()}`);
  fetched = { url, text: await res.text() };
  urlTtl.value = fetched.text;
  return fetched.text;
}

/** Fetches a Turtle file into the URL tab and reads it. */
function loadUrl(u: string) {
  const url = rawUrl(u.trim());
  if (!url) return;
  inflight?.abort();
  setMode('url');
  urlInput.value = state.url = url;
  fetched = undefined;
  forget(`url:${url}`);
  save();
  void connect();
}


langSel.addEventListener('change', () => { state.lang = langSel.value; apply(); });

// ---------- toolbar ----------

const viewButtons = [...document.querySelectorAll<HTMLButtonElement>('#layout-seg button')];
function setView(v: View, chosen = true) {
  // Compact and layered are wide; the whole tree fitted to the window is unreadable, so they start two levels deep.
  const fromNested = state.view === 'nested' && v !== 'nested';
  state.view = v;
  canvas.view = v;
  if (fromNested) canvas.expandToDepth(2);
  viewButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
  if (chosen) remember({ view: v });
  save();
  writeCanvasUrl();
}
viewButtons.forEach(b => b.addEventListener('click', () => setView(b.dataset.view as View)));

/**
 * The canvas page's address records its state, so the back button and a copied link return
 * to the same place: `layout`, the selected concept (`at`) and, when the canvas is focused on
 * a subtree, `focus`. A link is written, never navigated: the page stays where it is.
 */
function writeCanvasUrl() {
  if (page !== 'canvas' || !tree) return;
  const p = new URLSearchParams();
  if (state.view !== 'nested') p.set('layout', state.view);
  const focused = canvas.focused;
  if (focused) p.set('focus', focused);
  const sel = canvas.selected;
  if (sel && sel !== tree.root && sel !== focused) p.set('at', sel);
  const q = p.toString();
  const href = siteHref(q ? `/?${q}` : '/');
  if (location.pathname + location.search !== href) history.replaceState(null, '', href);
}

/** The Model link shows when the source has an ontology or typed resources to draw. */
function drawModelNav() {
  const c = contentsBy.get(sourceKey());
  $('nav-model').hidden = !c || (!c.ontologies.length && !c.classes.length);
}

const treeSeg = $('owl-tree'), treeButtons = [...treeSeg.querySelectorAll<HTMLButtonElement>('button')];
const relatedLabel = relatedBox.closest('label')!;
function showTreeChoice(owl: boolean) {
  treeSeg.hidden = !owl;
  $('nav-ontology').hidden = !owl;
  treeButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tree === state.owlTree)));
}
treeButtons.forEach(b => b.addEventListener('click', () => {
  if (b.dataset.tree === state.owlTree) return;
  state.owlTree = b.dataset.tree as State['owlTree'];
  save();
  apply();
}));

relatedBox.addEventListener('change', () => { state.related = canvas.related = relatedBox.checked; save(); });
const canvasMenu = $<HTMLDetailsElement>('canvas-menu');
$('expand').addEventListener('click', () => { canvasMenu.open = false; canvas.expandAll(); });
$('collapse').addEventListener('click', () => { canvasMenu.open = false; canvas.collapseAll(); });
$('fit').addEventListener('click', () => canvas.fit());

// Sibling order, shared with Browse and List.
const orderButtons = [...document.querySelectorAll<HTMLButtonElement>('#order-seg button')];
function drawOrder() {
  orderButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.order === state.order)));
}
orderButtons.forEach(b => b.addEventListener('click', () => setOrder(b.dataset.order as SiblingOrder)));

// The path above a focused canvas: the ancestors as crumbs, then the concept in focus.
const pathBar = $('canvas-path');
function drawPath() {
  const f = canvas.focused;
  pathBar.hidden = !f || !tree;
  if (!f || !tree) { pathBar.innerHTML = ''; return; }
  const t = tree;
  pathBar.innerHTML = ancestorsOf(t, f).map(c =>
    `<button class="crumb" data-go="${esc(c)}">${esc(t.nodes.get(c)!.label)}</button><span class="sep">›</span>`).join('') +
    `<b>${esc(t.nodes.get(f)!.label)}</b>`;
}
pathBar.addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLElement>('[data-go]');
  if (!b || !tree) return;
  canvas.focusOn(b.dataset.go === tree.root ? null : b.dataset.go!);
});
// The canvas also fires the native focus event; only its own carries a detail.
canvas.addEventListener('focus', e => {
  if (!(e instanceof CustomEvent)) return;
  drawPath();
  writeCanvasUrl();
});
// Escape leaves focus when nothing else is being typed or chosen.
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || page !== 'canvas' || !canvas.focused) return;
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
  if (typing || document.querySelector('details.menu[open]')) return;
  canvas.focusOn(null);
});
// The open cards are remembered per scheme while the set is small.
canvas.addEventListener('expand', e => {
  const ids = (e as CustomEvent<{ ids: string[] }>).detail.ids;
  remember({ expanded: ids.length < 500 ? ids : undefined });
});

/**
 * Copies the address of this canvas: layout, focus and selection from `writeCanvasUrl`, plus the
 * open cards as `open` (their ids) while fewer than 200 are open, else the level open throughout as `depth`.
 */
$('copy-link').addEventListener('click', () => {
  if (!tree) return;
  const b = $<HTMLButtonElement>('copy-link'), label = b.querySelector('span')!;
  canvasMenu.open = false;
  writeCanvasUrl();
  const u = new URL(location.href);
  const root = canvas.focused ?? tree.root;
  const open = canvas.expanded.filter(id => id !== root);
  if (open.length < 200) u.searchParams.set('open', open.join(',')); else u.searchParams.set('depth', String(canvas.expandedDepth));
  history.replaceState(null, '', u);
  const was = label.textContent;
  navigator.clipboard?.writeText(location.href).then(() => {
    label.textContent = 'Copied';
    setTimeout(() => { label.textContent = was; }, 1200);
  }, () => {});
});

/** Pending `?focus=`, `open=`, `depth=` and `at=` for the canvas, applied once the data is in. */
let pendingCanvas: URLSearchParams | undefined;

/** Applies the canvas page's address: focus first, then the open cards, then the selected concept. */
function applyCanvasParams(params: URLSearchParams) {
  if (!vocab || !tree) { pendingCanvas = params; return; }
  pendingCanvas = undefined;
  const focus = params.get('focus');
  const target = focus && tree.nodes.has(focus) ? focus : null;
  if (target !== canvas.focused) canvas.focusOn(target);
  const open = params.get('open'), depth = params.get('depth');
  if (open) canvas.expanded = open.split(',');
  else if (depth && /^\d+$/.test(depth)) canvas.expandToDepth(+depth);
  const at = params.get('at');
  if (at && tree.nodes.has(at)) {
    void canvas.reveal(at);
    setTimeout(() => { if (vocab && tree) renderPanel(panel, vocab, tree, at, currentView, panelOpts()); }, 0);
  }
}

/** After the canvas gets a tree: the order control, the path and any pending address. */
function onCanvasShown() {
  drawOrder();
  drawPath();
  if (pendingCanvas) applyCanvasParams(pendingCanvas);
}
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const fileStem = () => tree?.nodes.get(tree.root)!.label.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'vocab';
$('export').addEventListener('click', () => {
  if (!tree) return;
  $<HTMLDetailsElement>('export-menu').open = false;
  download(new Blob([canvas.toSVG({ theme: effectiveTheme(), colors: currentColors() })], { type: 'image/svg+xml' }), `${fileStem()}-${state.view}.svg`);
});
$('export-md').addEventListener('click', () => {
  if (!tree) return;
  $<HTMLDetailsElement>('export-menu').open = false;
  download(new Blob([renderMarkdown(tree)], { type: 'text/markdown' }), `${fileStem()}.md`);
});

// ---------- details panel toggle ----------

const panelBtn = $<HTMLButtonElement>('panel-btn');
function drawPanel() {
  panel.hidden = !state.panel;
  panelBtn.setAttribute('aria-pressed', String(state.panel));
}
panelBtn.addEventListener('click', () => { state.panel = !state.panel; save(); drawPanel(); setTimeout(() => canvas.fit(), 50); });

// A copy button anywhere copies its IRI and says so for a moment.
document.addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLButtonElement>('[data-copy]');
  if (!b) return;
  const done = () => { b.classList.add('copied'); b.title = 'Copied'; setTimeout(() => { b.classList.remove('copied'); b.title = 'Copy IRI'; }, 1200); };
  navigator.clipboard?.writeText(b.dataset.copy!).then(done, () => {
    const r = document.createRange(); r.selectNodeContents(b.previousElementSibling ?? b); getSelection()?.removeAllRanges(); getSelection()?.addRange(r);
  });
});

// Menus close on a click elsewhere or on Escape.
document.addEventListener('click', e => {
  for (const m of document.querySelectorAll<HTMLDetailsElement>('details.menu[open]')) if (!m.contains(e.target as Node)) m.open = false;
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll<HTMLDetailsElement>('details.menu[open]').forEach(m => { m.open = false; }); });

// ---------- filter ----------

const q = $<HTMLInputElement>('q');
const qcount = $<HTMLOutputElement>('qcount');
const qprev = $<HTMLButtonElement>('qprev'), qnext = $<HTMLButtonElement>('qnext'), qshow = $<HTMLButtonElement>('qshow');

function showCount(position?: number) {
  const n = canvas.filterMatches.length;
  const on = q.value.trim() !== '';
  qcount.value = !on ? '' : !n ? 'No matches' : position ? `${position} / ${n}` : `${n} match${n === 1 ? '' : 'es'}`;
  qprev.disabled = qnext.disabled = qshow.disabled = !n;
}
let filtering = 0;
q.addEventListener('input', () => {
  clearTimeout(filtering);
  filtering = window.setTimeout(() => { canvas.filter = q.value; showCount(); }, 120);
});
async function step(dir: 1 | -1) {
  clearTimeout(filtering);
  canvas.filter = q.value;
  const id = await canvas.nextMatch(dir);
  if (id) showCount(canvas.filterMatches.indexOf(id) + 1);
}
q.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
  if (e.key === 'Escape') { q.value = ''; canvas.filter = ''; showCount(); }
});
qnext.addEventListener('click', () => step(1));
qprev.addEventListener('click', () => step(-1));
$<HTMLInputElement>('qdefs').addEventListener('change', e => { canvas.filterDefinitions = (e.target as HTMLInputElement).checked; showCount(); });
qshow.addEventListener('click', () => canvas.expandToMatches());
canvas.addEventListener('filter', () => showCount());
document.addEventListener('keydown', e => {
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
  // The document page has its own filter.
  const box = page === 'canvas' ? q : page === 'ontology' ? document.getElementById('odoc-q') as HTMLInputElement | null
    : page === 'browse' ? document.querySelector<HTMLInputElement>('[data-jump]') : page === 'search' ? document.querySelector<HTMLInputElement>('.s-input') : null;
  if (e.key === '/' && !typing && box) { e.preventDefault(); box.focus(); box.select(); }
});

// ---------- details panel ----------

/** The panel's options on the canvas page: the language drawn and the way to change it. */
const panelOpts = (): PanelOptions => ({ lang: state.lang, setLang: l => openHooks.setLang(l), labels: iris => labelsFor(sourceKey(), iris, state.lang), labelNow: iri => labelNow(sourceKey(), iri, state.lang) });

canvas.addEventListener('select', e => {
  if (vocab && tree) renderPanel(panel, vocab, tree, (e as CustomEvent<{ id: string }>).detail.id, currentView, panelOpts());
  writeCanvasUrl();
});
panel.addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLElement>('[data-go]');
  if (!b || !vocab || !tree) return;
  e.preventDefault();
  canvas.reveal(b.dataset.go!);
  renderPanel(panel, vocab, tree, b.dataset.go!, currentView, panelOpts());
});

// ---------- scheme designer ----------

const designBtn = $<HTMLButtonElement>('design-btn');
/** Set when the designer should open once the scheme is loaded: from /build, "Design view…" or a saved view's Edit. */
let wantDesign = false;
/** The scheme Browse's address names, until the source's contents are known. */
let wantScheme: string | undefined;

/** Shows the Design buttons for a SKOS scheme or a class, pressed while its designer is open. */
function drawDesignButtons() {
  designBtn.hidden = !openScheme();
  const open = String(schemeDesignerOpen());
  document.querySelectorAll('.design-btn').forEach(b => b.setAttribute('aria-pressed', open));
}

/** Opens the view designer for the open scheme or class, or once it is loaded. */
function openDesign() {
  const item = openViewItem();
  if (loading) { wantDesign = true; return; }
  wantDesign = false;
  if (!item) return;
  const key = sourceKey();
  openSchemeDesigner({
    source: key,
    scheme: item.iri,
    schemeLabel: itemLabel(key, item),
    members: item.kind === 'class' ? 'type' : 'scheme',
    page: () => (page === 'browse' || page === 'list' ? page : 'canvas'),
    prefixes: () => vocab?.prefixes ?? {},
    inUse: () => ({ id: state.viewId ?? '', ...currentQuery() }),
    async preview(query) {
      state.viewId = 'unsaved';
      unsaved = query;
      save();
      keepCanvas();
      await openItem(item);
      return status.classList.contains('error') ? status.textContent || 'Not loaded' : undefined;
    },
    use(id) {
      state.viewId = id || undefined;
      save();
      keepCanvas();
      void openItem(item);
    },
    adopt(id, name) {
      state.viewId = id;
      unsaved = undefined;
      const l = loadedBy.get(key);
      if (l) l.viewName = name;
      save();
      renderViews();
      if (page === 'list') renderPage();
    },
    closed: drawDesignButtons,
    focusSample: () => [...(vocab?.concepts.values() ?? [])].filter(c => !c.group).slice(0, 1000).map(c => ({ iri: c.iri, label: c.label })),
  });
  drawDesignButtons();
}

function toggleDesign() {
  if (schemeDesignerOpen()) closeSchemeDesigner(); else openDesign();
  drawDesignButtons();
}
designBtn.addEventListener('click', toggleDesign);

/** Keeps the canvas where it is across a reload: the focus, the open cards and the selection. */
function keepCanvas() {
  if (page !== 'canvas' || !tree) return;
  const p = new URLSearchParams();
  if (canvas.focused) p.set('focus', canvas.focused);
  p.set('open', canvas.expanded.join(','));
  if (canvas.selected) p.set('at', canvas.selected);
  pendingCanvas = p;
}

// ---------- routing ----------

const appEl = document.querySelector<HTMLElement>('.app')!, pageEl = $('page');
type Page = 'canvas' | 'open' | 'browse' | 'list' | 'ontology' | 'model' | 'search' | 'resource' | 'form' | 'index-builder' | 'views' | 'styles' | 'site';
const DOC_PAGES: Page[] = ['open', 'browse', 'list', 'ontology', 'model', 'search', 'resource', 'form', 'index-builder', 'views', 'styles', 'site'];
/** With a site (site.ts), what the site draws at the current path. */
let siteNow: SiteRoute | undefined;
/** Counts the pages drawn, so a page that finishes loading after the visitor left draws nothing. */
let drawn = 0;
let page: Page = 'canvas';

const dataset = (): Dataset | undefined =>
  vocab && tree ? {
    vocab, tree, view: currentView, viewName: loadedBy.get(sourceKey())?.viewName, lang: state.lang, order: state.order, density: state.density, setOrder, setDensity, setLang: l => openHooks.setLang(l), labels: panelOpts().labels, labelNow: panelOpts().labelNow,
    design: openScheme() ? { open: schemeDesignerOpen(), toggle: toggleDesign } : undefined,
  } : undefined;

/** The window title names what is open; the Data button in the top bar is the way to change it. */
function renderContext() {
  // A site names the page by its link in the top bar (site.ts).
  const site = deployment()?.site;
  if (site) { markSiteLink(site, currentPath().replace(/\/+$/, '') || '/'); return; }
  const root = loadedBy.get(sourceKey()) && tree ? tree.nodes.get(tree.root) : undefined;
  // The Jena-Lucene search reads the endpoint's indexes, not the scheme open on the canvas.
  if (page === 'search' && scopeParam() === 'lucene') document.title = 'Search · wrybill';
  else document.title = root ? `${root.label} · wrybill` : 'wrybill';
}

/** Whether the current page shows the loaded data, and so is drawn again when it changes. The Lucene search reads the endpoint's index instead. */
const redrawsWithData = () => page !== 'canvas' && page !== 'styles' && page !== 'site' && !(page === 'search' && scopeParam() === 'lucene');

/** Redraws the current document page when the data under it changes. */
function onDataChanged() {
  renderContext();
  if (redrawsWithData()) renderPage();
}

const scopeParam = (): Scope => {
  // A deployment that fixes the Jena-Lucene scope offers no other.
  if (fixedLucene(luceneEndpoint())) return 'lucene';
  const s = new URLSearchParams(location.search).get('scope');
  return s === 'sparql' || s === 'lucene' ? s : 'browser';
};

/** The search last used, which the Search link in the nav opens. */
let lastSearch = '/search';

/** The last resource viewed, which the Resource link in the nav opens. */
let lastResource: string | undefined;
/** The last page other than a resource page, which a resource page links back to. */
let lastPage: { href: string; label: string } | undefined;

/** Whether the URL tab holds the deployment's demo data. */
const demoOpen = () => !!deployment()?.demo && state.mode === 'url' && state.url === deployment()?.data?.[0];

/**
 * What Jena-Lucene searches. A deployment that sets lucene.fixed always searches its own endpoint
 * (lucene.endpoint, else endpoint), whatever source the stored state holds. Otherwise: the source
 * when the SPARQL tab is in use (an endpoint or the sqlib server), else the deployment's
 * lucene.endpoint. A deployment with a demo pairs that endpoint with the demo's data, so other
 * data in the browser has none.
 */
const luceneEndpoint = () => fixedLuceneEndpoint()
  || (state.mode === 'sparql' && sourceKey())
  || (deployment()?.demo && !demoOpen() ? undefined : deployment()?.lucene?.endpoint) || undefined;

function renderPage() {
  const draw = ++drawn;
  if (page !== 'views') closeQueryPanel();
  if (page === 'site' && siteNow) {
    const site = deployment()?.site;
    pageEl.oninput = pageEl.onchange = pageEl.onclick = pageEl.onsubmit = pageEl.onkeydown = pageEl.onmousedown = null;
    closeSearchDesigner();
    const alive = () => draw === drawn;
    if (siteNow.kind === 'dev') {
      if (devData() && currentPath().replace(/\/+$/, '') === DEV_PAGE) showDevPage(pageEl);
      else showNotFound(pageEl);
    } else if (site) void showSiteRoute(pageEl, site, deployment()?.sqlib, siteNow, alive);
    return;
  }
  const d = dataset();
  const key = sourceKey() || undefined;
  const needsData = page === 'list' || page === 'browse' || page === 'ontology' || (page === 'search' && scopeParam() === 'browser');
  if (!d && loading && needsData) { pageEl.innerHTML = '<div class="doc"><p class="empty">Loading…</p></div>'; return; }
  const params = new URLSearchParams(location.search);
  // Pages set handlers on the shared element; one page's must not fire on the next.
  pageEl.oninput = pageEl.onchange = pageEl.onclick = pageEl.onsubmit = pageEl.onkeydown = pageEl.onmousedown = pageEl.ondragstart = pageEl.ondragover = pageEl.ondrop = pageEl.ondragend = null;
  // The search designer belongs to the SPARQL scope of the Search page.
  if (page !== 'search') closeSearchDesigner();
  if (page === 'open') showOpen(pageEl, openHooks, sourceFor(state.mode, state.via, demoOpen()));
  else if (page === 'list') showList(pageEl, d);
  else if (page === 'ontology') showOntology(pageEl, d);
  else if (page === 'model' && key) showModel(pageEl, modelHooks(key));
  else if (page === 'browse') {
    const schemes = contentsBy.get(key ?? '')?.schemes ?? [];
    const open = key ? state.open[key] : undefined;
    showBrowse(pageEl, d, params.get('at'), path => navigate(path), open?.kind === 'scheme' && schemes.length > 1 ? {
      schemes: schemes.map(s => ({ iri: s.iri, label: s.label })), current: open.iri,
      choose: iri => navigate(`/browse?scheme=${encodeURIComponent(iri)}`),
    } : undefined);
  }
  else if (page === 'search') {
    const scope = scopeParam();
    const endpoint = luceneEndpoint();
    const href = (sc: Scope, q: string) => `/search?scope=${sc}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
    const roles = endpoint ? rolesFor(endpoint) ?? GUESSES[0] : GUESSES[0];
    showSearchPage(pageEl, {
      scope, dataset: d, source: key, sourceName: sourceName(), endpoint, lang: state.lang,
      // The deployment's search page in the browser is written for its demo data, when it names one.
      inPage: key && kindOf(key) === 'page' && (!deployment()?.demo || demoOpen()) ? {
        ...(inPageSearchReady(IN_PAGE_LUCENE) ? { javascript: IN_PAGE_LUCENE + key } : {}),
        ...(inPageSearchReady(IN_PAGE_SPARQL) ? { sparql: IN_PAGE_SPARQL + key } : {}),
      } : undefined,
      schemeLabel: iri => contentsBy.get(key ?? '')?.schemes.find(s => s.iri === iri)?.label,
      schemes: () => contentsBy.get(endpoint ?? '')?.schemes ?? [],
      indexes: { instance: roles.instance, reference: roles.reference ?? '', names: [...new Set(GUESSES.flatMap(g => [g.instance, g.reference ?? '']).filter(Boolean))] },
      setIndexes(instance, reference) {
        if (!endpoint) return;
        saveRoles(endpoint, { instance, ...(reference ? { reference } : {}) });
        void loadLucene().then(m => { m.resetLucene(); renderPage(); });
      },
      chooseSource: () => navigate('/open'),
      setScope: sc => navigate(href(sc, new URLSearchParams(location.search).get('q') ?? '')),
      design: { active: () => activeDesign('search'), use: (id, query) => useDesign('search', id, query) },
    }, params.get('q') ?? '', q => {
      // The browser scope writes its own URL, with its sort and facets, before calling this.
      // Other parameters, such as the Lucene form's filters, stay; the path keeps the base.
      if (scope !== 'browser') {
        const u = new URL(location.href);
        u.searchParams.set('scope', scope);
        if (q) u.searchParams.set('q', q); else u.searchParams.delete('q');
        history.replaceState(null, '', u);
      }
      lastSearch = location.pathname + location.search;
    });
  }
  else if (page === 'resource') showResource(pageEl, d, params.get('iri') ?? '', {
    endpoint: key, name: key ? sourceInfo(key, sourceName()).name : undefined, back: lastPage,
    design: { active: () => activeDesign('resource'), use: (id, query) => useDesign('resource', id, query) },
  });
  else if (page === 'form' && key) showForm(pageEl, {
    source: key, lang: state.lang,
    classes: () => contentsBy.get(key)?.classes ?? [],
    classLabel: iri => classLabelsBy.get(key)?.get(iri),
    prefixes: () => ({ ...(vocab?.prefixes ?? {}), ...declaredFor(key) }),
    navigate: path => navigate(path),
  }, params);
  else if (page === 'index-builder') {
    // With indexBuilder.data, the builder reads those files in a store in the page, apart from the site's source.
    // The reader can swap it for files of their own or a SPARQL endpoint (chooseBuilderData).
    const data = deployment()?.indexBuilder?.data;
    const own = data ? builderOwn : undefined;
    const ibKey = own?.kind === 'endpoint' ? own.url : own ? BUILDER_FILES_KEY : data ? builderData(data) : key;
    void showIndexBuilder(pageEl, {
    source: ibKey, sourceName: ibKey ? (data ? 'Site data' : sourceInfo(ibKey, sourceName()).name) : '', runner: ibKey ? runnerFor(ibKey) : undefined, lang: state.lang,
    data: data ? { shown: own?.kind ?? 'example', name: own?.kind === 'endpoint' ? own.url : own?.name ?? '', choose: chooseBuilderData } : undefined,
    bundleUrl: deployment()?.indexBuilder?.bundle,
    configUrl: deployment()?.indexBuilder?.config,
    startEmpty: deployment()?.indexBuilder?.start === 'empty',
    tutorials: deployment()?.tutorials?.['/index-builder'],
    prefixes: () => ({ ...(vocab?.prefixes ?? {}), ...(ibKey ? declaredFor(ibKey) : {}) }),
    navigate: path => navigate(path),
  });
  }
  else if (page === 'views') showViews(pageEl, viewHooks);
  else if (page === 'styles') {
    // The sample is read with the n3 parser, which loads for this page only.
    void import('@wrybill/core/n3').then(({ parseTurtle }) => { if (page === 'styles') showStyles(pageEl, buildTree(parseTurtle(EXAMPLES[0].text))); });
  }
}

/** What the Model page needs from the app: the source, its contents, and ways to open what it shows. */
function modelHooks(key: string): ModelHooks {
  return {
    source: key, runner: scoped('model', runnerFor(key)), lang: state.lang,
    contents: () => contentsBy.get(key),
    openOntology: () => (state.open[key]?.kind === 'ontology' ? state.open[key].iri : undefined),
    classLabel: iri => classLabelsBy.get(key)?.get(iri),
    prefixes: () => ({ ...(vocab?.prefixes ?? {}), ...declaredFor(key) }),
    open(item, path) {
      if (item.kind === 'ontology' && path === '/') state.owlTree = 'classes';
      void openItem(item);
      navigate(path);
    },
  };
}

/**
 * Puts a saved scheme or class view in use: on the scheme or class open now when it is of the
 * view's kind, since the view takes it as a parameter; otherwise on the source and scheme it was
 * saved from.
 */
function useView(v: SavedView) {
  const open = openViewItem();
  if (open && (open.kind === 'class') === (membersOf(v) === 'type')) {
    state.viewId = v.id;
    unsaved = undefined;
    save();
    void openItem(open);
    return;
  }
  inflight?.abort();
  const kind = kindOf(v.endpoint);
  if (v.endpoint.startsWith('page:')) {
    const ex = EXAMPLES.find(e => `page:${e.id}` === v.endpoint);
    if (ex) { state.source = ex.id; state.text = ttl.value = ex.text; fillExamples(); }
    setMode('turtle');
  } else if (v.endpoint.startsWith('url:')) {
    state.url = urlInput.value = v.endpoint.slice(4);
    setMode('url');
  } else {
    if (kind === 'sqlib') setVia('sqlib');
    else { state.endpoint = endpointInput.value = v.endpoint; setVia('direct'); }
    setMode('sparql');
  }
  // A view of a class reads its instances (see view.ts).
  state.open[v.endpoint] = { kind: membersOf(v) === 'type' ? 'class' : 'scheme', iri: v.scheme };
  state.viewId = v.id;
  unsaved = undefined;
  loadedBy.delete(v.endpoint);
  save();
  loading = true;
  if (contentsBy.has(sourceKey())) void openItem(state.open[sourceKey()]); else void connect();
}

const viewHooks = {
  openCanvas(v: SavedView) { useView(v); navigate(canvasPath()); },
  openList(v: SavedView) { useView(v); navigate('/list'); },
  /** Opens the view with its designer on the page it was saved from. */
  edit(v: SavedView) {
    useView(v);
    wantDesign = true;
    const from = createdIn(v);
    navigate(from === 'browse' ? '/browse' : from === 'list' ? '/list' : canvasPath());
  },
  current: () => { const item = openViewItem(); return item && { kind: item.kind, label: itemLabel(sourceKey(), item) }; },
  schemeLabel: (v: SavedView) => contentsBy.get(v.endpoint)?.schemes.find(s => s.iri === v.scheme)?.label ?? classLabelsBy.get(v.endpoint)?.get(v.scheme),
  use: useSavedDesign,
  sqlibHref: (id: string) => { const ui = deployment()?.site?.sqlibUi; return ui ? `${ui}/queries/${encodeURIComponent(id)}` : undefined; },
};

/** Puts a saved resource or search design in use for its source, switching to that source, and opens its page. */
function useSavedDesign(v: SavedView) {
  switchTo(v);
  if (v.kind === 'form') { navigate(`/form?id=${v.id}`); return; }
  const kind = v.kind === 'search' ? 'search' : 'resource';
  useDesign(kind, v.id);
  navigate(kind === 'resource' ? '/resource' : '/search?scope=sparql');
}

/** Switches to the source a saved design belongs to, when it is not the current one. */
function switchTo(v: SavedView) {
  if (v.endpoint !== sourceKey()) {
    if (v.endpoint.startsWith('page:')) {
      const ex = EXAMPLES.find(e => `page:${e.id}` === v.endpoint);
      if (ex) { state.source = ex.id; state.text = ttl.value = ex.text; fillExamples(); }
      setMode('turtle');
    } else if (v.endpoint.startsWith('url:')) {
      state.url = urlInput.value = v.endpoint.slice(4);
      setMode('url');
    } else {
      if (kindOf(v.endpoint) === 'sqlib') setVia('sqlib');
      else { state.endpoint = endpointInput.value = v.endpoint; setVia('direct'); }
      setMode('sparql');
    }
    useSource();
  }
}

/**
 * True while a site has not yet read its source's schemes, ontologies and classes: its own pages,
 * the index builder and the Jena-Lucene search show none of them, so a visitor who sees only those
 * pages sends no such query.
 */
let sourceDeferred = false;
const readsContents = () => !(page === 'site' || page === 'index-builder' || page === 'styles' || (page === 'search' && scopeParam() === 'lucene'));

function route() {
  const path = currentPath().replace(/\/+$/, '') || '/';
  // /build was the full-page view builder; its links now open the canvas with the scheme designer.
  if (path === '/build') { wantDesign = true; navigate(canvasPath(), true); return; }
  const site = deployment()?.site;
  siteNow = site ? siteRoute(site, path) : path.startsWith('/dev/') ? { kind: 'dev' } : undefined;
  // A site that names the app's pages it keeps sends the others to its home page.
  if (site && !siteNow && !keepsAppPath(deployment()?.nav, path)) { navigate('/', true); return; }
  if (site) markSiteLink(site, path);
  page = siteNow ? 'site' : path === '/canvas' ? 'canvas' : ({ '/open': 'open', '/browse': 'browse', '/list': 'list', '/ontology': 'ontology', '/model': 'model', '/search': 'search', '/resource': 'resource', '/form': 'form', '/index-builder': 'index-builder', '/views': 'views', '/styles': 'styles' } as Record<string, Page>)[path] ?? 'canvas';
  if (sourceDeferred && readsContents()) { sourceDeferred = false; useSource(); }
  // The page a resource is opened from, for its "Back to" link. Moving between resources keeps it.
  if (page !== 'resource') {
    const label = document.querySelector(`.topbar .nav a[data-route="${page}"]`)?.textContent ?? undefined;
    lastPage = label ? { href: location.pathname + location.search, label } : undefined;
  }
  // Without an IRI, the resource page opens the last resource viewed, else what is open from the source.
  if (page === 'resource') {
    const iri = new URLSearchParams(location.search).get('iri');
    const fallback = lastResource ?? state.open[sourceKey()]?.iri;
    if (!iri && fallback && fallback !== ALL_CONCEPTS) { navigate(resourceHref(fallback), true); return; }
    if (iri) lastResource = iri;
  }
  const navResource = $<HTMLAnchorElement>('nav-resource');
  navResource.href = page === 'resource' ? location.pathname + location.search : lastResource ? resourceHref(lastResource) : '/resource';
  // Browse's address can name the scheme (?scheme=); open it when it is another of the source's schemes.
  if (page === 'browse') {
    const scheme = new URLSearchParams(location.search).get('scheme');
    const key = sourceKey();
    if (scheme && state.open[key]?.iri !== scheme && contentsBy.get(key)?.schemes.some(s => s.iri === scheme)) void openItem({ kind: 'scheme', iri: scheme });
    else if (scheme && !contentsBy.get(key)) wantScheme = scheme;
  }
  // The canvas page's address: ?layout= chooses the layout; ?focus= a subtree; ?open= or ?depth= the open cards; ?at= the selected concept.
  if (page === 'canvas') {
    const params = new URLSearchParams(location.search);
    const layout = params.get('layout');
    if (layout && ['nested', 'compact', 'layered'].includes(layout) && layout !== state.view) setView(layout as View);
    applyCanvasParams(params);
  }
  appEl.hidden = page !== 'canvas';
  pageEl.hidden = !DOC_PAGES.includes(page);
  if (page === 'search') lastSearch = location.pathname + location.search;
  $<HTMLAnchorElement>('nav-search').href = lastSearch;
  document.querySelectorAll<HTMLAnchorElement>('.topbar .nav a, #data-btn, #views-btn').forEach(a => {
    if (a.dataset.route === page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  renderContext();
  drawModelNav();
  if (page !== 'canvas' && page !== 'browse' && page !== 'list') closeSchemeDesigner();
  if (page !== 'resource') closeResourceDesigner();
  if (page !== 'form') leaveForm();
  if (page !== 'canvas') { renderPage(); window.scrollTo(0, 0); }
  if (wantDesign && (page === 'canvas' || page === 'browse' || page === 'list')) openDesign();
  tourRouted(deployment()?.tours, path);
  devRouted();
}

function navigate(path: string, replace = false) {
  const to = siteHref(path);
  if (location.pathname + location.search !== to) history[replace ? 'replaceState' : 'pushState'](null, '', to);
  route();
}

// Links between pages navigate in place; modified clicks still open a new tab as usual.
document.addEventListener('click', e => {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-nav]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigate(a.getAttribute('href')!);
});
document.addEventListener('navigate', e => navigate((e as CustomEvent<{ path: string }>).detail.path));

addEventListener('popstate', route);
// A page that changes its own path in place, such as the search designer, asks for the nav to follow.
document.addEventListener('pathchange', () => {
  const site = deployment()?.site;
  if (site) markSiteLink(site, currentPath().replace(/\/+$/, '') || '/');
});
addEventListener('palettechange', () => { if (currentPath() === '/styles') route(); });

// ---------- the Open screen ----------

const KIND_NAME: Record<Item['kind'], string> = { scheme: 'Scheme', ontology: 'Ontology', class: 'Class', unschemed: 'Concepts in no scheme' };

const openHooks: OpenHooks = {
  detected() {
    const key = sourceKey(), shown = loadedBy.get(key);
    if (!vocab || !tree || !shown) return undefined;
    const owl = vocab.style === 'owl';
    const ids = conceptsOf(tree);
    const n = ids.length;
    const depth = Math.max(0, ...tree.order.map(i => tree!.nodes.get(i)!.depth));
    const note = [`${n} ${owl ? (state.owlTree === 'classes' ? 'classes' : 'terms') : members(vocab, n)}`, `depth ${depth}`].join(' · ');
    const info = sourceInfo(key, sourceName());
    const concept = (id: string) => tree!.nodes.get(id)!.concept!;
    return {
      style: owl ? 'owl' : vocab.instancesOf ? 'data' : 'skos', label: tree.nodes.get(tree.root)!.label, note, extra: `${shown.quads.length} triples · ${info.via} · ${info.name}`,
      concepts: n, languages: vocab.languages,
      poly: ids.filter(id => concept(id).broader.filter(b => tree!.nodes.has(b)).length > 1).length,
      collections: vocab.collections?.length ?? 0,
      notation: ids.some(id => !!concept(id).notation),
      store: knownFacts.get(key),
    };
  },
  loading: () => loading,
  status: () => ({ text: status.textContent ?? '', error: status.classList.contains('error') }),
  contents() {
    const c = contentsBy.get(sourceKey());
    if (!c) return [];
    const key = sourceKey();
    return [
      ...c.schemes.map(s => ({ item: { kind: 'scheme' as const, iri: s.iri }, label: s.label, unlabelled: s.unlabelled, note: `${KIND_NAME.scheme} · ${s.concepts} concepts`, group: 'Schemes' })),
      ...c.ontologies.map(o => ({ item: { kind: 'ontology' as const, iri: o.iri }, label: o.label, unlabelled: o.unlabelled, note: `${KIND_NAME.ontology} · ${o.terms} terms`, group: 'Ontologies' })),
      ...(listsUnschemed(c) ? [{ item: UNSCHEMED, label: 'All concepts', unlabelled: false, note: KIND_NAME.unschemed, group: '' }] : []),
      ...c.classes.map(k => ({ item: { kind: 'class' as const, iri: k.iri }, ...classLabel(key, k.iri), note: `${KIND_NAME.class} · ${k.instances} ${k.instances === 1 ? 'instance' : 'instances'}`, group: 'Classes' })),
    ];
  },
  current: () => state.open[sourceKey()],
  openItem: item => void openItem(item),
  openText: text => openText(text),
  openFile: f => void f.text().then(text => openText(text, f.name)),
  openUrl: loadUrl,
  connect: useEndpoint,
  endpoint: () => state.endpoint,
  sqlib: SQLIB ? (({ name, detail }) => ({ name, detail }))(sourceInfo(SQLIB_KEY)) : undefined,
  connectSqlib: useSqlib,
  get demo() {
    const d = deployment();
    return d?.demo && d.data ? { label: d.demo.label, files: d.data, open: () => loadUrl(d.data![0]) } : undefined;
  },
  openExample(id: string) { openExample(id); navigate(canvasPath()); },
  openRecent(r: Recent) {
    if (r.kind === 'example') { openHooks.openExample(r.ref); return; }
    if (r.item) state.open[r.kind === 'url' ? `url:${r.ref}` : r.kind === 'text' ? 'page:custom' : r.ref] = r.item;
    if (r.kind === 'url') loadUrl(r.ref);
    else if (r.kind === 'endpoint') useEndpoint(r.ref);
    else if (r.kind === 'sqlib') { if (SQLIB) useSqlib(); else showStatus('No sqlib server is configured', true); }
    else if (r.text) {
      openText(r.text, r.ref === 'pasted' ? undefined : r.ref);
      if (r.item) state.open['page:custom'] = r.item;
    }
    else showStatus('The text of this entry was too large to keep. Open the file again.', true);
  },
  url: () => state.url,
  text: () => (state.mode === 'turtle' ? state.text : ''),
  languages: () => vocab?.languages ?? [],
  lang: () => state.lang,
  setLang(l: string) { state.lang = langSel.value = l; apply(); },
  views() {
    const item = openViewItem();
    if (!item) return [];
    const saved = viewsFor(item).map(v => ({ id: v.id, label: v.name }));
    return [{ id: '', label: 'All properties' }, ...(unsaved && state.viewId === 'unsaved' ? [{ id: 'unsaved', label: 'Unsaved view' }] : []), ...saved];
  },
  view: () => state.viewId ?? '',
  setView(id: string) { viewSel.value = id; viewSel.dispatchEvent(new Event('change')); },
  buildView() { wantDesign = true; navigate(canvasPath()); },
  go() { navigate(canvasPath()); },
  goBrowse() { navigate('/browse'); },
};

// ---------- start ----------

keepLinksUnderBase(document.body);
// A deployment's wrybill.json gives a first visit its source and its first page.
const shipped = await loadDeployment();
if (shipped?.site) { drawSiteBar(shipped.site, shipped.sqlib); hideClosedLinks(shipped.nav); }
applyBrand(shipped);
setSqlibUi(shipped?.sqlibUi);
// Search in the page: the fields from the deployment's jena-text configuration, answered by its
// JavaScript module or its stored SPARQL queries.
const inPageConfig = shipped?.lucene?.config;
if (inPageConfig) {
  const fetched = (u: string) => fetch(u).then(res => { if (!res.ok) throw new Error(`${u}: ${res.status}`); return res; });
  const { javascript, sparql } = shipped!.lucene!;
  setInPageSearch({
    config: fetched(inPageConfig).then(async res => {
      const { parseQuads } = await import('@wrybill/core/n3');
      return parseQuads(await res.text(), inPageConfig);
    }),
    ...(javascript ? { javascript: () => import(/* @vite-ignore */ javascript).then((m: { documents: SearchDocuments }) => m.documents) } : {}),
    ...(sparql ? { sparql: () => fetched(sparql).then(res => res.json() as Promise<SparqlSearch>) } : {}),
  });
}
// A deployment can link fewer pages from the top bar; the pages themselves stay reachable.
if (shipped?.nav) {
  for (const a of document.querySelectorAll<HTMLElement>('.topbar .nav a[data-route], #data-btn, #views-btn')) {
    if (!shipped.nav.includes(a.dataset.route ?? '')) a.dataset.navOff = '';
  }
}
document.querySelector('.topbar')?.classList.remove('bar-pending');
// Dev mode: the server serves the requirements copy only when it runs in dev mode (dev.ts).
await loadDev();
if (shipped?.labelCache !== undefined) setLabelCache(shipped.labelCache);
if (firstVisit && shipped?.endpoint) Object.assign(state, { mode: 'sparql', via: 'direct', endpoint: shipped.endpoint });
else if (firstVisit && shipped?.data) Object.assign(state, { mode: 'url', url: shipped.data[0] });
ttl.value = state.text;
endpointInput.value = state.endpoint;
urlInput.value = state.url;
relatedBox.checked = canvas.related = state.related;
fillExamples();
setView(state.view);
setMode(state.mode);
setVia(state.via);
drawPanel();
if (state.viewId === 'unsaved') state.viewId = undefined;
// A first visit lands on the Open screen, with the first example already drawn behind it, or on the deployment's start page.
if (firstVisit && !shipped?.site?.pages['/'] && (currentPath().replace(/\/+$/, '') || '/') === '/' && !location.search) history.replaceState(null, '', siteHref(shipped?.start ?? '/open'));
// A reload starts the page's tour again (the index builder also starts again from the site's configuration).
if ((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload') forgetTour(currentPath());
// A site reads its source when a page first shows what the source holds (see route).
if (shipped?.site) sourceDeferred = true; else useSource();
// The canvas toolbar is in index.html; the site's note beside its view switch is added once.
document.getElementById('layout-seg')?.insertAdjacentHTML('beforebegin', String(browseNote()));
route();

/**
 * Once the first page is drawn and the browser is idle, the index builder's data and index library
 * start loading in the background, so its page is ready when the reader opens it. The data is a
 * few hundred kilobytes compressed; reading it into the page's store takes the most time.
 */
function preloadPages() {
  const ib = deployment()?.indexBuilder;
  if (!ib || currentPath().replace(/\/+$/, '').endsWith('/index-builder')) return;
  if (ib.data) { const key = builderData(ib.data); preloadClasses(key, runnerFor(key)); }
  if (ib.bundle) preloadBuilder(ib.bundle, ib.config, ib.start === 'empty');
}
const whenIdle = (f: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(() => f(), { timeout: 3000 }) : setTimeout(f, 1500));
if (document.readyState === 'complete') whenIdle(preloadPages); else addEventListener('load', () => whenIdle(preloadPages), { once: true });

// ---------- unlabelled report ----------

const unlabelledBtn = $<HTMLButtonElement>('unlabelled');
document.addEventListener('unlabelled', () => {
  unlabelledBtn.hidden = false;
  unlabelledBtn.textContent = `Unlabelled ${unlabelledCount()}`;
});
unlabelledBtn.addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([unlabelledReport()], { type: 'application/json' }));
  a.download = 'wrybill-unlabelled.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

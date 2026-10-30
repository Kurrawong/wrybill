import '@wrybill/canvas';
import {
  ALL_CONCEPTS, ONTOLOGY_VIEW, ParseError, SparqlError, UNSCHEMED, buildClassTree, buildTree, discover, firstItem, holds, loadItem, prefixesOf, sameItem, vocabOf,
  type Contents, type Item, type Loaded, type Tree, type View, type ViewResult, type Vocab,
} from '@wrybill/core';
import { renderMarkdown, resourceHref } from '@wrybill/render';
import { GUESSES, rolesFor, saveRoles } from './lucene-indexes.ts';
import { SQLIB, SQLIB_KEY, declaredFor, kindOf, openStore, pageSizeFor, runnerFor, sourceInfo } from './runner.ts';
import { closeBuilder, openBuilder } from './builder.ts';
import { decorate } from './decorate.ts';
import { showBrowse } from './browse.ts';
import { showList, showResource, showStyles, showViews, type Dataset } from './pages.ts';
import { showOntology } from './ontology.ts';
import { loadLucene, showSearchPage, type Scope } from './search.ts';
import { EXAMPLES } from './examples.ts';
import { openStatus, showOpen, sourceFor, type OpenHooks, type OpenItem } from './open.ts';
import { noteRecent, type Recent } from './recent.ts';
import { viewsFor, type SavedView } from './views.ts';
import '@wrybill/style/tokens.css';
import '@wrybill/style/base.css';
import '@wrybill/style/primitives.css';
import './app.css';
import { currentColors, effectiveTheme } from './palette.ts';
import { renderPanel } from './panel.ts';
import { loadTerms, unlabelledCount, unlabelledReport } from './terms.ts';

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
  /** Whether the source drawer and the details panel are open on the canvas page. */
  drawer: boolean;
  panel: boolean;
}

const KEY = 'wrybill:state';
/** True on a browser that has never saved state: the first visit opens the Open screen. */
let firstVisit = false;
const load = (): State => {
  const fallback: State = { mode: 'turtle', source: EXAMPLES[0].id, text: EXAMPLES[0].text, view: 'nested', related: false, lang: 'en', endpoint: '', url: '', via: 'direct', open: {}, owlTree: 'classes', drawer: false, panel: true };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!s) { firstVisit = true; return fallback; }
    const ex = EXAMPLES.find(e => e.id === s.source);
    const st: State = { ...fallback, ...s, text: ex ? ex.text : s.text ?? fallback.text, open: { ...(s.open ?? {}) } };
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
const forget = (key: string) => { contentsBy.delete(key); loadedBy.delete(key); };

let currentView: ViewResult | undefined;
/** True while a source is being read, so pages can say so instead of "No scheme loaded". */
let loading = true;
/** A view opened from the builder without saving. */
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
  const owl = vocab.style === 'owl', classes = owl && state.owlTree === 'classes';
  tree = classes ? buildClassTree(vocab, rootIri) : buildTree(vocab, rootIri);
  showTreeChoice(owl);
  canvas.legend = classes ? ['subclass', '2nd superclass', 'object property'] : owl ? ['child', '2nd parent', 'link'] : ['narrower', '2nd broader', 'related'];
  relatedLabel.title = classes ? 'Show every object property between classes' : owl ? 'Show every domain, range and equivalence link' : 'Show all skos:related links';
  currentView = view;
  if (view) decorate(tree, vocab, view, state.lang);
  canvas.tree = tree;
  if (revealAfterLoad) {
    const at = revealAfterLoad;
    revealAfterLoad = undefined;
    if (tree.nodes.has(at)) { void canvas.reveal(at); setTimeout(() => { if (vocab && tree) renderPanel(panel, vocab, tree, at, currentView); }, 0); }
  }
  void loadTerms(sourceKey() || undefined, state.lang).then(changed => {
    if (!changed || !vocab || !tree) return;
    renderPanel(panel, vocab, tree, tree.root, currentView);
    if (redrawsWithData()) renderPage();
  });
  // Compact and layered are wide; fitting the whole tree makes it unreadable, so start two levels deep.
  if (state.view !== 'nested') canvas.expandToDepth(2);
  renderPanel(panel, vocab, tree, tree.root, view);
  loading = false;
  const n = tree.order.filter(id => tree!.nodes.get(id)!.concept && !tree!.nodes.get(id)!.concept!.group).length;
  rememberRecent(tree, n, classes ? 'classes' : owl ? 'terms' : 'concepts');
  onDataChanged();
  showStatus(`${n} ${classes ? (n === 1 ? 'class' : 'classes') : `${owl ? 'term' : 'concept'}${n === 1 ? '' : 's'}`} · ${note}`, !n);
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
  show(lang => vocabOf(l, prefixes, lang), l.item.kind === 'unschemed' ? undefined : l.item.iri,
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
    if (state.mode === 'url') await openStore(key, [{ content: await fetchUrl(state.url, ctl.signal), graph: state.url, baseIri: state.url }]);
    contents = await discover(runnerFor(key), state.lang, ctl.signal);
  } catch (e) {
    if ((e as Error).name === 'AbortError' || ctl !== inflight) return;
    showStatus(errorText(e), true);
    loading = false;
    onDataChanged();
    return;
  }
  if (ctl !== inflight) return;
  contentsBy.set(key, contents);
  renderItems();
  if (page === 'views' || page === 'open') renderPage();
  const want = state.open[key];
  void openItem(want && holds(contents, want) ? want : firstItem(contents), performance.now() - t0);
}

/** The label the discover queries gave an item. */
function itemLabel(key: string, item: Item): string {
  const c = contentsBy.get(key);
  const found = item.kind === 'scheme' ? c?.schemes.find(s => s.iri === item.iri) : item.kind === 'ontology' ? c?.ontologies.find(o => o.iri === item.iri) : undefined;
  return found?.label ?? (item.kind === 'unschemed' ? 'All concepts' : item.iri);
}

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
  const { query, name } = item.kind === 'scheme' ? currentQuery() : {};
  const label = itemLabel(key, item);
  loading = true;
  showStatus(`Loading ${label}…`);
  const t0 = performance.now();
  try {
    const l = await loadItem(runnerFor(key), item, { signal: ctl.signal, query, pageSize: pageSizeFor(key), onProgress: n => showStatus(`Loading ${label}… ${n}`) });
    if (ctl !== inflight) return;
    loadedBy.set(key, { ...l, key, ms: spent + performance.now() - t0, viewName: name });
  } catch (e) {
    if ((e as Error).name !== 'AbortError' && ctl === inflight) { showStatus(errorText(e), true); loading = false; onDataChanged(); }
    return;
  }
  apply();
}

// ---------- contents list ----------

const itemList = $<HTMLDivElement>('items');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** Lists what the current source holds, schemes and ontologies in their own groups, with the open item selected. */
function renderItems(selected = state.open[sourceKey()]) {
  const c = contentsBy.get(sourceKey());
  if (!c) { itemList.innerHTML = ''; return; }
  const option = (item: Item, label: string, unlabelled: boolean, n: string, tip: string) =>
    `<button class="scheme" role="option" data-kind="${item.kind}" data-iri="${esc(item.iri)}" aria-selected="${sameItem(item, selected)}" title="${esc(item.iri)}">` +
    `<span class="name${unlabelled ? ' iri' : ''}">${esc(label)}</span>${n ? `<span class="n" title="${tip}">${n}</span>` : ''}</button>`;
  const groups: [string, string[]][] = [];
  if (c.schemes.length) groups.push(['Schemes', c.schemes.map(s => option({ kind: 'scheme', iri: s.iri }, s.label, s.unlabelled, String(s.concepts), 'Concepts with skos:inScheme'))]);
  if (c.ontologies.length) groups.push(['Ontologies', c.ontologies.map(o => option({ kind: 'ontology', iri: o.iri }, o.label, o.unlabelled, String(o.terms), 'Classes and properties'))]);
  if (!groups.length) groups.push(['', [option(UNSCHEMED, 'All concepts', false, '', '')]]);
  itemList.innerHTML = groups.map(([title, opts]) =>
    (groups.length > 1 ? `<div class="group eyebrow" role="presentation">${title}</div>` : '') + opts.join('')).join('');
}

itemList.addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLElement>('[data-iri]');
  if (b) void openItem({ kind: b.dataset.kind as Item['kind'], iri: b.dataset.iri! });
});

// ---------- views ----------

const viewRow = $('view-row'), viewSel = $<HTMLSelectElement>('view-sel');

/** The scheme open in the current source, which views apply to. */
const openScheme = (): string | undefined => {
  const item = state.open[sourceKey()];
  return item?.kind === 'scheme' && contentsBy.has(sourceKey()) ? item.iri : undefined;
};

function currentQuery(): { query?: string; name?: string } {
  if (state.viewId === 'unsaved' && unsaved) return { query: unsaved, name: 'Unsaved view' };
  const scheme = openScheme();
  const v = scheme ? viewsFor(sourceKey(), scheme).find(v => v.id === state.viewId) : undefined;
  return v ? { query: v.query, name: v.name } : {};
}

function renderViews() {
  const scheme = openScheme();
  viewRow.hidden = !scheme;
  if (!scheme) return;
  const views = viewsFor(sourceKey(), scheme);
  if (state.viewId && state.viewId !== 'unsaved' && !views.some(v => v.id === state.viewId)) state.viewId = undefined;
  viewSel.innerHTML = '<option value="">All properties</option>' +
    (unsaved && state.viewId === 'unsaved' ? '<option value="unsaved">Unsaved view</option>' : '') +
    views.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('');
  viewSel.value = state.viewId ?? '';
}

viewSel.addEventListener('change', () => {
  state.viewId = viewSel.value || undefined;
  save();
  const scheme = openScheme();
  if (scheme) void openItem({ kind: 'scheme', iri: scheme });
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

$('ep-form').addEventListener('submit', e => { e.preventDefault(); useEndpoint(endpointInput.value.trim()); });
$('sqlib-form').addEventListener('submit', e => { e.preventDefault(); useSqlib(); });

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

$('url-form').addEventListener('submit', e => { e.preventDefault(); loadUrl(urlInput.value); });

langSel.addEventListener('change', () => { state.lang = langSel.value; apply(); });

// ---------- toolbar ----------

const viewButtons = [...document.querySelectorAll<HTMLButtonElement>('#layout-seg button')];
function setView(v: View) {
  // Compact and layered are wide; the whole tree fitted to the window is unreadable, so they start two levels deep.
  const fromNested = state.view === 'nested' && v !== 'nested';
  state.view = v;
  canvas.view = v;
  if (fromNested) canvas.expandToDepth(2);
  viewButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
  save();
}
viewButtons.forEach(b => b.addEventListener('click', () => setView(b.dataset.view as View)));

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
$('expand').addEventListener('click', () => canvas.expandAll());
$('collapse').addEventListener('click', () => canvas.collapseAll());
$('fit').addEventListener('click', () => canvas.fit());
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

// ---------- rail: the source drawer and the details panel ----------

const drawer = $('drawer'), railSource = $<HTMLButtonElement>('rail-source'), railPanel = $<HTMLButtonElement>('rail-panel');
function drawRail() {
  drawer.hidden = !state.drawer;
  railSource.setAttribute('aria-pressed', String(state.drawer));
  panel.hidden = !state.panel;
  railPanel.setAttribute('aria-pressed', String(state.panel));
}
railSource.addEventListener('click', () => { state.drawer = !state.drawer; save(); drawRail(); });
$('drawer-close').addEventListener('click', () => { state.drawer = false; save(); drawRail(); });
railPanel.addEventListener('click', () => { state.panel = !state.panel; save(); drawRail(); setTimeout(() => canvas.fit(), 50); });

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

canvas.addEventListener('select', e => {
  if (vocab && tree) renderPanel(panel, vocab, tree, (e as CustomEvent<{ id: string }>).detail.id, currentView);
});
panel.addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLElement>('[data-go]');
  if (!b || !vocab || !tree) return;
  e.preventDefault();
  canvas.reveal(b.dataset.go!);
  renderPanel(panel, vocab, tree, b.dataset.go!, currentView);
});

// ---------- builder and routing ----------

/** A concept to reveal once the data is in, for /?at= before the first show. */
let revealAfterLoad: string | undefined;

const appEl = document.querySelector<HTMLElement>('.app')!, builderEl = $('builder'), pageEl = $('page');
type Page = 'canvas' | 'open' | 'browse' | 'list' | 'ontology' | 'search' | 'resource' | 'views' | 'styles' | 'build';
const DOC_PAGES: Page[] = ['open', 'browse', 'list', 'ontology', 'search', 'resource', 'views', 'styles'];
let page: Page = 'canvas';

const dataset = (): Dataset | undefined =>
  vocab && tree ? { vocab, tree, view: currentView, viewName: loadedBy.get(sourceKey())?.viewName, lang: state.lang } : undefined;

/** The button at the top right: what is open, from which source and how its queries run. It goes to the Open screen. */
function renderContext() {
  const key = sourceKey();
  const name = $('scheme-name'), tag = $('scheme-tag'), meta = $('scheme-n');
  const shown = key ? loadedBy.get(key) : undefined;
  const root = shown && tree ? tree.nodes.get(tree.root) : undefined;
  if (!key || !root) {
    name.textContent = key && loading ? 'Loading…' : 'Open data';
    name.classList.remove('iri');
    tag.hidden = true;
    meta.textContent = '';
    return;
  }
  const info = sourceInfo(key, sourceName());
  name.textContent = [root.label, shown?.viewName].filter(Boolean).join(' · ');
  name.classList.toggle('iri', !!root.unlabelled);
  tag.hidden = false;
  tag.textContent = info.via;
  tag.title = info.detail;
  // An example's name is usually its scheme's label; it is not said twice.
  meta.textContent = info.name === root.label ? '' : info.name;
  meta.title = info.detail;
}

/** Whether the current page shows the loaded data, and so is drawn again when it changes. The Lucene search reads the endpoint's index instead. */
const redrawsWithData = () => page !== 'canvas' && page !== 'build' && page !== 'styles' && !(page === 'search' && scopeParam() === 'lucene');

/** Redraws the current document page when the data under it changes. */
function onDataChanged() {
  renderContext();
  if (redrawsWithData()) renderPage();
}

const scopeParam = (): Scope => {
  const s = new URLSearchParams(location.search).get('scope');
  return s === 'sparql' || s === 'lucene' ? s : 'browser';
};

/** The search last used, which the Search link in the nav opens. */
let lastSearch = '/search';

/** The last resource viewed, which the Resource link in the nav opens. */
let lastResource: string | undefined;
/** The last page other than a resource page, which a resource page links back to. */
let lastPage: { href: string; label: string } | undefined;

/** The source's key when the SPARQL tab is in use: an endpoint or the sqlib server, which Jena-Lucene searches. */
const luceneEndpoint = () => (state.mode === 'sparql' && sourceKey()) || undefined;

function renderPage() {
  const d = dataset();
  const key = sourceKey() || undefined;
  const needsData = page === 'list' || page === 'browse' || page === 'ontology' || (page === 'search' && scopeParam() === 'browser');
  if (!d && loading && needsData) { pageEl.innerHTML = '<div class="doc"><p class="empty">Loading…</p></div>'; return; }
  const params = new URLSearchParams(location.search);
  // Pages set handlers on the shared element; one page's must not fire on the next.
  pageEl.oninput = pageEl.onchange = pageEl.onclick = pageEl.onsubmit = pageEl.onkeydown = pageEl.onmousedown = pageEl.ondragstart = pageEl.ondragover = pageEl.ondrop = pageEl.ondragend = null;
  if (page === 'open') showOpen(pageEl, openHooks, sourceFor(state.mode, state.via));
  else if (page === 'list') showList(pageEl, d);
  else if (page === 'ontology') showOntology(pageEl, d);
  else if (page === 'browse') showBrowse(pageEl, d, params.get('at'), path => navigate(path));
  else if (page === 'search') {
    const scope = scopeParam();
    const endpoint = luceneEndpoint();
    const href = (sc: Scope, q: string) => `/search?scope=${sc}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
    const roles = endpoint ? rolesFor(endpoint) ?? GUESSES[0] : GUESSES[0];
    showSearchPage(pageEl, {
      scope, dataset: d, source: key, sourceName: sourceName(), endpoint, lang: state.lang,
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
    }, params.get('q') ?? '', q => { history.replaceState(null, '', href(scope, q)); lastSearch = href(scope, q); });
  }
  else if (page === 'resource') showResource(pageEl, d, params.get('iri') ?? '', { endpoint: key, name: key ? sourceInfo(key, sourceName()).name : undefined, back: lastPage });
  else if (page === 'views') showViews(pageEl, viewHooks);
  else if (page === 'styles') {
    // The sample is read with the n3 parser, which loads for this page only.
    void import('@wrybill/core/n3').then(({ parseTurtle }) => { if (page === 'styles') showStyles(pageEl, buildTree(parseTurtle(EXAMPLES[0].text))); });
  }
}

/** Switches to the source a saved view belongs to, with the view's scheme open in it. */
function useView(v: SavedView) {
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
  state.open[v.endpoint] = { kind: 'scheme', iri: v.scheme };
  state.viewId = v.id;
  unsaved = undefined;
  loadedBy.delete(v.endpoint);
  save();
  loading = true;
  if (contentsBy.has(sourceKey())) void openItem(state.open[sourceKey()]); else void connect();
}

const viewHooks = {
  openCanvas(v: SavedView) { useView(v); navigate('/'); },
  openList(v: SavedView) { useView(v); navigate('/list'); },
  edit(v: SavedView) { useView(v); navigate('/build'); },
  schemeLabel: (v: SavedView) => contentsBy.get(v.endpoint)?.schemes.find(s => s.iri === v.scheme)?.label,
};

function route() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  page = ({ '/open': 'open', '/build': 'build', '/browse': 'browse', '/list': 'list', '/ontology': 'ontology', '/search': 'search', '/resource': 'resource', '/views': 'views', '/styles': 'styles' } as Record<string, Page>)[path] ?? 'canvas';
  const scheme = state.open[sourceKey()]?.kind === 'scheme' ? state.open[sourceKey()].iri : undefined;
  if (page === 'build' && !scheme) { navigate('/', true); return; }
  // The page a resource is opened from, for its "Back to" link. Moving between resources keeps it.
  if (page !== 'resource') {
    const label = document.querySelector(`.topbar .nav a[data-route="${page}"]`)?.textContent ?? undefined;
    lastPage = label && page !== 'build' ? { href: location.pathname + location.search, label } : undefined;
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
  // /?at=<iri> opens the canvas on a concept.
  if (page === 'canvas') {
    const at = new URLSearchParams(location.search).get('at');
    if (at) { history.replaceState(null, '', '/'); if (vocab && tree?.nodes.has(at)) { void canvas.reveal(at); renderPanel(panel, vocab, tree, at, currentView); } else revealAfterLoad = at; }
  }
  appEl.hidden = page !== 'canvas';
  builderEl.hidden = page !== 'build';
  pageEl.hidden = !DOC_PAGES.includes(page);
  if (page === 'search') lastSearch = location.pathname + location.search;
  $<HTMLAnchorElement>('nav-search').href = lastSearch;
  document.querySelectorAll<HTMLAnchorElement>('.topbar .nav a, .scheme-btn').forEach(a => {
    if (a.dataset.route === page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  renderContext();
  if (page !== 'build') closeBuilder();
  if (page !== 'canvas' && page !== 'build') { renderPage(); window.scrollTo(0, 0); }
  if (page !== 'build' || !scheme) return;
  const key = sourceKey();
  const savedView = viewsFor(key, scheme).find(v => v.id === state.viewId);
  openBuilder(builderEl, {
    endpoint: key,
    sourceName: sourceName(),
    scheme,
    schemeLabel: contentsBy.get(key)?.schemes.find(s => s.iri === scheme)?.label ?? savedView?.schemeLabel ?? scheme,
    view: savedView,
  }, {
    open(query, saved) {
      if (saved) { state.viewId = saved.id; unsaved = undefined; } else { state.viewId = 'unsaved'; unsaved = query; }
      save();
      navigate('/');
      void openItem({ kind: 'scheme', iri: scheme });
    },
    close() { navigate('/'); renderViews(); },
  });
}

function navigate(path: string, replace = false) {
  if (location.pathname + location.search !== path) history[replace ? 'replaceState' : 'pushState'](null, '', path);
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

$('build').addEventListener('click', () => navigate('/build'));
addEventListener('popstate', route);
addEventListener('palettechange', () => { if (location.pathname === '/styles') route(); });

// ---------- the Open screen ----------

const KIND_NAME: Record<Item['kind'], string> = { scheme: 'Scheme', ontology: 'Ontology', unschemed: 'Concepts in no scheme' };

const openHooks: OpenHooks = {
  detected() {
    const key = sourceKey(), shown = loadedBy.get(key);
    if (!vocab || !tree || !shown) return undefined;
    const owl = vocab.style === 'owl';
    const n = tree.order.filter(id => tree!.nodes.get(id)!.concept && !tree!.nodes.get(id)!.concept!.group).length;
    const depth = Math.max(0, ...tree.order.map(i => tree!.nodes.get(i)!.depth));
    const note = [`${n} ${owl ? (state.owlTree === 'classes' ? 'classes' : 'terms') : 'concepts'}`, `depth ${depth}`, vocab.languages.join(', ')].filter(Boolean).join(' · ');
    const info = sourceInfo(key, sourceName());
    return { style: owl ? 'owl' : 'skos', label: tree.nodes.get(tree.root)!.label, note, extra: `${shown.quads.length} triples · ${info.via} · ${info.name}` };
  },
  loading: () => loading,
  status: () => ({ text: status.textContent ?? '', error: status.classList.contains('error') }),
  contents() {
    const c = contentsBy.get(sourceKey());
    if (!c) return [];
    const items: OpenItem[] = [
      ...c.schemes.map(s => ({ item: { kind: 'scheme' as const, iri: s.iri }, label: s.label, unlabelled: s.unlabelled, note: `${KIND_NAME.scheme} · ${s.concepts} concepts` })),
      ...c.ontologies.map(o => ({ item: { kind: 'ontology' as const, iri: o.iri }, label: o.label, unlabelled: o.unlabelled, note: `${KIND_NAME.ontology} · ${o.terms} terms` })),
    ];
    return items.length ? items : [{ item: UNSCHEMED, label: 'All concepts', unlabelled: false, note: KIND_NAME.unschemed }];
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
  openExample(id: string) { openExample(id); navigate('/'); },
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
  go() { navigate('/'); },
};

// ---------- start ----------

ttl.value = state.text;
endpointInput.value = state.endpoint;
urlInput.value = state.url;
relatedBox.checked = canvas.related = state.related;
fillExamples();
setView(state.view);
setMode(state.mode);
setVia(state.via);
drawRail();
if (state.viewId === 'unsaved') state.viewId = undefined;
// A first visit lands on the Open screen, with the first example already drawn behind it.
if (firstVisit && (location.pathname.replace(/\/+$/, '') || '/') === '/' && !location.search) history.replaceState(null, '', '/open');
useSource();
route();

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

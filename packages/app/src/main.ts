import '@wrybill/canvas';
import {
  EndpointRunner, ONTOLOGY_VIEW, ParseError, SparqlError, buildClassTree, buildTree, buildVocab, listSchemes, loadScheme, loadView, parseTurtle, prefixesFor,
  type Quad, type StyleId, type SchemeSummary, type Tree, type View, type ViewResult, type Vocab,
} from '@wrybill/core';
import { closeBuilder, openBuilder } from './builder.ts';
import { decorate } from './decorate.ts';
import { showBrowse } from './browse.ts';
import { showList, showResource, showStyles, showViews, type Dataset } from './pages.ts';
import { showOntology } from './ontology.ts';
import { showSearch } from './search.ts';
import { showBackendSearch } from './backend-search.ts';
import { showLucene } from './lucene.ts';
import { EXAMPLES } from './examples.ts';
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
const schemeSel = $<HTMLSelectElement>('scheme');
const langSel = $<HTMLSelectElement>('lang');
const status = $<HTMLDivElement>('status');
const panel = $<HTMLElement>('panel');
const relatedBox = $<HTMLInputElement>('related');
const styleSel = $<HTMLSelectElement>('style');

interface State {
  mode: 'turtle' | 'sparql' | 'url';
  /** The Turtle file last loaded from the web, fetched again when the page loads. */
  url: string;
  /** How Turtle and URL sources are read; 'auto' picks from the types the document uses. */
  style: StyleId | 'auto';
  source: string; text: string; view: View; related: boolean; scheme?: string; lang: string;
  endpoint: string; endpointScheme?: string;
  /** Saved view in use for the endpoint's scheme; none means every property. */
  viewId?: string;
  /** For an ontology: a tree of classes with their properties on each card, or of every term under its type. */
  owlTree: 'classes' | 'terms';
}

const KEY = 'wrybill:state';
const load = (): State => {
  const fallback: State = { mode: 'turtle', source: EXAMPLES[0].id, text: EXAMPLES[0].text, view: 'nested', related: false, lang: 'en', endpoint: '', url: '', style: 'auto', owlTree: 'classes' };
  try {
    // State saved before the rename from vocviz is still read.
    const s = JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem('vocviz:state') ?? 'null');
    if (!s) return fallback;
    const ex = EXAMPLES.find(e => e.id === s.source);
    return { ...fallback, ...s, text: ex ? ex.text : s.text ?? fallback.text };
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

// ---------- source pane ----------

function fillExamples() {
  exampleSel.innerHTML =
    EXAMPLES.map(e => `<option value="${e.id}">${e.label}</option>`).join('') +
    `<option value="custom"${state.source === 'custom' ? '' : ' hidden'}>Your Turtle</option>`;
  exampleSel.value = state.source;
}

function setOptions(sel: HTMLSelectElement, field: HTMLElement, opts: [string, string][], value: string) {
  sel.innerHTML = opts.map(([v, l]) => `<option value="${v.replace(/"/g, '&quot;')}">${l.replace(/</g, '&lt;')}</option>`).join('');
  sel.value = value;
  field.hidden = opts.length < 2;
}

function showStatus(text: string, error = false) {
  status.classList.toggle('error', error);
  status.textContent = text;
}

/** Shows a vocabulary built by `make`, rebuilding it once if the preferred language is absent. */
function show(make: (lang: string) => Vocab, schemeIri: string | undefined, note: string, view?: ViewResult) {
  vocab = make(state.lang);
  if (vocab.languages.length && !vocab.languages.includes(state.lang)) {
    state.lang = vocab.languages.includes('en') ? 'en' : vocab.languages[0];
    vocab = make(state.lang);
  }
  setOptions(langSel, $('lang-field'), vocab.languages.map(l => [l, l]), state.lang);
  const owl = vocab.style === 'owl', classes = owl && state.owlTree === 'classes';
  tree = classes ? buildClassTree(vocab, schemeIri) : buildTree(vocab, schemeIri);
  showTreeChoice(owl);
  canvas.legend = classes ? ['subclass', '2nd superclass', 'object property'] : owl ? ['child', '2nd parent', 'link'] : ['narrower', '2nd broader', 'related'];
  relatedLabel.title = classes ? 'Show every object property between classes' : owl ? 'Show every domain, range and equivalence link' : 'Show all skos:related links';
  currentView = view;
  if (view) decorate(tree, vocab, view, state.lang);
  canvas.tree = tree;
  void loadTerms(state.mode === 'sparql' && state.endpoint ? state.endpoint : undefined, state.lang).then(changed => {
    if (!changed || !vocab || !tree) return;
    renderPanel(panel, vocab, tree, tree.root, currentView);
    if (page !== 'canvas' && page !== 'build' && page !== 'styles' && page !== 'lucene') renderPage();
  });
  renderPanel(panel, vocab, tree, tree.root, view);
  loading = false;
  onDataChanged();
  const n = tree.order.filter(id => tree!.nodes.get(id)!.concept && !tree!.nodes.get(id)!.concept!.group).length;
  showStatus(`${n} ${classes ? (n === 1 ? 'class' : 'classes') : `${owl ? 'term' : 'concept'}${n === 1 ? '' : 's'}`} · ${note}`);
  save();
}

/** The Turtle being shown: the editor's, or the file fetched in the URL tab. */
const turtleText = () => state.mode === 'url' ? urlText : state.text;
let urlText = '';

function applyTurtle() {
  const t0 = performance.now(), firstLang = state.lang;
  let first: Vocab;
  try {
    first = parseTurtle(turtleText(), { lang: firstLang, style: state.style });
  } catch (e) {
    showStatus(e instanceof ParseError ? `${e.line ? `Line ${e.line}: ` : ''}${e.message}` : String(e), true);
    loading = false;
    onDataChanged();
    return;
  }
  if (!first.schemes.some(s => s.iri === state.scheme)) state.scheme = first.schemes[0]?.iri;
  setOptions(schemeSel, $('scheme-field'), first.schemes.map(s => [s.iri, s.label]), state.scheme ?? '');
  const n = first.schemes.length;
  const text = turtleText(), style = first.style ?? 'skos', owl = style === 'owl';
  styleSel.options[0].textContent = `Auto · ${owl ? 'Ontology' : 'SKOS'}`;
  show(lang => lang === firstLang ? first : parseTurtle(text, { lang, style }), state.scheme,
    `${n || 'no'} ${owl ? (n === 1 ? 'ontology' : 'ontologies') : (n === 1 ? 'scheme' : 'schemes')} · ${Math.round(performance.now() - t0)} ms`,
    owl ? ONTOLOGY_VIEW : undefined);
}

// ---------- SPARQL source ----------

const endpointInput = $<HTMLInputElement>('endpoint');
const schemeList = $<HTMLDivElement>('schemes');
let remote: { endpoint: string; scheme: string; quads: Quad[]; ms: number; view?: ViewResult; viewName?: string } | undefined;
let currentView: ViewResult | undefined;
/** True while a source is being read, so pages can say so instead of "No scheme loaded". */
let loading = true;
/** The endpoint whose schemes are in `schemes`. */
let connectedEndpoint: string | undefined;
/** A view opened from the builder without saving. */
let unsaved: string | undefined;
let schemes: SchemeSummary[] = [];
let inflight: AbortController | undefined;

function applyRemote() {
  if (!remote) return;
  const r = remote;
  const prefixes = prefixesFor(r.scheme, r.quads);
  show(lang => buildVocab(r.quads, prefixes, lang), r.scheme,
    `${r.viewName ? `${r.viewName} · ` : ''}loaded in ${(r.ms / 1000).toFixed(1)} s`, r.view);
}

function apply() {
  if (state.mode === 'sparql') applyRemote(); else applyTurtle();
}

const viewRow = $('view-row'), viewSel = $<HTMLSelectElement>('view-sel');

function currentQuery(): { query?: string; name?: string } {
  if (state.viewId === 'unsaved' && unsaved) return { query: unsaved, name: 'Unsaved view' };
  const v = state.endpointScheme ? viewsFor(state.endpoint, state.endpointScheme).find(v => v.id === state.viewId) : undefined;
  return v ? { query: v.query, name: v.name } : {};
}

function renderViews() {
  viewRow.hidden = !state.endpointScheme;
  if (!state.endpointScheme) return;
  const views = viewsFor(state.endpoint, state.endpointScheme);
  if (state.viewId && state.viewId !== 'unsaved' && !views.some(v => v.id === state.viewId)) state.viewId = undefined;
  viewSel.innerHTML = '<option value="">All properties</option>' +
    (unsaved && state.viewId === 'unsaved' ? '<option value="unsaved">Unsaved view</option>' : '') +
    views.map(v => `<option value="${v.id}">${v.name.replace(/</g, '&lt;')}</option>`).join('');
  viewSel.value = state.viewId ?? '';
}

viewSel.addEventListener('change', () => {
  state.viewId = viewSel.value || undefined;
  save();
  if (state.endpointScheme) openScheme(state.endpointScheme);
});

function renderSchemes() {
  schemeList.innerHTML = schemes.map(s =>
    `<button class="scheme" role="option" data-iri="${s.iri.replace(/"/g, '&quot;')}" aria-selected="${s.iri === state.endpointScheme}" title="${s.iri.replace(/"/g, '&quot;')}">` +
    `<span class="name${s.unlabelled ? ' iri' : ''}">${s.label.replace(/</g, '&lt;')}</span><span class="n">${s.concepts}</span></button>`).join('');
}

/** Switches the SPARQL source to another endpoint, from a page other than the canvas. */
function useEndpoint(url: string) {
  if (state.mode !== 'sparql') setMode('sparql');
  if (url !== state.endpoint) { state.endpointScheme = undefined; state.viewId = undefined; unsaved = undefined; }
  endpointInput.value = url;
  void connect();
  renderPage();
}

async function connect() {
  const endpoint = endpointInput.value.trim();
  if (!endpoint) return;
  inflight?.abort();
  inflight = new AbortController();
  state.endpoint = endpoint;
  save();
  showStatus('Connecting…');
  try {
    schemes = await listSchemes(new EndpointRunner(endpoint), state.lang, inflight.signal);
  } catch (e) {
    if ((e as Error).name !== 'AbortError') { showStatus(e instanceof SparqlError ? e.message : String(e), true); loading = false; onDataChanged(); }
    return;
  }
  connectedEndpoint = endpoint;
  renderSchemes();
  if (page === 'views') renderPage();
  showStatus(schemes.length ? `${schemes.length} schemes` : 'No concept schemes found', !schemes.length);
  if (!schemes.some(s => s.iri === state.endpointScheme)) { loading = false; onDataChanged(); }
  if (state.endpointScheme && schemes.some(s => s.iri === state.endpointScheme)) openScheme(state.endpointScheme);
}

async function openScheme(iri: string) {
  inflight?.abort();
  const ctl = inflight = new AbortController();
  if (state.endpointScheme !== iri) { state.viewId = undefined; unsaved = undefined; }
  state.endpointScheme = iri;
  renderSchemes();
  renderViews();
  const { query, name } = currentQuery();
  const label = schemes.find(s => s.iri === iri)?.label ?? iri;
  showStatus(`Loading ${label}…`);
  const t0 = performance.now();
  try {
    const runner = new EndpointRunner(state.endpoint);
    const opts = { signal: ctl.signal, onProgress: (n: number) => showStatus(`Loading ${label}… ${n} concepts`) };
    const { quads, view } = query ? await loadView(runner, iri, query, opts) : { quads: await loadScheme(runner, iri, opts), view: undefined };
    remote = { endpoint: state.endpoint, scheme: iri, quads, ms: performance.now() - t0, view, viewName: name };
  } catch (e) {
    if ((e as Error).name !== 'AbortError') showStatus(e instanceof SparqlError ? e.message : String(e), true);
    return;
  }
  applyRemote();
}

$('ep-form').addEventListener('submit', e => { e.preventDefault(); connect(); });
schemeList.addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLElement>('[data-iri]');
  if (b) openScheme(b.dataset.iri!);
});

// ---------- source tabs ----------

const tabs = [...document.querySelectorAll<HTMLButtonElement>('.tabs [role=tab]')];
function setMode(mode: State['mode']) {
  state.mode = mode;
  tabs.forEach(t => t.setAttribute('aria-selected', String(t.dataset.mode === mode)));
  $('pane-turtle').hidden = mode !== 'turtle';
  $('pane-sparql').hidden = mode !== 'sparql';
  $('pane-url').hidden = mode !== 'url';
  $('scheme-field').hidden = mode === 'sparql' || schemeSel.options.length < 2;
  // Endpoint queries read SKOS only.
  $('style-field').hidden = mode === 'sparql';
  save();
}
tabs.forEach(t => t.addEventListener('click', () => {
  const mode = t.dataset.mode as State['mode'];
  if (mode === state.mode) return;
  inflight?.abort();
  setMode(mode);
  if (mode === 'turtle') applyTurtle();
  else if (mode === 'url') { if (urlText) applyTurtle(); else if (state.url) void loadUrl(); else { showStatus(''); urlInput.focus(); } }
  else if (remote) applyRemote();
  else if (state.endpoint) connect();
  else { showStatus(''); endpointInput.focus(); }
}));

let typing = 0;
ttl.addEventListener('input', () => {
  state.text = ttl.value;
  if (state.source !== 'custom') { state.source = 'custom'; fillExamples(); }
  clearTimeout(typing);
  typing = window.setTimeout(apply, 350);
});

exampleSel.addEventListener('change', () => {
  const ex = EXAMPLES.find(e => e.id === exampleSel.value);
  if (!ex) return;
  state.source = ex.id;
  state.text = ttl.value = ex.text;
  state.scheme = undefined;
  fillExamples();
  apply();
});

const fileInput = $<HTMLInputElement>('file');
$('open').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const f = fileInput.files?.[0];
  if (!f) return;
  state.text = ttl.value = await f.text();
  state.source = 'custom';
  state.scheme = undefined;
  fillExamples();
  apply();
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

async function loadUrl() {
  const url = rawUrl((urlInput.value || state.url).trim());
  if (!url) return;
  urlInput.value = state.url = url;
  save();
  inflight?.abort();
  const ctl = inflight = new AbortController();
  loading = true;
  showStatus('Loading…');
  const t0 = performance.now();
  let text: string;
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`.trim());
    text = await res.text();
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    // A network error from fetch is usually the server refusing cross-origin requests.
    showStatus(e instanceof TypeError ? 'Not reachable from this page (CORS or network)' : `Could not load: ${(e as Error).message}`, true);
    loading = false;
    onDataChanged();
    return;
  }
  urlText = urlTtl.value = text;
  state.scheme = undefined;
  if (state.mode !== 'url') return;
  applyTurtle();
  showStatus(`${status.textContent} · fetched in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

$('url-form').addEventListener('submit', e => { e.preventDefault(); void loadUrl(); });

styleSel.addEventListener('change', () => { state.style = styleSel.value as State['style']; state.scheme = undefined; apply(); });
schemeSel.addEventListener('change', () => { state.scheme = schemeSel.value; apply(); });
langSel.addEventListener('change', () => { state.lang = langSel.value; apply(); if (state.mode === 'sparql' && schemes.length) renderSchemes(); });

// ---------- toolbar ----------

const viewButtons = [...document.querySelectorAll<HTMLButtonElement>('#layout-seg button')];
function setView(v: View) {
  state.view = v;
  canvas.view = v;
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
$('export').addEventListener('click', () => {
  if (!tree) return;
  const name = tree.nodes.get(tree.root)!.label.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'vocab';
  const url = URL.createObjectURL(new Blob([canvas.toSVG({ theme: effectiveTheme(), colors: currentColors() })], { type: 'image/svg+xml' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${name}-${state.view}.svg` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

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
  const box = page === 'canvas' ? q : page === 'ontology' ? document.getElementById('odoc-q') as HTMLInputElement | null : null;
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

const appEl = document.querySelector<HTMLElement>('.app')!, builderEl = $('builder'), pageEl = $('page');
type Page = 'canvas' | 'browse' | 'list' | 'ontology' | 'search' | 'backend' | 'lucene' | 'resource' | 'views' | 'styles' | 'build';
const DOC_PAGES: Page[] = ['browse', 'list', 'ontology', 'search', 'backend', 'lucene', 'resource', 'views', 'styles'];
let page: Page = 'canvas';

const dataset = (): Dataset | undefined =>
  vocab && tree ? { vocab, tree, view: currentView, viewName: state.mode === 'sparql' ? remote?.viewName : undefined, lang: state.lang } : undefined;

function renderContext() {
  const root = tree?.nodes.get(tree.root);
  const viewName = state.mode === 'sparql' ? remote?.viewName : undefined;
  $('context').textContent = root ? [root.label, viewName].filter(Boolean).join(' · ') : '';
}

/** Redraws the current document page when the data under it changes. */
function onDataChanged() {
  renderContext();
  // The Lucene page reads the endpoint's index, not the loaded scheme.
  if (page !== 'canvas' && page !== 'build' && page !== 'styles' && page !== 'lucene') renderPage();
}

function renderPage() {
  const d = dataset();
  const endpoint = state.mode === 'sparql' && state.endpoint ? state.endpoint : undefined;
  const needsData = page === 'list' || page === 'browse' || page === 'ontology' || page === 'search' || (page === 'resource' && !endpoint);
  if (!d && loading && needsData) { pageEl.innerHTML = '<div class="doc"><p class="empty">Loading…</p></div>'; return; }
  const params = new URLSearchParams(location.search);
  // Pages set handlers on the shared element; one page's must not fire on the next.
  pageEl.oninput = pageEl.onchange = pageEl.onclick = pageEl.onsubmit = pageEl.onkeydown = pageEl.onmousedown = pageEl.ondragstart = pageEl.ondragover = pageEl.ondrop = pageEl.ondragend = null;
  if (page === 'list') showList(pageEl, d);
  else if (page === 'ontology') showOntology(pageEl, d);
  else if (page === 'browse') showBrowse(pageEl, d, params.get('at'), path => navigate(path));
  else if (page === 'search') showSearch(pageEl, d, params.get('q') ?? '', q => history.replaceState(null, '', q ? `/search?q=${encodeURIComponent(q)}` : '/search'));
  else if (page === 'backend') showBackendSearch(pageEl, { endpoint, lang: state.lang, schemeLabel: iri => schemes.find(s => s.iri === iri)?.label }, params.get('q') ?? '', q => history.replaceState(null, '', q ? `/backend-search?q=${encodeURIComponent(q)}` : '/backend-search'));
  else if (page === 'lucene') showLucene(pageEl, { endpoint, lang: state.lang, schemes: () => (connectedEndpoint === endpoint ? schemes : []), setEndpoint: useEndpoint }, params.get('q') ?? '', q => history.replaceState(null, '', q ? `/lucene?q=${encodeURIComponent(q)}` : '/lucene'));
  else if (page === 'resource') showResource(pageEl, d, new URLSearchParams(location.search).get('iri') ?? '', { endpoint }); else if (page === 'views') showViews(pageEl, viewHooks);
  else if (page === 'styles') showStyles(pageEl, buildTree(parseTurtle(EXAMPLES[0].text)));
}

function useView(v: SavedView) {
  inflight?.abort();
  setMode('sparql');
  state.endpoint = endpointInput.value = v.endpoint;
  state.endpointScheme = v.scheme;
  state.viewId = v.id;
  unsaved = undefined;
  save();
  loading = true;
  if (connectedEndpoint === v.endpoint) openScheme(v.scheme); else connect();
}

const viewHooks = {
  openCanvas(v: SavedView) { useView(v); navigate('/'); },
  openList(v: SavedView) { useView(v); navigate('/list'); },
  edit(v: SavedView) { useView(v); navigate('/build'); },
  schemeLabel: (v: SavedView) => (connectedEndpoint === v.endpoint ? schemes.find(s => s.iri === v.scheme)?.label : undefined),
};

function route() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  page = ({ '/build': 'build', '/browse': 'browse', '/list': 'list', '/ontology': 'ontology', '/search': 'search', '/backend-search': 'backend', '/lucene': 'lucene', '/resource': 'resource', '/views': 'views', '/styles': 'styles' } as Record<string, Page>)[path] ?? 'canvas';
  if (page === 'build' && !(state.mode === 'sparql' && state.endpoint && state.endpointScheme)) { navigate('/', true); return; }
  appEl.hidden = page !== 'canvas';
  builderEl.hidden = page !== 'build';
  pageEl.hidden = !DOC_PAGES.includes(page);
  document.querySelectorAll<HTMLAnchorElement>('.nav a').forEach(a => {
    if (a.dataset.route === page || (page === 'resource' && a.dataset.route === 'list')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  renderContext();
  if (page !== 'build') closeBuilder();
  if (page !== 'canvas' && page !== 'build') { renderPage(); window.scrollTo(0, 0); }
  if (page !== 'build') return;
  const scheme = state.endpointScheme!;
  const savedView = viewsFor(state.endpoint, scheme).find(v => v.id === state.viewId);
  openBuilder(builderEl, {
    endpoint: state.endpoint,
    scheme,
    schemeLabel: schemes.find(s => s.iri === scheme)?.label ?? savedView?.schemeLabel ?? scheme,
    view: savedView,
  }, {
    open(query, saved) {
      if (saved) { state.viewId = saved.id; unsaved = undefined; } else { state.viewId = 'unsaved'; unsaved = query; }
      save();
      navigate('/');
      openScheme(scheme);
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

// ---------- start ----------

ttl.value = state.text;
endpointInput.value = state.endpoint;
urlInput.value = state.url;
styleSel.value = state.style;
relatedBox.checked = canvas.related = state.related;
fillExamples();
setView(state.view);
setMode(state.mode);
if (state.viewId === 'unsaved') state.viewId = undefined;
if (state.mode === 'sparql' && state.endpoint) connect();
else if (state.mode === 'url' && state.url) void loadUrl();
else applyTurtle();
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

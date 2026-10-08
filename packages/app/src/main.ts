import '@wrybill/canvas';
import {
  EndpointRunner, ParseError, SparqlError, buildTree, buildVocab, listSchemes, loadScheme, parseTurtle, prefixesFor,
  splitViewResult, type Quad, type SchemeSummary, type Tree, type View, type ViewResult, type Vocab,
} from '@wrybill/core';
import { closeBuilder, openBuilder } from './builder.ts';
import { decorate } from './decorate.ts';
import { showBrowse } from './browse.ts';
import { showList, showResource, showStyles, showViews, type Dataset } from './pages.ts';
import { showSearch } from './search.ts';
import { EXAMPLES } from './examples.ts';
import { viewsFor, type SavedView } from './views.ts';
import '@wrybill/style/tokens.css';
import '@wrybill/style/base.css';
import '@wrybill/style/primitives.css';
import './app.css';
import { renderPanel } from './panel.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLElementTagNameMap['wrybill-canvas']>('canvas');
const ttl = $<HTMLTextAreaElement>('ttl');
const exampleSel = $<HTMLSelectElement>('example');
const schemeSel = $<HTMLSelectElement>('scheme');
const langSel = $<HTMLSelectElement>('lang');
const status = $<HTMLDivElement>('status');
const panel = $<HTMLElement>('panel');
const relatedBox = $<HTMLInputElement>('related');

interface State {
  mode: 'turtle' | 'sparql';
  source: string; text: string; view: View; related: boolean; scheme?: string; lang: string;
  endpoint: string; endpointScheme?: string;
  /** Saved view in use for the endpoint's scheme; none means every property. */
  viewId?: string;
}

const KEY = 'wrybill:state';
const load = (): State => {
  const fallback: State = { mode: 'turtle', source: EXAMPLES[0].id, text: EXAMPLES[0].text, view: 'nested', related: false, lang: 'en', endpoint: '' };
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
  tree = buildTree(vocab, schemeIri);
  currentView = view;
  if (view) decorate(tree, vocab, view, state.lang);
  canvas.tree = tree;
  renderPanel(panel, vocab, tree, tree.root, view);
  loading = false;
  onDataChanged();
  const n = tree.order.length - 1;
  showStatus(`${n} concept${n === 1 ? '' : 's'} · ${note}`);
  save();
}

function applyTurtle() {
  const t0 = performance.now(), firstLang = state.lang;
  let first: Vocab;
  try {
    first = parseTurtle(state.text, { lang: firstLang });
  } catch (e) {
    showStatus(e instanceof ParseError ? `${e.line ? `Line ${e.line}: ` : ''}${e.message}` : String(e), true);
    loading = false;
    onDataChanged();
    return;
  }
  if (!first.schemes.some(s => s.iri === state.scheme)) state.scheme = first.schemes[0]?.iri;
  setOptions(schemeSel, $('scheme-field'), first.schemes.map(s => [s.iri, s.label]), state.scheme ?? '');
  const n = first.schemes.length;
  show(lang => lang === firstLang ? first : parseTurtle(state.text, { lang }), state.scheme,
    `${n || 'no'} scheme${n === 1 ? '' : 's'} · ${Math.round(performance.now() - t0)} ms`);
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
  if (state.mode === 'turtle') applyTurtle(); else applyRemote();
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
    const quads = await loadScheme(new EndpointRunner(state.endpoint), iri, {
      signal: ctl.signal,
      query,
      onProgress: n => showStatus(`Loading ${label}… ${n} concepts`),
    });
    const split = query ? splitViewResult(quads) : undefined;
    remote = { endpoint: state.endpoint, scheme: iri, quads: split?.data ?? quads, ms: performance.now() - t0, view: split?.view, viewName: name };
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
  $('scheme-field').hidden = mode !== 'turtle' || schemeSel.options.length < 2;
  save();
}
tabs.forEach(t => t.addEventListener('click', () => {
  const mode = t.dataset.mode as State['mode'];
  if (mode === state.mode) return;
  inflight?.abort();
  setMode(mode);
  if (mode === 'turtle') applyTurtle();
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

schemeSel.addEventListener('change', () => { state.scheme = schemeSel.value; apply(); });
langSel.addEventListener('change', () => { state.lang = langSel.value; apply(); if (state.mode === 'sparql' && schemes.length) renderSchemes(); });

// ---------- toolbar ----------

const viewButtons = [...document.querySelectorAll<HTMLButtonElement>('.toolbar .seg button')];
function setView(v: View) {
  state.view = v;
  canvas.view = v;
  viewButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
  save();
}
viewButtons.forEach(b => b.addEventListener('click', () => setView(b.dataset.view as View)));

relatedBox.addEventListener('change', () => { state.related = canvas.related = relatedBox.checked; save(); });
$('expand').addEventListener('click', () => canvas.expandAll());
$('collapse').addEventListener('click', () => canvas.collapseAll());
$('fit').addEventListener('click', () => canvas.fit());
$('export').addEventListener('click', () => {
  if (!tree) return;
  const name = tree.nodes.get(tree.root)!.label.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'vocab';
  const url = URL.createObjectURL(new Blob([canvas.toSVG()], { type: 'image/svg+xml' }));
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
  if (e.key === '/' && !typing) { e.preventDefault(); q.focus(); q.select(); }
});

// ---------- details panel ----------

canvas.addEventListener('select', e => {
  if (vocab && tree) renderPanel(panel, vocab, tree, (e as CustomEvent<{ id: string }>).detail.id, currentView);
});
panel.addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLElement>('[data-go]');
  if (!b || !vocab || !tree) return;
  canvas.reveal(b.dataset.go!);
  renderPanel(panel, vocab, tree, b.dataset.go!, currentView);
});

// ---------- builder and routing ----------

const appEl = document.querySelector<HTMLElement>('.app')!, builderEl = $('builder'), pageEl = $('page');
type Page = 'canvas' | 'browse' | 'list' | 'search' | 'resource' | 'views' | 'styles' | 'build';
const DOC_PAGES: Page[] = ['browse', 'list', 'search', 'resource', 'views', 'styles'];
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
  if (page !== 'canvas' && page !== 'build' && page !== 'styles') renderPage();
}

function renderPage() {
  const d = dataset();
  const endpoint = state.mode === 'sparql' && state.endpoint ? state.endpoint : undefined;
  const needsData = page === 'list' || page === 'browse' || page === 'search' || (page === 'resource' && !endpoint);
  if (!d && loading && needsData) { pageEl.innerHTML = '<div class="doc"><p class="empty">Loading…</p></div>'; return; }
  const params = new URLSearchParams(location.search);
  if (page === 'list') showList(pageEl, d);
  else if (page === 'browse') showBrowse(pageEl, d, params.get('at'), path => navigate(path));
  else if (page === 'search') showSearch(pageEl, d, params.get('q') ?? '', q => history.replaceState(null, '', q ? `/search?q=${encodeURIComponent(q)}` : '/search'));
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
  page = ({ '/build': 'build', '/browse': 'browse', '/list': 'list', '/search': 'search', '/resource': 'resource', '/views': 'views', '/styles': 'styles' } as Record<string, Page>)[path] ?? 'canvas';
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

// ---------- start ----------

ttl.value = state.text;
endpointInput.value = state.endpoint;
relatedBox.checked = canvas.related = state.related;
fillExamples();
setView(state.view);
setMode(state.mode);
if (state.viewId === 'unsaved') state.viewId = undefined;
if (state.mode === 'sparql' && state.endpoint) connect(); else applyTurtle();
route();

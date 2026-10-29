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
import { showSearchPage, type Scope } from './search.ts';
import { EXAMPLES } from './examples.ts';
import { openStatus, showOpen, sourceFor, type OpenHooks, type Profile } from './open.ts';
import { noteRecent, type Recent } from './recent.ts';
import { renderMarkdown } from '@wrybill/render';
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
  /** The file name when the Turtle came from a file, for the scheme switcher and the recent list. */
  fileName?: string;
  /** Whether the source drawer and the details panel are open on the canvas page. */
  drawer: boolean;
  panel: boolean;
}

const KEY = 'wrybill:state';
/** True on a browser that has never saved state: the first visit opens the Open screen. */
let firstVisit = false;
const load = (): State => {
  const fallback: State = { mode: 'turtle', source: EXAMPLES[0].id, text: EXAMPLES[0].text, view: 'nested', related: false, lang: 'en', endpoint: '', url: '', style: 'auto', owlTree: 'classes', drawer: false, panel: true };
  try {
    // State saved before the rename from vocviz is still read.
    const s = JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem('vocviz:state') ?? 'null');
    if (!s) { firstVisit = true; return fallback; }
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
  if (page === 'open') openStatus(pageEl, text, error);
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
  if (revealAfterLoad) {
    const at = revealAfterLoad;
    revealAfterLoad = undefined;
    if (tree.nodes.has(at)) { void canvas.reveal(at); setTimeout(() => { if (vocab && tree) renderPanel(panel, vocab, tree, at, currentView); }, 0); }
  }
  void loadTerms(state.mode === 'sparql' && state.endpoint ? state.endpoint : undefined, state.lang).then(changed => {
    if (!changed || !vocab || !tree) return;
    renderPanel(panel, vocab, tree, tree.root, currentView);
    if (page !== 'canvas' && page !== 'build' && page !== 'styles' && !(page === 'search' && scopeParam() === 'lucene')) renderPage();
  });
  // Compact and layered are wide; fitting the whole tree makes it unreadable, so start two levels deep.
  if (state.view !== 'nested') canvas.expandToDepth(2);
  renderPanel(panel, vocab, tree, tree.root, view);
  loading = false;
  const n = tree.order.filter(id => tree!.nodes.get(id)!.concept && !tree!.nodes.get(id)!.concept!.group).length;
  rememberRecent(tree, n, classes ? 'classes' : owl ? 'terms' : 'concepts');
  onDataChanged();
  showStatus(`${n} ${classes ? (n === 1 ? 'class' : 'classes') : `${owl ? 'term' : 'concept'}${n === 1 ? '' : 's'}`} · ${note}`);
  save();
}

/** Adds what was just shown to the recent list on the Open screen. */
function rememberRecent(t: Tree, n: number, what: string) {
  const label = t.nodes.get(t.root)!.label;
  const note = `${n} ${what}`;
  if (state.mode === 'sparql') { if (state.endpointScheme) noteRecent({ kind: 'endpoint', ref: state.endpoint, scheme: state.endpointScheme, label, note }); }
  else if (state.mode === 'url') { if (state.url) noteRecent({ kind: 'url', ref: state.url, label, note }); }
  else if (state.source !== 'custom') noteRecent({ kind: 'example', ref: state.source, label, note });
  else noteRecent({ kind: 'text', ref: state.fileName ?? 'pasted', label: state.fileName ?? label, note, text: state.text });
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
  if (page === 'views' || page === 'open') renderPage();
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
  state.fileName = undefined;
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
  openFile(f);
  fileInput.value = '';
});

/** Reads a Turtle file into the editor and shows it. */
async function openFile(f: File) {
  inflight?.abort();
  state.text = ttl.value = await f.text();
  state.source = 'custom';
  state.fileName = f.name;
  state.scheme = undefined;
  fillExamples();
  if (state.mode !== 'turtle') setMode('turtle');
  apply();
}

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
  vocab && tree ? { vocab, tree, view: currentView, viewName: state.mode === 'sparql' ? remote?.viewName : undefined, lang: state.lang } : undefined;

/** The scheme switcher in the top bar: what is loaded, from where, and how much. */
function renderContext() {
  const root = tree?.nodes.get(tree.root);
  const viewName = state.mode === 'sparql' ? remote?.viewName : undefined;
  const name = $('scheme-name'), tag = $('scheme-tag'), count = $('scheme-n');
  if (!root) { name.textContent = loading ? 'Loading…' : 'Open data'; tag.hidden = true; count.textContent = ''; return; }
  name.textContent = [root.label, viewName].filter(Boolean).join(' · ');
  name.classList.toggle('iri', !!root.unlabelled);
  tag.hidden = false;
  tag.textContent = state.mode === 'sparql' ? 'endpoint' : state.mode === 'url' ? 'url' : state.source !== 'custom' ? 'example' : state.fileName ? 'file' : 'turtle';
  count.textContent = tree ? String(tree.order.length - 1) : '';
}

/** Redraws the current document page when the data under it changes. */
function onDataChanged() {
  renderContext();
  // The Lucene search reads the endpoint's index, not the loaded scheme.
  if (page !== 'canvas' && page !== 'build' && page !== 'styles' && !(page === 'search' && scopeParam() === 'lucene')) renderPage();
}

const scopeParam = (): Scope => {
  const s = new URLSearchParams(location.search).get('scope');
  return s === 'sparql' || s === 'lucene' ? s : 'browser';
};

function renderPage() {
  const d = dataset();
  const endpoint = state.mode === 'sparql' && state.endpoint ? state.endpoint : undefined;
  const needsData = page === 'list' || page === 'browse' || page === 'ontology' || page === 'search' || (page === 'resource' && !endpoint);
  if (!d && loading && needsData) { pageEl.innerHTML = '<div class="doc"><p class="empty">Loading…</p></div>'; return; }
  const params = new URLSearchParams(location.search);
  // Pages set handlers on the shared element; one page's must not fire on the next.
  pageEl.oninput = pageEl.onchange = pageEl.onclick = pageEl.onsubmit = pageEl.onkeydown = pageEl.onmousedown = pageEl.ondragstart = pageEl.ondragover = pageEl.ondrop = pageEl.ondragend = null;
  if (page === 'open') showOpen(pageEl, openHooks, sourceFor(state.mode));
  else if (page === 'list') showList(pageEl, d);
  else if (page === 'ontology') showOntology(pageEl, d);
  else if (page === 'browse') showBrowse(pageEl, d, params.get('at'), path => navigate(path));
  else if (page === 'search') {
    const scope = scopeParam();
    const href = (sc: Scope, q: string) => `/search?scope=${sc}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
    showSearchPage(pageEl, {
      scope, dataset: d, endpoint, lang: state.lang,
      schemeLabel: iri => schemes.find(s => s.iri === iri)?.label,
      schemes: () => (connectedEndpoint === endpoint ? schemes : []),
      setEndpoint: useEndpoint,
      setScope: sc => navigate(href(sc, new URLSearchParams(location.search).get('q') ?? '')),
    }, params.get('q') ?? '', q => history.replaceState(null, '', href(scope, q)));
  }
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
  // The three search pages became scopes of one page.
  if (path === '/backend-search' || path === '/lucene') { navigate(`/search?scope=${path === '/lucene' ? 'lucene' : 'sparql'}${location.search.replace(/^\?/, '&')}`, true); return; }
  page = ({ '/open': 'open', '/build': 'build', '/browse': 'browse', '/list': 'list', '/ontology': 'ontology', '/search': 'search', '/resource': 'resource', '/views': 'views', '/styles': 'styles' } as Record<string, Page>)[path] ?? 'canvas';
  if (page === 'build' && !(state.mode === 'sparql' && state.endpoint && state.endpointScheme)) { navigate('/', true); return; }
  // /?at=<iri> opens the canvas on a concept.
  if (page === 'canvas') {
    const at = new URLSearchParams(location.search).get('at');
    if (at) { history.replaceState(null, '', '/'); if (vocab && tree?.nodes.has(at)) { void canvas.reveal(at); renderPanel(panel, vocab, tree, at, currentView); } else revealAfterLoad = at; }
  }
  appEl.hidden = page !== 'canvas';
  builderEl.hidden = page !== 'build';
  pageEl.hidden = !DOC_PAGES.includes(page);
  document.querySelectorAll<HTMLAnchorElement>('.nav a, .scheme-btn').forEach(a => {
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

// ---------- the Open screen ----------

const openHooks: OpenHooks = {
  detected() {
    if (!vocab || !tree) return undefined;
    const root = tree.nodes.get(tree.root)!;
    const owl = vocab.style === 'owl';
    const n = tree.order.filter(id => tree!.nodes.get(id)!.concept && !tree!.nodes.get(id)!.concept!.group).length;
    const depth = Math.max(0, ...tree.order.map(i => tree!.nodes.get(i)!.depth));
    const schemesN = vocab.schemes.length;
    const note = [
      `${schemesN} ${owl ? (schemesN === 1 ? 'ontology' : 'ontologies') : (schemesN === 1 ? 'concept scheme' : 'concept schemes')}`,
      `${n} ${owl ? (state.owlTree === 'classes' ? 'classes' : 'terms') : 'concepts'}`, `depth ${depth}`, vocab.languages.join(', '),
    ].filter(Boolean).join(' · ');
    const extra = `${vocab.quads.length} triples${state.mode === 'sparql' ? ` from ${state.endpoint}` : ''}`;
    return { style: owl ? 'owl' : 'skos', auto: state.style === 'auto', label: root.label, note, extra };
  },
  loading: () => loading,
  status: () => ({ text: status.textContent ?? '', error: status.classList.contains('error') }),
  profile: () => state.style,
  setProfile(p: Profile) { state.style = styleSel.value = p; state.scheme = undefined; apply(); },
  openText(text: string) {
    inflight?.abort();
    state.text = ttl.value = text; state.source = 'custom'; state.fileName = undefined; state.scheme = undefined;
    fillExamples();
    setMode('turtle');
    apply();
  },
  openFile: f => void openFile(f),
  openUrl(url: string) { inflight?.abort(); setMode('url'); urlInput.value = url; void loadUrl(); },
  connect(endpoint: string) { useEndpoint(endpoint); },
  endpoint: () => state.endpoint,
  schemes: () => (connectedEndpoint === state.endpoint ? schemes : []),
  currentScheme: () => state.endpointScheme,
  openScheme(iri: string) { void openScheme(iri); },
  openExample(id: string) {
    const ex = EXAMPLES.find(e => e.id === id);
    if (!ex) return;
    inflight?.abort();
    state.source = ex.id; state.text = ttl.value = ex.text; state.fileName = undefined; state.scheme = undefined;
    fillExamples();
    setMode('turtle');
    apply();
    navigate('/');
  },
  openRecent(r: Recent) {
    if (r.kind === 'example') { openHooks.openExample(r.ref); return; }
    if (r.kind === 'url') { openHooks.openUrl(r.ref); return; }
    if (r.kind === 'endpoint') {
      inflight?.abort();
      setMode('sparql');
      state.endpoint = endpointInput.value = r.ref; state.endpointScheme = r.scheme; state.viewId = undefined; unsaved = undefined;
      save(); loading = true; renderContext();
      if (connectedEndpoint === r.ref && r.scheme) void openScheme(r.scheme); else void connect();
      return;
    }
    if (r.text) { openHooks.openText(r.text); state.fileName = r.ref === 'pasted' ? undefined : r.ref; save(); renderContext(); }
    else showStatus('The text of this entry was too large to keep. Open the file again.', true);
  },
  url: () => state.url,
  go() { navigate('/'); },
};

// ---------- start ----------

ttl.value = state.text;
endpointInput.value = state.endpoint;
urlInput.value = state.url;
styleSel.value = state.style;
relatedBox.checked = canvas.related = state.related;
fillExamples();
setView(state.view);
setMode(state.mode);
drawRail();
if (state.viewId === 'unsaved') state.viewId = undefined;
// A first visit lands on the Open screen, with the first example already drawn behind it.
if (firstVisit && (location.pathname.replace(/\/+$/, '') || '/') === '/' && !location.search) history.replaceState(null, '', '/open');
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

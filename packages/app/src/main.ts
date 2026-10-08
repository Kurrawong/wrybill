import '@wrybill/map';
import {
  EndpointRunner, ParseError, SparqlError, buildTree, buildVocab, listSchemes, loadScheme, parseTurtle, prefixesFor,
  splitViewResult, type Quad, type SchemeSummary, type Tree, type View, type ViewResult, type Vocab,
} from '@wrybill/core';
import { closeBuilder, openBuilder } from './builder.ts';
import { decorate } from './decorate.ts';
import { EXAMPLES } from './examples.ts';
import { viewsFor } from './views.ts';
import './app.css';
import { renderPanel } from './panel.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const map = $<HTMLElementTagNameMap['wrybill-map']>('map');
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
  map.tree = tree;
  renderPanel(panel, vocab, tree, tree.root, view);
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
    if ((e as Error).name !== 'AbortError') showStatus(e instanceof SparqlError ? e.message : String(e), true);
    return;
  }
  renderSchemes();
  showStatus(schemes.length ? `${schemes.length} schemes` : 'No concept schemes found', !schemes.length);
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
  map.view = v;
  viewButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
  save();
}
viewButtons.forEach(b => b.addEventListener('click', () => setView(b.dataset.view as View)));

relatedBox.addEventListener('change', () => { state.related = map.related = relatedBox.checked; save(); });
$('expand').addEventListener('click', () => map.expandAll());
$('collapse').addEventListener('click', () => map.collapseAll());
$('fit').addEventListener('click', () => map.fit());
$('export').addEventListener('click', () => {
  if (!tree) return;
  const name = tree.nodes.get(tree.root)!.label.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'vocab';
  const url = URL.createObjectURL(new Blob([map.toSVG()], { type: 'image/svg+xml' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${name}-${state.view}.svg` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// ---------- filter ----------

const q = $<HTMLInputElement>('q');
const qcount = $<HTMLOutputElement>('qcount');
const qprev = $<HTMLButtonElement>('qprev'), qnext = $<HTMLButtonElement>('qnext'), qshow = $<HTMLButtonElement>('qshow');

function showCount(position?: number) {
  const n = map.filterMatches.length;
  const on = q.value.trim() !== '';
  qcount.value = !on ? '' : !n ? 'No matches' : position ? `${position} / ${n}` : `${n} match${n === 1 ? '' : 'es'}`;
  qprev.disabled = qnext.disabled = qshow.disabled = !n;
}
let filtering = 0;
q.addEventListener('input', () => {
  clearTimeout(filtering);
  filtering = window.setTimeout(() => { map.filter = q.value; showCount(); }, 120);
});
async function step(dir: 1 | -1) {
  clearTimeout(filtering);
  map.filter = q.value;
  const id = await map.nextMatch(dir);
  if (id) showCount(map.filterMatches.indexOf(id) + 1);
}
q.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
  if (e.key === 'Escape') { q.value = ''; map.filter = ''; showCount(); }
});
qnext.addEventListener('click', () => step(1));
qprev.addEventListener('click', () => step(-1));
$<HTMLInputElement>('qdefs').addEventListener('change', e => { map.filterDefinitions = (e.target as HTMLInputElement).checked; showCount(); });
qshow.addEventListener('click', () => map.expandToMatches());
map.addEventListener('filter', () => showCount());
document.addEventListener('keydown', e => {
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
  if (e.key === '/' && !typing) { e.preventDefault(); q.focus(); q.select(); }
});

// ---------- details panel ----------

map.addEventListener('select', e => {
  if (vocab && tree) renderPanel(panel, vocab, tree, (e as CustomEvent<{ id: string }>).detail.id, currentView);
});
panel.addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLElement>('[data-go]');
  if (!b || !vocab || !tree) return;
  map.reveal(b.dataset.go!);
  renderPanel(panel, vocab, tree, b.dataset.go!, currentView);
});

// ---------- builder and routing ----------

const appEl = document.querySelector<HTMLElement>('.app')!, builderEl = $('builder');

function route() {
  const building = location.pathname.replace(/\/+$/, '') === '/build';
  if (building && !(state.mode === 'sparql' && state.endpoint && state.endpointScheme)) { navigate('/', true); return; }
  appEl.hidden = building;
  builderEl.hidden = !building;
  if (!building) { closeBuilder(); return; }
  const scheme = state.endpointScheme!;
  openBuilder(builderEl, {
    endpoint: state.endpoint,
    scheme,
    schemeLabel: schemes.find(s => s.iri === scheme)?.label ?? scheme,
    view: viewsFor(state.endpoint, scheme).find(v => v.id === state.viewId),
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
  if (location.pathname !== path) history[replace ? 'replaceState' : 'pushState'](null, '', path);
  route();
}

$('build').addEventListener('click', () => navigate('/build'));
addEventListener('popstate', route);

// ---------- start ----------

ttl.value = state.text;
endpointInput.value = state.endpoint;
relatedBox.checked = map.related = state.related;
fillExamples();
setView(state.view);
setMode(state.mode);
if (state.viewId === 'unsaved') state.viewId = undefined;
if (state.mode === 'sparql' && state.endpoint) connect(); else applyTurtle();
route();

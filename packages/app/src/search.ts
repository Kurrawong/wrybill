import { ConceptSearch, ancestorsOf, conceptParent, conceptsOf, highlightRanges, matchedAltLabels, narrowerOf, type Hit, type Tree } from '@wrybill/core';
import { html, resourceHref, type SafeHtml } from '@wrybill/render';
import { browseHref } from './browse.ts';
import { countBar } from './facet-bar.ts';
import type { Dataset } from './pages.ts';
import { SKOS, members, term } from './terms.ts';
import { showBackendSearch } from './backend-search.ts';
import { closeSearchDesigner, type SearchDesignHooks } from './search-designer.ts';
import type { SchemeSummary } from '@wrybill/core';
import { fixedLucene, canvasPath } from './deployment.ts';
import { kindOf } from './runner.ts';
import { siteKey } from './base.ts';

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/**
 * One Search page with three scopes. Browser: the scheme loaded in this browser, with facets
 * (this file). SPARQL: the source matches and ranks, with stored queries, whatever the source is
 * (backend-search.ts). Jena-Lucene: a form over a SPARQL endpoint's text indexes (lucene.ts),
 * which loads with the RDF parser it needs when the scope is first opened.
 */
export type Scope = 'browser' | 'sparql' | 'lucene';

export interface SearchPageContext {
  scope: Scope;
  dataset: Dataset | undefined;
  /** The key of the current source (see runner.ts), if there is one. */
  source?: string;
  sourceName?: string;
  /** The source's key when it is a SPARQL endpoint or the sqlib server, which Jena-Lucene needs. */
  endpoint?: string;
  lang: string;
  schemeLabel: (iri: string) => string | undefined;
  schemes: () => SchemeSummary[];
  /** The jena-text index names to search, and names to suggest. */
  indexes: { instance: string; reference: string; names: string[] };
  setIndexes: (instance: string, reference: string) => void;
  chooseSource: () => void;
  setScope: (scope: Scope) => void;
  /** The SPARQL scope's search design in use. */
  design?: SearchDesignHooks;
  /**
   * Keys that answer the Jena-Lucene page's calls in this page (runner.ts IN_PAGE_LUCENE and
   * IN_PAGE_SPARQL), when the deployment ships the code or queries. The Browser scope, as
   * JavaScript, and the SPARQL scope then draw that page.
   */
  inPage?: { javascript?: string; sparql?: string };
}

let lucene: Promise<typeof import('./lucene.ts')> | undefined;
/** The Lucene module, loaded on first use. */
export const loadLucene = () => (lucene ??= import('./lucene.ts'));

export function showSearchPage(el: HTMLElement, ctx: SearchPageContext, q: string, setQuery: (q: string) => void) {
  const src = !!ctx.source, ep = !!ctx.endpoint;
  // The data the other pages read is in this browser; Jena-Lucene search reads an endpoint's indexes.
  const inBrowser = !ctx.source || kindOf(ctx.source) === 'page';
  const scopes: [Scope, string, string, boolean][] = [
    ctx.inPage?.javascript
      ? ['browser', 'JavaScript', 'The search page answered by JavaScript over the data loaded in this browser', true]
      : ['browser', 'Browser', 'The data loaded in this browser. Search, facets and filters run here.', true],
    ctx.inPage?.sparql
      ? ['sparql', 'SPARQL', 'The search page answered by stored SPARQL queries on the store in this browser', true]
      : ['sparql', 'SPARQL', src ? 'The source matches and ranks, over every concept it holds' : 'Needs a source', src],
    ['lucene', 'Jena-Lucene', ep ? 'Full text through jena-text indexes at the endpoint' : 'Needs a SPARQL endpoint with jena-text', ep],
  ];
  const ix = ctx.indexes;
  // A deployment that fixes the scope and indexes leaves out the controls that change them.
  const fixed = ctx.scope === 'lucene' && fixedLucene(ctx.endpoint);
  el.innerHTML = String(html`
    <div class="search-page">
      <div class="scope"${fixed && html` hidden`}>
        <div class="seg" role="group" aria-label="Where to search">${scopes.map(([id, label, title, on]) => html`
          <button type="button" data-scope="${id}" aria-pressed="${id === ctx.scope}" title="${title}" ${!on && html`disabled`}>${label}</button>`)}
        </div>
        ${!ep && html`<span class="meta">Jena-Lucene needs an endpoint. <a href="/open" data-nav>Connect one</a></span>`}
        ${ctx.scope === 'lucene' && ep && inBrowser && html`<span class="warn-note" role="note" title="${`No Jena Fuseki runs in a browser, so Jena-Lucene search sends its queries to ${ctx.endpoint}. Every other page reads the data loaded in this browser.`}"><svg class="i sm" aria-hidden="true"><use href="#i-help"/></svg>${`Runs at ${hostOf(ctx.endpoint!)}, not in this browser`}</span>`}
        ${ctx.scope === 'lucene' && ep && html`<form class="lucene-idx" data-indexes>
          <label class="field"><span title="text:indexId of the index holding the data searched">Instance</span><input name="instance" list="lucene-names" value="${ix.instance}" required autocomplete="off" spellcheck="false"></label>
          <label class="field"><span title="text:indexId of the index holding the controlled terms. Empty when one index holds both.">Terminology</span><input name="reference" list="lucene-names" value="${ix.reference}" autocomplete="off" spellcheck="false"></label>
          <datalist id="lucene-names">${ix.names.map(n => html`<option value="${n}"></option>`)}</datalist>
          <button class="btn" type="submit">Load indexes</button>
        </form>`}
      </div>
      <div class="scope-body"></div>
    </div>`);
  const bar = el.querySelector<HTMLElement>('.scope')!;
  bar.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-scope]');
    if (b && !b.disabled && b.dataset.scope !== ctx.scope) ctx.setScope(b.dataset.scope as Scope);
  });
  bar.addEventListener('submit', e => {
    const f = (e.target as Element).closest<HTMLFormElement>('[data-indexes]');
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    const value = (name: string) => (f.elements.namedItem(name) as HTMLInputElement).value.trim();
    if (value('instance')) ctx.setIndexes(value('instance'), value('reference'));
  });
  const body = el.querySelector<HTMLElement>('.scope-body')!;
  if (ctx.scope !== 'sparql') closeSearchDesigner();
  const inPageKey = ctx.scope === 'browser' ? ctx.inPage?.javascript : ctx.scope === 'sparql' ? ctx.inPage?.sparql : undefined;
  if (inPageKey) {
    body.innerHTML = '<div class="doc"><p class="empty">Loading…</p></div>';
    void loadLucene().then(m => {
      if (!body.isConnected) return;
      m.showLucene(body, { endpoint: inPageKey, lang: ctx.lang, schemes: ctx.schemes, chooseSource: ctx.chooseSource }, q, setQuery);
    });
  }
  else if (ctx.scope === 'sparql') showBackendSearch(body, { endpoint: ctx.source, sourceName: ctx.sourceName, lang: ctx.lang, schemeLabel: ctx.schemeLabel, design: ctx.design }, q, setQuery);
  else if (ctx.scope === 'lucene' && !ep) body.innerHTML = String(html`<div class="doc"><p class="empty">No SPARQL endpoint</p></div>`);
  else if (ctx.scope === 'lucene') {
    body.innerHTML = '<div class="doc"><p class="empty">Loading…</p></div>';
    void loadLucene().then(m => {
      if (!body.isConnected) return;
      m.showLucene(body, { endpoint: ctx.endpoint, lang: ctx.lang, schemes: ctx.schemes, chooseSource: ctx.chooseSource }, q, setQuery);
    });
  }
  else showSearch(body, ctx.dataset, q, setQuery, { scope: ctx.scope, source: !!ctx.source, setScope: ctx.setScope });
}


/**
 * Search over the loaded scheme, in one of two modes:
 *
 * - Search, whenever there is query text: concepts that match are hits, scored by MiniSearch
 *   (labels weighted above altLabels, altLabels above definitions) and ordered by that score.
 *   Facets narrow the hits; they do not change the mode. Sorting by label or notation is allowed.
 * - Filter, when there are facets and no text: there is no score, so results are ordered by
 *   label, notation or hierarchy, never by relevance.
 *
 * The query, sort and applied facets live in the URL (`q`, `sort`, `f=<facet>:<value>`), so a
 * reload or a shared link restores them. `under=<iri>` applies the Under facet to the top
 * concept above that IRI.
 */

const PAGE = 25;
const SUGGESTIONS = 8;
const RECENT = 8;
const RECENT_KEY = siteKey('wrybill:recent-searches');
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const searches = new WeakMap<Tree, ConceptSearch>();

type Sort = 'relevance' | 'label' | 'notation' | 'tree';
const SORTS: Sort[] = ['relevance', 'label', 'notation', 'tree'];

interface Facet {
  key: string;
  title: string;
  values: { value: string; label: string }[];
  test: (id: string, value: string) => boolean;
}

const state = {
  /** Selected values per facet key. */
  picked: new Map<string, Set<string>>(),
  sort: undefined as Sort | undefined,
  start: 0,
  /** Facets showing all their values rather than the first few. */
  opened: new Set<string>(),
  /** The facet tray is open (phones). */
  tray: false,
};
const FACET_ROWS = 6;

/** A link to the browser-scope search, with a query and a branch (the IRI of a concept to search under). */
export function searchHref(q?: string, under?: string): string {
  const p = new URLSearchParams();
  if (q) p.set('q', q);
  if (under) p.set('under', under);
  const s = p.toString();
  return s ? `/search?${s}` : '/search';
}

const SCOPE_NAMES: Record<Scope, string> = { browser: 'browser', sparql: 'SPARQL', lucene: 'Jena-Lucene' };

/** The top concept `id` descends from, through collections. */
function topOf(t: Tree, id: string): string {
  let n = id;
  for (let p = conceptParent(t, n); p && p !== t.root; p = conceptParent(t, p)) n = p;
  return n;
}

function facetsFor(d: Dataset): Facet[] {
  const t = d.tree;
  const node = (id: string) => t.nodes.get(id)!;
  const concepts = conceptsOf(t);
  const depths = [...new Set(concepts.map(id => node(id).depth))].sort((a, b) => a - b);
  const facets: Facet[] = [
    { key: 'under', title: 'Under', values: narrowerOf(t, t.root).map(k => ({ value: k, label: node(k).label })), test: (id, v) => topOf(t, id) === v },
    { key: 'level', title: 'Level', values: depths.map(n => ({ value: String(n), label: n === 1 ? `Top ${members(d.vocab)}` : `Level ${n}` })), test: (id, v) => node(id).depth === Number(v) },
    { key: 'narrower', title: term(SKOS + 'narrower'), values: [{ value: 'yes', label: 'Has narrower' }, { value: 'no', label: 'None' }], test: (id, v) => (narrowerOf(t, id).length > 0) === (v === 'yes') },
  ];
  const collections = d.vocab.collections ?? [];
  if (collections.length) facets.push({ key: 'collection', title: 'Collection', values: collections.map(c => ({ value: c.iri, label: c.label })), test: (id, v) => !!node(id).concept?.collections?.includes(v) });
  const missing = [...new Set(concepts.flatMap(id => node(id).missing ?? []))].sort();
  if (missing.length) facets.push({ key: 'missing', title: 'Missing', values: missing.map(p => ({ value: p, label: p })), test: (id, v) => !!node(id).missing?.includes(v) });
  return facets;
}

/** True when `id` passes every facet that has a selection, except `skip`. Values within a facet are alternatives. */
function passes(facets: Facet[], id: string, skip?: string): boolean {
  return facets.every(f => {
    const picked = state.picked.get(f.key);
    return f.key === skip || !picked?.size || [...picked].some(v => f.test(id, v));
  });
}

const filtering = () => [...state.picked.values()].some(s => s.size);

function marked(text: string, terms: string[]): SafeHtml {
  const ranges = highlightRanges(text, terms);
  let at = 0;
  const parts: (SafeHtml | string)[] = [];
  for (const [a, b] of ranges) { parts.push(text.slice(at, a), html`<mark>${text.slice(a, b)}</mark>`); at = b; }
  parts.push(text.slice(at));
  return html`${parts}`;
}

/** The label with the part not yet typed in bold: the matched words plain, the rest emphasised. */
function completion(text: string, terms: string[]): SafeHtml {
  const ranges = highlightRanges(text, terms);
  if (!ranges.length) return html`<b>${text}</b>`;
  let at = 0;
  const parts: (SafeHtml | string)[] = [];
  for (const [a, b] of ranges) { parts.push(html`<b>${text.slice(at, a)}</b>`, text.slice(a, b)); at = b; }
  parts.push(html`<b>${text.slice(at)}</b>`);
  return html`${parts}`;
}

/** Up to about 200 characters of a definition, around its first matched word. */
function snippet(text: string, terms: string[]): SafeHtml {
  const first = highlightRanges(text, terms)[0];
  const from = first && first[0] > 120 ? text.lastIndexOf(' ', first[0] - 60) + 1 : 0;
  const cut = text.slice(from, from + 200);
  return html`${from > 0 && '…'}${marked(cut, terms)}${from + 200 < text.length && '…'}`;
}

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** The label (or alternative label, or a word of one) nearest to `q`, when one is near enough. */
function nearestLabel(t: Tree, q: string): string | undefined {
  const query = q.trim().toLowerCase();
  if (query.length < 3) return undefined;
  const limit = Math.max(1, Math.floor(query.length / 3));
  let best: { text: string; d: number } | undefined;
  for (const id of conceptsOf(t)) {
    const c = t.nodes.get(id)!.concept!;
    if (c.unlabelled) continue;
    for (const text of [c.label, ...c.altLabels]) {
      const candidates = [text, ...(text.includes(' ') ? text.split(/\s+/) : [])];
      for (const cand of candidates) {
        const lower = cand.toLowerCase();
        if (lower === query || Math.abs(lower.length - query.length) > limit) continue;
        const d = levenshtein(lower, query);
        if (d <= limit && (!best || d < best.d)) best = { text: cand, d };
      }
    }
  }
  return best?.text;
}

function searchOf(t: Tree): ConceptSearch {
  let s = searches.get(t);
  if (!s) searches.set(t, (s = new ConceptSearch(t)));
  return s;
}

/** Fields a hit matched in other than the label, named for a tag; hidden labels are never named. */
function matchedFields(h: Hit): string[] {
  const fields = new Set(Object.values(h.match).flat());
  if (fields.has('label')) return [];
  return ['alt', 'definition'].filter(f => fields.has(f));
}

function readRecent(): Record<string, string[]> {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '{}') as Record<string, string[]>; } catch { return {}; }
}

function recentFor(scheme: string): string[] {
  const list = readRecent()[scheme];
  return Array.isArray(list) ? list.filter(q => typeof q === 'string') : [];
}

/** Records a submitted query, most recent first, at most `RECENT` per scheme. */
function remember(scheme: string, q: string) {
  const query = q.trim();
  if (!query) return;
  const all = readRecent();
  all[scheme] = [query, ...recentFor(scheme).filter(x => x !== query)].slice(0, RECENT);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(all)); } catch { /* storage full or unavailable */ }
}

/** Writes the query, sort and applied facets to the URL, keeping the scope. */
function writeUrl(q: string) {
  const p = new URLSearchParams(location.search);
  const scope = p.get('scope');
  const next = new URLSearchParams();
  if (scope) next.set('scope', scope);
  if (q) next.set('q', q);
  if (state.sort) next.set('sort', state.sort);
  for (const [key, set] of state.picked) for (const v of set) next.append('f', `${key}:${v}`);
  const s = next.toString();
  history.replaceState(null, '', `${location.pathname}${s ? `?${s}` : ''}`);
}

/** Reads the sort and applied facets from the URL. */
function readUrl(t: Tree) {
  const p = new URLSearchParams(location.search);
  const sort = p.get('sort');
  state.sort = SORTS.includes(sort as Sort) ? (sort as Sort) : undefined;
  state.picked = new Map();
  for (const f of p.getAll('f')) {
    const i = f.indexOf(':');
    if (i < 1) continue;
    const key = f.slice(0, i), v = f.slice(i + 1);
    (state.picked.get(key) ?? state.picked.set(key, new Set()).get(key)!).add(v);
  }
  const under = p.get('under');
  if (under && t.nodes.get(under)?.concept) (state.picked.get('under') ?? state.picked.set('under', new Set()).get('under')!).add(topOf(t, under));
  state.start = 0;
  state.tray = false;
}

interface SearchOpts {
  scope: Scope;
  /** True when a source is connected, so the SPARQL scope can be offered. */
  source: boolean;
  setScope: (scope: Scope) => void;
}

function draw(el: HTMLElement, d: Dataset, q: string, opts: SearchOpts) {
  const t = d.tree;
  const node = (id: string) => t.nodes.get(id)!;
  const color = (id: string) => { const n = node(id); return n.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${n.branch % 8})`; };
  const facets = facetsFor(d);
  const mode: 'search' | 'filter' = q.trim() ? 'search' : 'filter';
  let hits: Map<string, Hit> | undefined;
  let base = conceptsOf(t);
  if (mode === 'search') {
    hits = new Map(searchOf(t).search(q, { definitions: true }).map(h => [h.id, h]));
    base = [...hits.keys()];
  }
  const sorts: Sort[] = mode === 'search' ? ['relevance', 'label', 'notation'] : ['label', 'notation', 'tree'];
  const sort = state.sort && sorts.includes(state.sort) ? state.sort : sorts[0];
  let results = base.filter(id => passes(facets, id));
  if (sort === 'label') results.sort((a, b) => collator.compare(node(a).label, node(b).label));
  if (sort === 'notation') results.sort((a, b) => collator.compare(node(a).concept?.notation ?? '￿', node(b).concept?.notation ?? '￿') || collator.compare(node(a).label, node(b).label));
  if (sort === 'tree') { const pos = new Map(t.order.map((id, i) => [id, i])); results.sort((a, b) => pos.get(a)! - pos.get(b)!); }
  // 'relevance' keeps the search's own order, by score.
  if (state.start >= results.length) state.start = 0;
  const page = results.slice(state.start, state.start + PAGE);
  const active = facets.flatMap(f => [...(state.picked.get(f.key) ?? [])].map(v => ({ f, v, label: f.values.find(x => x.value === v)?.label ?? v })));
  const sortLabel: Record<Sort, string> = { relevance: 'Relevance', label: 'Label', notation: 'Notation', tree: 'Hierarchy order' };
  const scheme = node(t.root).label;
  const count = `${results.length} ${mode === 'search' ? (results.length === 1 ? 'hit' : 'hits') : members(d.vocab, results.length)}`;
  writeUrl(q);
  el.classList.toggle('tray-open', state.tray);

  el.querySelector('.s-facets')!.innerHTML = String(html`
    <div class="s-tray-head"><span class="meta">${count}</span><button class="btn sm" type="button" data-tray="close">Close</button></div>
    <header class="ib-panel-head s-panel-head"><span class="ib-dot" aria-hidden="true"></span><h2>Filters</h2>${active.length > 0 && html`<span class="ib-key"><button class="link" type="button" data-clear>Clear</button></span>`}</header>
    ${facets.map(f => {
      const rows = f.values.map(v => ({ ...v, n: base.filter(id => passes(facets, id, f.key) && f.test(id, v.value)).length, on: !!state.picked.get(f.key)?.has(v.value) }));
      // A long facet shows its values with the most results first, then the rest on request.
      const open = state.opened.has(f.key) || rows.length <= FACET_ROWS;
      const shown = open ? rows : [...rows].sort((a, b) => Number(b.on) - Number(a.on) || b.n - a.n).slice(0, FACET_ROWS);
      const most = Math.max(1, ...rows.map(r => r.n));
      return html`<fieldset class="facet"><legend class="eyebrow">${f.title}</legend>
        ${shown.map(v => html`<label class="${v.n || v.on ? 'facet-row' : 'facet-row off'}"><input type="checkbox" data-facet="${f.key}" value="${v.value}"${v.on && html` checked`}><span class="facet-label">${f.key === 'under' && html`<span class="dot" style="${`--branch:${color(v.value)}`}"></span>`}${v.label}</span>${countBar(v.n, most)}<span class="facet-n">${v.n}</span></label>`)}
        ${!open && html`<button class="link" type="button" data-open="${f.key}">${`Show all ${rows.length}`}</button>`}
      </fieldset>`;
    })}`);

  el.querySelector('.s-bar')!.innerHTML = String(html`
    <span class="ib-dot" aria-hidden="true"></span><h2>Results</h2>
    <span class="meta" title="${`${SCOPE_NAMES[opts.scope]}: ${scheme}`}">${`${count} · ${scheme}`}</span>
    <button class="btn sm s-filters" type="button" data-tray="open" aria-expanded="${state.tray}" aria-controls="s-facets">Filters${active.length > 0 && html` <span class="pill accent">${active.length}</span>`}</button>
    <span class="spacer"></span>
    <select aria-label="Order" data-sort>${sorts.map(s => html`<option value="${s}"${s === sort && html` selected`}>${sortLabel[s]}</option>`)}</select>`);

  el.querySelector('.s-applied')!.innerHTML = String(html`${active.length > 0 && html`<div class="chips">
    ${active.map(a => html`<button class="chip removable" type="button" data-unpick="${a.f.key}" value="${a.v}" title="Remove" style="${a.f.key === 'under' ? `--branch:${color(a.v)}` : ''}"><span class="facet">${a.f.title}:</span> ${a.label} <span class="x" aria-hidden="true">×</span></button>`)}
    ${active.length > 1 && html`<button class="link" type="button" data-clear>Clear all</button>`}
  </div>`}`);

  const empty = () => {
    if (mode === 'filter') return html`<div class="empty">${`No ${members(d.vocab)} match these filters`}<div class="actions"><button class="btn" type="button" data-clear>Clear filters</button></div></div>`;
    const near = hits!.size === 0 ? nearestLabel(t, q) : undefined;
    return html`<div class="empty">${`No ${members(d.vocab)} found for ‘${q.trim()}’ in ${scheme}${active.length ? ' with these filters' : ''}`}
      <div class="actions">
        ${near && html`<button class="chip" type="button" data-q="${near}">Did you mean <b>${near}</b>?</button>`}
        ${active.length > 0 && html`<button class="btn" type="button" data-clear>Clear filters</button>`}
        <a class="btn" href="${browseHref()}" data-nav>${`Step through ${members(d.vocab)}`}</a>
        ${opts.source && html`<button class="btn" type="button" data-scope="sparql">Search the source</button>`}
      </div>
    </div>`;
  };

  el.querySelector('.s-results')!.innerHTML = String(html`
    ${page.length ? html`<ol class="hits" start="${state.start + 1}">${page.map(id => {
      const n = node(id), h = hits?.get(id);
      const terms = h ? Object.keys(h.match) : [];
      const defTerms = h ? Object.entries(h.match).filter(([, f]) => f.includes('definition')).map(([t]) => t) : [];
      const path = ancestorsOf(t, id).filter(p => p !== t.root).map(p => node(p).label);
      const def = n.concept?.definition;
      const also = h ? matchedAltLabels(h, n.concept?.altLabels ?? []) : [];
      const kids = narrowerOf(t, id).length;
      return html`<li class="hit" style="${`--branch:${color(id)}`}">
        <div class="hit-main">
          <div class="hit-head">
            <span class="dot"></span>
            <a class="${n.unlabelled ? 'hit-label iri' : 'hit-label'}" href="${resourceHref(id)}" data-nav data-open-hit>${h ? marked(n.label, h.labelTerms.length ? h.labelTerms : terms) : n.label}</a>
            ${n.sub && html`<span class="b-sub">${n.sub}</span>`}
            ${h && matchedFields(h).map(f => html`<span class="tag" title="${f === 'alt' ? 'Matched an alternative label' : 'Matched the definition'}">${f}</span>`)}
            ${kids > 0 && html`<span class="pill" title="${`${kids} narrower`}">${kids}</span>`}
          </div>
          ${also.length > 0 && html`<div class="meta serif also">${`also: ${also.join(', ')}`}</div>`}
          ${path.length > 0 && html`<div class="hit-path">${path.join(' › ')}</div>`}
          ${def && html`<p class="hit-def">${h && defTerms.length ? snippet(def, defTerms) : def.length > 200 ? `${def.slice(0, 200)}…` : def}</p>`}
        </div>
        <div class="hit-acts">
          <span class="row"><a class="btn sm ghost" href="${browseHref(id)}" data-nav>Stepped</a><a class="btn sm ghost" href="${`${canvasPath()}?at=${encodeURIComponent(id)}`}" data-nav>Canvas</a></span>
        </div>
      </li>`;
    })}</ol>` : empty()}
    ${results.length > PAGE && html`<nav class="pager" aria-label="Pages">
      <span class="range">${`${state.start + 1}–${Math.min(state.start + PAGE, results.length)} of ${results.length}`}</span>
      <button class="btn" type="button" data-page="-1"${state.start === 0 && html` disabled`}>Previous</button>
      <button class="btn" type="button" data-page="1"${state.start + PAGE >= results.length && html` disabled`}>Next</button>
    </nav>`}`);
}

export function showSearch(el: HTMLElement, d: Dataset | undefined, q: string, setQuery: (q: string) => void, opts: SearchOpts = { scope: 'browser', source: false, setScope: () => {} }) {
  if (!d) {
    el.innerHTML = String(html`<div class="doc"><p class="empty">Nothing loaded</p><a class="btn" href="/open" data-nav>Open data</a></div>`);
    return;
  }
  const t = d.tree;
  readUrl(t);
  el.innerHTML = String(html`
    <div class="doc wide search">
      <header class="doc-head ib-head"><h1>Search</h1></header>
      <div class="bigbox">
          <svg class="i sm" aria-hidden="true"><use href="#i-search"/></svg>
          <input class="s-input" type="search" placeholder="Search" aria-label="${`Search ${members(d.vocab)}`}" value="${q}" autocomplete="off" spellcheck="false"
            role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="s-suggest" aria-haspopup="listbox">
          <ul class="suggest" id="s-suggest" role="listbox" aria-label="Suggestions" hidden></ul>
      </div>
      <div class="s-body">
        <aside class="s-facets s-panel" id="s-facets" aria-label="Filters"></aside>
        <section class="s-panel s-main" aria-label="Results">
          <div class="s-bar"></div>
          <div class="s-applied"></div>
          <section class="s-results"></section>
        </section>
      </div>
    </div>`);
  const page = el.querySelector<HTMLElement>('.search')!;
  const input = el.querySelector<HTMLInputElement>('.s-input')!;
  const list = el.querySelector<HTMLUListElement>('.suggest')!;
  let query = q;
  let timer = 0;
  let activeRow = -1;
  let dim: HTMLElement | undefined;

  const redraw = () => { draw(page, d, query, opts); setQuery(query); };
  const setQueryText = (text: string) => { input.value = text; query = text; state.start = 0; redraw(); };

  const closeList = () => {
    list.hidden = true;
    list.innerHTML = '';
    activeRow = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    page.classList.remove('suggesting');
    dim?.remove();
    dim = undefined;
  };
  const openList = (rows: SafeHtml) => {
    list.innerHTML = String(rows);
    list.hidden = false;
    activeRow = -1;
    input.setAttribute('aria-expanded', 'true');
    input.removeAttribute('aria-activedescendant');
    page.classList.add('suggesting');
    if (!dim) { dim = document.createElement('div'); dim.className = 'suggest-dim'; page.append(dim); }
  };
  const rowsOf = () => [...list.querySelectorAll<HTMLElement>('[role="option"]')];
  const activate = (i: number) => {
    const rows = rowsOf();
    if (!rows.length) return;
    activeRow = ((i % rows.length) + rows.length) % rows.length;
    rows.forEach((r, k) => r.classList.toggle('active', k === activeRow));
    input.setAttribute('aria-activedescendant', rows[activeRow].id);
  };
  const suggest = () => {
    const text = input.value.trim();
    if (!text) {
      const recent = recentFor(t.root);
      if (!recent.length || document.activeElement !== input) { closeList(); return; }
      openList(html`<li class="eyebrow" role="presentation">Recent</li>${recent.map((r, i) => html`<li role="presentation"><button type="button" role="option" id="${`s-opt-${i}`}" data-q="${r}"><span class="dot" aria-hidden="true"></span><span class="lbl"><b>${r}</b></span></button></li>`)}`);
      return;
    }
    const found = searchOf(t).search(text, { definitions: true }).slice(0, SUGGESTIONS);
    if (!found.length) { closeList(); return; }
    openList(html`${found.map((h, i) => {
      const n = t.nodes.get(h.id)!;
      const terms = Object.keys(h.match);
      const also = h.labelTerms.length ? [] : matchedAltLabels(h, n.concept?.altLabels ?? []);
      const path = ancestorsOf(t, h.id).filter(p => p !== t.root).map(p => t.nodes.get(p)!.label);
      const color = n.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${n.branch % 8})`;
      return html`<li role="presentation"><a role="option" id="${`s-opt-${i}`}" href="${resourceHref(h.id)}" data-nav data-open-hit style="${`--branch:${color}`}">
        <span class="dot" aria-hidden="true"></span>
        <span class="${n.unlabelled ? 'lbl iri' : 'lbl'}">${completion(n.label, h.labelTerms.length ? h.labelTerms : terms)}</span>
        ${also.length > 0 && html`<span class="also">${`also: ${also[0]}`}</span>`}
        ${path.length > 0 && html`<span class="path">${path.join(' › ')}</span>`}
      </a></li>`;
    })}`);
  };

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => { query = input.value; state.start = 0; redraw(); suggest(); }, 120);
  });
  input.addEventListener('focus', () => { if (!input.value.trim()) suggest(); });
  input.addEventListener('blur', closeList);
  // Pressing a row must not blur the box before the click lands.
  list.addEventListener('mousedown', e => e.preventDefault());
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (list.hidden) { suggest(); if (list.hidden) return; }
      e.preventDefault();
      activate(e.key === 'ArrowDown' ? activeRow + 1 : activeRow - 1);
    } else if (e.key === 'Escape') {
      if (!list.hidden) { e.preventDefault(); closeList(); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = activeRow >= 0 ? rowsOf()[activeRow] : undefined;
      if (row) { row.click(); return; }
      clearTimeout(timer);
      query = input.value;
      remember(t.root, query);
      state.start = 0;
      closeList();
      redraw();
    }
  });

  el.onchange = e => {
    const target = e.target as HTMLElement;
    if (target instanceof HTMLInputElement && target.dataset.facet) {
      const set = state.picked.get(target.dataset.facet) ?? new Set();
      if (target.checked) set.add(target.value); else set.delete(target.value);
      state.picked.set(target.dataset.facet, set);
      state.start = 0;
    } else if (target instanceof HTMLSelectElement && 'sort' in target.dataset) {
      state.sort = target.value as Sort;
    } else return;
    redraw();
  };
  el.onclick = e => {
    const target = e.target as Element;
    if (target.closest('[data-open-hit]')) { remember(t.root, query); closeList(); return; }
    const b = target.closest<HTMLButtonElement>('[data-page], [data-clear], [data-open], [data-unpick], [data-q], [data-tray], [data-scope]');
    if (!b || b.disabled) return;
    if (b.dataset.q !== undefined) { closeList(); setQueryText(b.dataset.q); remember(t.root, b.dataset.q); return; }
    if (b.dataset.tray) { state.tray = b.dataset.tray === 'open'; page.classList.toggle('tray-open', state.tray); return; }
    if (b.dataset.scope) { opts.setScope(b.dataset.scope as Scope); return; }
    if (b.dataset.open) { state.opened.add(b.dataset.open); redraw(); return; }
    if (b.dataset.unpick) { state.picked.get(b.dataset.unpick)?.delete(b.value); state.start = 0; redraw(); return; }
    if ('clear' in b.dataset) { state.picked.clear(); state.start = 0; redraw(); return; }
    state.start = Math.max(0, state.start + Number(b.dataset.page) * PAGE);
    redraw();
    el.querySelector('.s-bar')?.scrollIntoView({ block: 'start' });
  };
  redraw();
  if (!q) input.focus();
}

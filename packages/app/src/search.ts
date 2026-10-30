import { ConceptSearch, highlightRanges, type Hit, type Tree } from '@wrybill/core';
import { html, resourceHref, type SafeHtml } from '@wrybill/render';
import { browseHref } from './browse.ts';
import type { Dataset } from './pages.ts';
import { SKOS, term } from './terms.ts';
import { showBackendSearch } from './backend-search.ts';
import type { SchemeSummary } from '@wrybill/core';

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
}

let lucene: Promise<typeof import('./lucene.ts')> | undefined;
/** The Lucene module, loaded on first use. */
export const loadLucene = () => (lucene ??= import('./lucene.ts'));

export function showSearchPage(el: HTMLElement, ctx: SearchPageContext, q: string, setQuery: (q: string) => void) {
  const src = !!ctx.source, ep = !!ctx.endpoint;
  const scopes: [Scope, string, string, boolean][] = [
    ['browser', 'Browser', 'The data loaded in this browser. Search, facets and filters run here.', true],
    ['sparql', 'SPARQL', src ? 'The source matches and ranks, over every concept it holds' : 'Needs a source', src],
    ['lucene', 'Jena-Lucene', ep ? 'Full text through jena-text indexes at the endpoint' : 'Needs a SPARQL endpoint with jena-text', ep],
  ];
  const ix = ctx.indexes;
  el.innerHTML = String(html`
    <div class="search-page">
      <div class="scope">
        <div class="seg" role="group" aria-label="Where to search">${scopes.map(([id, label, title, on]) => html`
          <button type="button" data-scope="${id}" aria-pressed="${id === ctx.scope}" title="${title}" ${!on && html`disabled`}>${label}</button>`)}
        </div>
        ${!ep && html`<span class="meta">Jena-Lucene needs an endpoint. <a href="/open" data-nav>Connect one</a></span>`}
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
  if (ctx.scope === 'sparql') showBackendSearch(body, { endpoint: ctx.source, sourceName: ctx.sourceName, lang: ctx.lang, schemeLabel: ctx.schemeLabel }, q, setQuery);
  else if (ctx.scope === 'lucene' && !ep) body.innerHTML = String(html`<div class="doc"><p class="empty">No SPARQL endpoint</p></div>`);
  else if (ctx.scope === 'lucene') {
    body.innerHTML = '<div class="doc"><p class="empty">Loading…</p></div>';
    void loadLucene().then(m => {
      if (!body.isConnected) return;
      m.showLucene(body, { endpoint: ctx.endpoint, lang: ctx.lang, schemes: ctx.schemes, chooseSource: ctx.chooseSource }, q, setQuery);
    });
  }
  else showSearch(body, ctx.dataset, q, setQuery);
}

/**
 * Search over the loaded scheme, in one of two modes:
 *
 * - Search, whenever there is query text: concepts that match are hits, scored by MiniSearch
 *   (labels weighted above altLabels, altLabels above definitions) and ordered by that score.
 *   Facets narrow the hits; they do not change the mode. Sorting by label or notation is allowed.
 * - Filter, when there are facets and no text: there is no score, so results are ordered by
 *   label, notation or hierarchy, never by relevance.
 */

const PAGE = 25;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const searches = new WeakMap<Tree, ConceptSearch>();

type Sort = 'relevance' | 'label' | 'notation' | 'tree';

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
};
const FACET_ROWS = 8;

function facetsFor(d: Dataset): Facet[] {
  const t = d.tree;
  const node = (id: string) => t.nodes.get(id)!;
  const topOf = (id: string) => { let n = node(id); while (n.parent && n.parent !== t.root) n = node(n.parent); return n.id; };
  const depths = [...new Set(t.order.filter(id => id !== t.root).map(id => node(id).depth))].sort((a, b) => a - b);
  const facets: Facet[] = [
    { key: 'under', title: 'Under', values: node(t.root).kids.map(k => ({ value: k, label: node(k).label })), test: (id, v) => topOf(id) === v },
    { key: 'level', title: 'Level', values: depths.map(n => ({ value: String(n), label: n === 1 ? 'Top concepts' : `Level ${n}` })), test: (id, v) => node(id).depth === Number(v) },
    { key: 'narrower', title: term(SKOS + 'narrower'), values: [{ value: 'yes', label: 'Has narrower' }, { value: 'no', label: 'None' }], test: (id, v) => (node(id).kids.length > 0) === (v === 'yes') },
  ];
  const missing = [...new Set(t.order.flatMap(id => node(id).missing ?? []))].sort();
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

function marked(text: string, terms: string[]): SafeHtml {
  const ranges = highlightRanges(text, terms);
  let at = 0;
  const parts: (SafeHtml | string)[] = [];
  for (const [a, b] of ranges) { parts.push(text.slice(at, a), html`<mark>${text.slice(a, b)}</mark>`); at = b; }
  parts.push(text.slice(at));
  return html`${parts}`;
}

/** Up to about 200 characters of a definition, around its first matched word. */
function snippet(text: string, terms: string[]): SafeHtml {
  const first = highlightRanges(text, terms)[0];
  const from = first && first[0] > 120 ? text.lastIndexOf(' ', first[0] - 60) + 1 : 0;
  const cut = text.slice(from, from + 200);
  return html`${from > 0 && '…'}${marked(cut, terms)}${from + 200 < text.length && '…'}`;
}

function draw(el: HTMLElement, d: Dataset, q: string) {
  const t = d.tree;
  const node = (id: string) => t.nodes.get(id)!;
  const facets = facetsFor(d);
  const mode: 'search' | 'filter' = q.trim() ? 'search' : 'filter';
  let hits: Map<string, Hit> | undefined;
  let base = t.order.filter(id => id !== t.root);
  if (mode === 'search') {
    let s = searches.get(t);
    if (!s) searches.set(t, (s = new ConceptSearch(t)));
    hits = new Map(s.search(q, { definitions: true }).map(h => [h.id, h]));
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
  const top = hits && results.length ? Math.max(...results.map(id => hits!.get(id)!.score)) : 1;
  const page = results.slice(state.start, state.start + PAGE);
  const filtering = [...state.picked.values()].some(s => s.size);
  const sortLabel: Record<Sort, string> = { relevance: 'Relevance', label: 'Label', notation: 'Notation', tree: 'Hierarchy order' };

  el.querySelector('.s-facets')!.innerHTML = String(html`${facets.map(f => {
    const rows = f.values.map(v => ({ ...v, n: base.filter(id => passes(facets, id, f.key) && f.test(id, v.value)).length, on: !!state.picked.get(f.key)?.has(v.value) }));
    // A long facet shows its values with the most results first, then the rest on request.
    const open = state.opened.has(f.key) || rows.length <= FACET_ROWS + 2;
    const shown = open ? rows : [...rows].sort((a, b) => Number(b.on) - Number(a.on) || b.n - a.n).slice(0, FACET_ROWS);
    return html`<fieldset class="facet"><legend class="eyebrow">${f.title}</legend>
      ${shown.map(v => html`<label class="${v.n || v.on ? 'facet-row' : 'facet-row off'}"><input type="checkbox" data-facet="${f.key}" value="${v.value}"${v.on && html` checked`}><span class="facet-label">${f.key === 'under' && html`<span class="dot" style="${`--branch:var(--wb-b${node(v.value).branch % 8})`}"></span>`}${v.label}</span><span class="facet-n">${v.n}</span></label>`)}
      ${!open && html`<button class="link" type="button" data-open="${f.key}">${`Show all ${rows.length}`}</button>`}
    </fieldset>`;
  })}
    ${filtering && html`<button class="link" type="button" data-clear>Clear filters</button>`}`);

  const active = facets.flatMap(f => [...(state.picked.get(f.key) ?? [])].map(v => ({ f, v, label: f.values.find(x => x.value === v)?.label ?? v })));
  el.querySelector('.s-bar')!.innerHTML = String(html`
    <span class="${mode === 'search' ? 'pill accent' : 'pill'}" title="${mode === 'search' ? 'Hits ranked by score' : 'Facets only, no ranking'}">${mode === 'search' ? 'Search' : 'Filter'}</span>
    <span class="meta">${results.length} ${mode === 'search' ? (results.length === 1 ? 'hit' : 'hits') : (results.length === 1 ? 'concept' : 'concepts')}${mode === 'search' && active.length > 0 && ` of ${base.length}`}</span>
    ${active.map(a => html`<button class="chip" type="button" data-unpick="${a.f.key}" value="${a.v}" title="Remove this filter">${a.f.title}: ${a.label} <svg class="i sm" aria-hidden="true"><use href="#i-x"/></svg></button>`)}
    <span class="spacer"></span>
    <select aria-label="Order" data-sort>${sorts.map(s => html`<option value="${s}"${s === sort && html` selected`}>${sortLabel[s]}</option>`)}</select>`);

  el.querySelector('.s-results')!.innerHTML = String(html`
    ${page.length ? html`<ol class="hits" start="${state.start + 1}">${page.map(id => {
      const n = node(id), h = hits?.get(id);
      const terms = h ? Object.keys(h.match) : [];
      const defTerms = h ? Object.entries(h.match).filter(([, f]) => f.includes('definition')).map(([t]) => t) : [];
      const path: string[] = [];
      for (let p = n.parent; p && p !== t.root; p = node(p).parent) path.unshift(node(p).label);
      const def = n.concept?.definition;
      const color = n.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${n.branch % 8})`;
      return html`<li class="hit" style="${`--branch:${color}`}">
        <div class="hit-main">
          <div class="hit-head">
            <span class="dot"></span>
            <a class="${n.unlabelled ? 'hit-label iri' : 'hit-label'}" href="${resourceHref(id)}" data-nav>${h ? marked(n.label, h.labelTerms.length ? h.labelTerms : terms) : n.label}</a>
            ${n.sub && html`<span class="b-sub">${n.sub}</span>`}
            ${n.kids.length > 0 && html`<span class="pill" title="${`${n.kids.length} narrower`}">${n.kids.length}</span>`}
          </div>
          ${path.length > 0 && html`<div class="hit-path">${path.join(' › ')}</div>`}
          ${def && html`<p class="hit-def">${h && defTerms.length ? snippet(def, defTerms) : def.length > 200 ? `${def.slice(0, 200)}…` : def}</p>`}
        </div>
        <div class="hit-acts">
          ${h && sort === 'relevance' && html`<span class="score" title="${`Score ${h.score.toFixed(2)}`}"><i style="${`width:${Math.round((h.score / top) * 100)}%`}"></i></span>`}
          <span class="row"><a class="btn sm ghost" href="${browseHref(id)}" data-nav>Browse</a><a class="btn sm ghost" href="${`/?at=${encodeURIComponent(id)}`}" data-nav>Canvas</a></span>
        </div>
      </li>`;
    })}</ol>` : html`<p class="empty">${mode === 'search' ? 'No hits' : 'No concepts'}</p>`}
    ${results.length > PAGE && html`<nav class="pager" aria-label="Pages">
      <span class="range">${`${state.start + 1}–${Math.min(state.start + PAGE, results.length)} of ${results.length}`}</span>
      <button class="btn" type="button" data-page="-1"${state.start === 0 && html` disabled`}>Previous</button>
      <button class="btn" type="button" data-page="1"${state.start + PAGE >= results.length && html` disabled`}>Next</button>
    </nav>`}`);
}

export function showSearch(el: HTMLElement, d: Dataset | undefined, q: string, setQuery: (q: string) => void) {
  if (!d) {
    el.innerHTML = String(html`<div class="doc"><p class="empty">Nothing loaded</p><a class="btn" href="/open" data-nav>Open data</a></div>`);
    return;
  }
  const root = d.tree.nodes.get(d.tree.root)!;
  el.innerHTML = String(html`
    <div class="doc wide search">
      <header class="doc-head">
        <div class="bigbox">
          <svg class="i" aria-hidden="true"><use href="#i-search"/></svg>
          <input class="s-input" type="search" placeholder="Search" aria-label="Search concepts" value="${q}" autocomplete="off" spellcheck="false">
          <span class="in"><span class="dot"></span>${root.label}</span>
        </div>
      </header>
      <div class="s-bar"></div>
      <div class="s-body">
        <aside class="s-facets" aria-label="Filters"></aside>
        <section class="s-results"></section>
      </div>
    </div>`);
  const input = el.querySelector<HTMLInputElement>('.s-input')!;
  let query = q;
  let timer = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => { query = input.value; state.start = 0; setQuery(query); draw(el, d, query); }, 120);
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
    draw(el, d, query);
  };
  el.onclick = e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-page], [data-clear], [data-open], [data-unpick]');
    if (!b || b.disabled) return;
    if (b.dataset.open) { state.opened.add(b.dataset.open); draw(el, d, query); return; }
    if (b.dataset.unpick) { state.picked.get(b.dataset.unpick)?.delete(b.value); state.start = 0; draw(el, d, query); return; }
    if ('clear' in b.dataset) state.picked.clear();
    else state.start = Math.max(0, state.start + Number(b.dataset.page) * PAGE);
    draw(el, d, query);
    if (!('clear' in b.dataset)) el.querySelector('.s-bar')?.scrollIntoView({ block: 'start' });
  };
  draw(el, d, query);
  if (!q) input.focus();
}

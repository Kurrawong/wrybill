import { SparqlError, table, type Binding, type Row } from '@wrybill/core';
import { runnerFor, sourceInfo } from './runner.ts';
import { html, resourceHref, type SafeHtml } from '@wrybill/render';

/**
 * Backend search: the source does the matching, over every skos:Concept it holds, with the
 * parameterised queries 'wrybill-search', 'wrybill-search-count' and 'wrybill-search-schemes'.
 * Matching is a case-insensitive substring of a prefLabel, altLabel, notation or rdfs:label;
 * the source ranks hits. The only facet is the scheme. The source is any of the app's: an
 * endpoint, a sqlib server, or Turtle in a store in the page (see runner.ts).
 */

const PAGE = 25;

export interface BackendSearchContext {
  /** The key of the source to search (see runner.ts). */
  endpoint?: string;
  /** The source's name, when it is Turtle in the page. */
  sourceName?: string;
  lang: string;
  schemeLabel: (iri: string) => string | undefined;
}

const state = { scheme: undefined as string | undefined, start: 0 };
let inflight: AbortController | undefined;

const lit = (value: string) => ({ type: 'literal' as const, value });

function pick(labels: Binding[], lang: string): string | undefined {
  const tag = (l: Binding) => l['xml:lang'] ?? '';
  return (labels.find(l => tag(l) === lang) ?? labels.find(l => tag(l).split('-')[0] === lang) ?? labels.find(l => !tag(l)) ?? labels[0])?.value;
}

function marked(text: string, q: string): SafeHtml {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0 || !q) return html`${text}`;
  return html`${text.slice(0, i)}<mark>${text.slice(i, i + q.length)}</mark>${text.slice(i + q.length)}`;
}

interface Hit { id: string; label?: string; matched?: string; schemes: string[] }

/** Rows from 'wrybill-search' grouped into hits, in rank order. */
function hitsFrom(rows: Row[], lang: string): Hit[] {
  const by = new Map<string, { labels: Binding[]; matched?: string; schemes: Set<string> }>();
  for (const r of rows) {
    if (r.c?.type !== 'uri') continue;
    let h = by.get(r.c.value);
    if (!h) by.set(r.c.value, (h = { labels: [], matched: r.matched?.value, schemes: new Set() }));
    if (r.label && !h.labels.some(l => l.value === r.label!.value && l['xml:lang'] === r.label!['xml:lang'])) h.labels.push(r.label);
    if (r.scheme?.type === 'uri') h.schemes.add(r.scheme.value);
  }
  return [...by].map(([id, h]) => ({ id, label: pick(h.labels, lang), matched: h.matched, schemes: [...h.schemes] }));
}

async function draw(el: HTMLElement, ctx: BackendSearchContext, q: string) {
  const bar = el.querySelector<HTMLElement>('.s-bar')!, facets = el.querySelector<HTMLElement>('.s-facets')!, results = el.querySelector<HTMLElement>('.s-results')!;
  inflight?.abort();
  if (!q.trim()) { bar.innerHTML = facets.innerHTML = results.innerHTML = ''; return; }
  const ctl = inflight = new AbortController();
  const runner = runnerFor(ctx.endpoint!);
  const qArg = { vars: ['q'], rows: [{ q: lit(q.trim()) }] };
  const inArg = table('in', state.scheme ? [state.scheme] : []);
  // No selected scheme leaves ?in as UNDEF, which matches every scheme.
  const tables = state.scheme ? [qArg, inArg] : [qArg];
  bar.innerHTML = String(html`<span class="meta">Searching…</span>`);
  const t0 = performance.now();
  let rows: Row[], count: Row[], schemes: Row[];
  try {
    [rows, count, schemes] = await Promise.all([
      runner.select('wrybill-search', { tables, limits: { 1: PAGE }, offsets: { 2: state.start } }, ctl.signal),
      runner.select('wrybill-search-count', { tables }, ctl.signal),
      runner.select('wrybill-search-schemes', { tables: [qArg] }, ctl.signal),
    ]);
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    bar.innerHTML = '';
    results.innerHTML = String(html`<p class="empty error">${e instanceof SparqlError ? e.message : String(e)}</p>`);
    return;
  }
  // The page may have changed while the queries ran.
  if (!el.querySelector('.backend')) return;
  const ms = performance.now() - t0;
  const total = Number(count[0]?.n?.value ?? 0);
  const hits = hitsFrom(rows, ctx.lang);
  const schemeRows = schemes.filter(r => r.scheme?.type === 'uri')
    .map(r => ({ iri: r.scheme!.value, n: Number(r.n?.value ?? 0), label: ctx.schemeLabel(r.scheme!.value) ?? r.scheme!.value }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  if (state.scheme && !schemeRows.some(s => s.iri === state.scheme)) schemeRows.unshift({ iri: state.scheme, n: 0, label: ctx.schemeLabel(state.scheme) ?? state.scheme });

  facets.innerHTML = String(html`<fieldset class="facet"><legend class="eyebrow">Scheme</legend>
    ${schemeRows.map(s => html`<label class="facet-row"><input type="radio" name="be-scheme" value="${s.iri}"${s.iri === state.scheme && html` checked`}><span class="facet-label" title="${s.iri}">${s.label}</span><span class="facet-n">${s.n}</span></label>`)}
  </fieldset>
  ${state.scheme && html`<button class="link" type="button" data-clear>Clear filters</button>`}`);

  bar.innerHTML = String(html`
    <span class="pill accent" title="Matched and ranked by the source's SPARQL queries">SPARQL</span>
    <span class="meta">${total} ${total === 1 ? 'hit' : 'hits'}</span>
    <span class="spacer"></span>
    <span class="meta">${`${(ms / 1000).toFixed(2)} s`}</span>`);

  results.innerHTML = String(html`
    ${hits.length ? html`<ol class="hits" start="${state.start + 1}">${hits.map(h => {
      const shown = h.label ?? h.id;
      return html`<li class="hit">
        <div class="hit-head">
          <a class="${h.label ? 'hit-label' : 'hit-label iri'}" href="${resourceHref(h.id)}" data-nav>${marked(shown, q.trim())}</a>
        </div>
        ${h.matched && h.matched !== h.label && html`<div class="hit-path">${marked(h.matched, q.trim())}</div>`}
        ${h.schemes.length > 0 && html`<div class="hit-path">${h.schemes.map(s => ctx.schemeLabel(s) ?? s).join(' · ')}</div>`}
      </li>`;
    })}</ol>` : html`<p class="empty">No hits</p>`}
    ${total > PAGE && html`<nav class="pager" aria-label="Pages">
      <span class="range">${`${state.start + 1}–${Math.min(state.start + PAGE, total)} of ${total}`}</span>
      <button class="btn" type="button" data-page="-1"${state.start === 0 && html` disabled`}>Previous</button>
      <button class="btn" type="button" data-page="1"${state.start + PAGE >= total && html` disabled`}>Next</button>
    </nav>`}`);
}

export function showBackendSearch(el: HTMLElement, ctx: BackendSearchContext, q: string, setQuery: (q: string) => void) {
  if (!ctx.endpoint) {
    el.innerHTML = String(html`<div class="doc"><p class="empty">No source</p><a class="btn" href="/open" data-nav>Open data</a></div>`);
    return;
  }
  el.innerHTML = String(html`
    <div class="doc wide search backend">
      <header class="doc-head">
        <div class="bigbox">
          <svg class="i" aria-hidden="true"><use href="#i-search"/></svg>
          <input class="s-input" type="search" placeholder="Search" aria-label="Search concepts in the source" value="${q}" autocomplete="off" spellcheck="false">
          ${(() => { const info = sourceInfo(ctx.endpoint, ctx.sourceName); return html`<span class="in" title="${info.detail}">${info.via} · ${info.name}</span>`; })()}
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
  // Each keystroke would be three queries against the endpoint, so wait longer than client search.
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => { query = input.value; state.start = 0; setQuery(query); void draw(el, ctx, query); }, 400);
  });
  el.onchange = e => {
    const target = e.target as HTMLInputElement;
    if (target.name !== 'be-scheme') return;
    state.scheme = target.value;
    state.start = 0;
    void draw(el, ctx, query);
  };
  el.onclick = e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-page], [data-clear]');
    if (!b || b.disabled) return;
    if ('clear' in b.dataset) { state.scheme = undefined; state.start = 0; }
    else state.start = Math.max(0, state.start + Number(b.dataset.page) * PAGE);
    void draw(el, ctx, query);
  };
  void draw(el, ctx, query);
  if (!q) input.focus();
}

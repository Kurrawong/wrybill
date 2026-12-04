import { html } from '@wrybill/render';
import { argsFromSearch, missingArgs, writeArgs, type Args, type SqlibApi } from './sqlib-api.ts';
import { paramFields, readParams, resultView } from './tool-ui.ts';
import { highlightQuery } from './sparql-view.ts';

/**
 * The query pages of a site: `/queries` lists the queries of the deployment's sqlib libraries,
 * and `/queries/<slug>/<name>` shows one query with its SPARQL, a form for its parameters
 * prefilled with its example arguments, and Run, which runs it by name through sqlib and shows
 * the rows as a table. The arguments and whether it ran are in the address, so back, reload and
 * a copied link show the same run.
 */

export const QUERIES_PATH = '/queries';

/** The library slug and query name in a query page's path, or undefined for another path. */
export function queryPath(path: string): { slug: string; name: string } | undefined {
  const m = /^\/queries\/([^/]+)\/([^/]+)$/.exec(path);
  return m ? { slug: decodeURIComponent(m[1]), name: decodeURIComponent(m[2]) } : undefined;
}

export const queryHref = (slug: string, name: string) => `${QUERIES_PATH}/${encodeURIComponent(slug)}/${encodeURIComponent(name)}`;

/** A short title from a query's name: `26-facet-flat` reads "Facet flat", `search-with-filter` "Search with filter". */
export function queryTitle(name: string): string {
  const words = name.replace(/^\d+[-_]/, '').replace(/[-_]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

/** The first sentence of a description, for a list. */
export const firstSentence = (s: string | undefined) => (s ?? '').split(/(?<=\.)\s/)[0];

const loading = html`<p class="empty">Loading…</p>`;

/** sqlib's source and documentation. */
export const SQLIB_REPO = 'https://github.com/recalcitrantsupplant/sqlib';

export async function showQueryList(el: HTMLElement, api: SqlibApi, libraries: { slug: string; label?: string }[], alive: () => boolean, sqlibUi?: string) {
  el.innerHTML = String(html`<div class="doc site-doc" data-part="query-list">
    <header class="doc-head"><h1>Example queries</h1></header>
    <ul class="ib-intro">
      <li>Each query is kept in <a href="${SQLIB_REPO}" target="_blank" rel="noopener">sqlib</a>, a library of parameterised SPARQL queries: its text, a description and example arguments.</li>
      <li>A query's page shows its SPARQL and runs it here with those arguments.</li>
      ${sqlibUi && html`<li>The sqlib column opens the query in sqlib's own UI, read-only.</li>`}
    </ul>
    <div id="ql-body">${loading}</div>
  </div>`);
  const body = el.querySelector<HTMLElement>('#ql-body')!;
  try {
    const libs = await Promise.all(libraries.map(async ({ slug, label }) => ({ slug, label, lib: await api.library(slug), queries: await api.queries(slug) })));
    if (!alive()) return;
    const shown = libs.filter(l => l.lib);
    body.innerHTML = String(shown.length ? html`${shown.map(({ slug, label, lib, queries }) => html`
      <section class="ql-lib" id="${slug}" aria-labelledby="${slug}-h">
        <h2 id="${slug}-h" title="${lib!.name}">${label ?? lib!.name}</h2>
        ${lib!.description && html`<p class="meta">${lib!.description}</p>`}
        <table class="table ql-table">
          <tbody>${queries.map(q => html`<tr><th scope="row"><a href="${queryHref(slug, q.name)}" data-nav>${queryTitle(q.name)}</a><span class="mono muted ql-slug">${q.name}</span></th><td>${firstSentence(q.description)}</td>${sqlibUi && html`<td class="ql-ext"><a href="${sqlibQueryHref(sqlibUi, q.id)}" target="_blank" rel="noopener" title="${`Open ${q.name} in sqlib`}">sqlib <svg class="i sm" aria-hidden="true"><use href="#i-open"/></svg></a></td>`}</tr>`)}</tbody>
        </table>
      </section>`)}` : html`<p class="empty">No query libraries</p>`);
  } catch (e) {
    if (alive()) body.innerHTML = String(html`<p class="error" role="alert">sqlib: ${(e as Error).message}</p>`);
  }
}

/** A query's page in sqlib's web UI, which takes the query's IRI as the last path segment. */
export const sqlibQueryHref = (ui: string, id: string) => `${ui.replace(/\/+$/, '')}/queries/${encodeURIComponent(id)}`;

/** A description as paragraphs, split at blank lines. */
export const paragraphs = (s: string | undefined) => (s ?? '').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);

export async function showQueryPage(el: HTMLElement, api: SqlibApi, slug: string, name: string, alive: () => boolean, onName?: (name: string) => void, label?: string, sqlibUi?: string) {
  el.innerHTML = String(html`<div class="doc site-doc">${loading}</div>`);
  const [lib, q] = await Promise.all([api.library(slug).catch(() => undefined), api.query(slug, name)]);
  if (!alive()) return;
  if (!lib || !q) { showNotFound(el); return; }
  onName?.(queryTitle(q.name));
  const params = q.tool?.params ?? {};
  const search = new URLSearchParams(location.search);
  const fromUrl = argsFromSearch(params, search);
  const args: Args = fromUrl ?? await api.exampleArgs(q);
  if (!alive()) return;
  const hasParams = Object.keys(params).length > 0;
  el.innerHTML = String(html`<div class="doc site-doc wide qp" data-part="query-page">
    <header class="doc-head">
      <a class="eyebrow" href="${`${QUERIES_PATH}#${slug}`}" data-nav title="${lib.name}">${label ?? lib.name}</a>
      <h1>${queryTitle(q.name)}</h1>
      <div class="meta">${`${slug} / ${q.name}`}${sqlibUi && html` · <a href="${sqlibQueryHref(sqlibUi, q.id)}" title="${q.id}">View / run in sqlib</a>`}</div>
    </header>
    ${q.description && html`<div class="prose qp-desc">${paragraphs(q.description).map(p => html`<p>${p}</p>`)}</div>`}
    <div class="qp-grid">
      <section class="qp-sparql" aria-labelledby="qp-sparql-h">
        <h2 id="qp-sparql-h" class="section-h">SPARQL</h2>
        <pre class="sq tf-code">${highlightQuery(q.text, {}, { layout: 'strings' })}</pre>
      </section>
      <section class="qp-params" aria-labelledby="qp-params-h">
        <h2 id="qp-params-h" class="section-h">Parameters</h2>
        <form class="tf-form" id="qp-form" novalidate>
          ${hasParams ? paramFields(params, args, { idPrefix: 'qp' }) : html`<p class="muted">None</p>`}
          <div class="tf-actions"><button class="btn primary" type="submit">Run</button><span class="tf-missing" role="status"></span></div>
        </form>
      </section>
    </div>
    <section class="qp-results" aria-labelledby="qp-results-h" aria-live="polite" hidden>
      <h2 id="qp-results-h" class="section-h">Results</h2>
      <div id="qp-out"></div>
    </section>
  </div>`);
  const form = el.querySelector<HTMLFormElement>('#qp-form')!;
  const results = el.querySelector<HTMLElement>('.qp-results')!;
  const out = el.querySelector<HTMLElement>('#qp-out')!;
  const missing = el.querySelector<HTMLElement>('.tf-missing')!;
  let runs = 0;
  const run = async (a: Args) => {
    const gaps = missingArgs(params, a);
    missing.textContent = gaps.length ? `Needs ${gaps.join(', ')}` : '';
    if (gaps.length) return;
    const n = ++runs;
    results.hidden = false;
    out.innerHTML = String(loading);
    const view = await resultView(await api.run(slug, q, a));
    if (alive() && n === runs) out.innerHTML = String(view);
  };
  form.addEventListener('submit', e => {
    e.preventDefault();
    const a = readParams(form, params);
    const u = new URL(location.href);
    writeArgs(params, a, u.searchParams);
    u.searchParams.set('run', '1');
    // A new run is a new entry, so back returns to the arguments before it.
    if (u.href !== location.href) history.pushState(null, '', u);
    void run(a);
  });
  if (search.get('run') === '1') void run(args);
}

export function showNotFound(el: HTMLElement) {
  el.innerHTML = String(html`<div class="doc site-doc" data-part="not-found"><header class="doc-head"><h1>Not found</h1></header><p><a href="/" data-nav>Home</a></p></div>`);
}

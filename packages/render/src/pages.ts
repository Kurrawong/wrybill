import type { ShownValue } from '@wrybill/core';
import { html, url, type SafeHtml } from './html.ts';

/**
 * List and resource pages, as HTML strings built from plain data. They need no DOM, so the same
 * functions render a page in the browser and, later, in Node. Links between pages carry
 * `data-nav` so a single-page app can handle them without a reload; without one they are
 * ordinary links. Every attribute value is quoted: escaping alone does not stop an unquoted
 * value containing a space from becoming a second attribute.
 */

export const resourceHref = (iri: string) => `/resource?iri=${encodeURIComponent(iri)}`;

export function renderValue(v: ShownValue): SafeHtml {
  switch (v.kind) {
    case 'concept':
      return html`<a class="${v.unlabelled ? 'chip iri' : 'chip'}" href="${resourceHref(v.id)}" data-nav>${v.text}</a>`;
    case 'iri':
      // Another resource: its own page here, which describes it from the endpoint.
      return html`<a class="${v.labelled ? 'res' : 'res iri'}" href="${resourceHref(v.iri)}" data-nav title="${v.iri}">${v.text}</a>`;
    case 'literal':
      return html`<span class="lit">${v.text}</span>${v.lang && html`<span class="tag">@${v.lang}</span>`}${v.datatype && html`<span class="tag">${v.datatype}</span>`}`;
    default:
      return html`<span class="lit muted">${v.text}</span>`;
  }
}

const values = (vs: ShownValue[]) => (vs.length ? html`<div class="vals">${vs.map(renderValue)}</div>` : html`<span class="muted">—</span>`);

export interface ListColumn { key: string; label: string; title?: string }

export interface ListRow {
  id: string;
  label: string;
  unlabelled: boolean;
  sub: string;
  /** One list of values per column after the first. */
  cells: ShownValue[][];
  missing: string[];
}

export interface ListModel {
  columns: ListColumn[];
  rows: ListRow[];
  /** Rows matching the search, before paging. */
  total: number;
  start: number;
  showMissing: boolean;
}

/** The table and pager of a list page. The search box and sort control sit outside it. */
export function renderListResults(m: ListModel): SafeHtml {
  const end = Math.min(m.start + m.rows.length, m.total);
  const span = m.columns.length + 1 + (m.showMissing ? 1 : 0);
  return html`
    <table class="table list">
      <thead><tr>
        <th>Concept</th>
        ${m.columns.map(c => html`<th title="${c.title ?? ''}">${c.label}</th>`)}
        ${m.showMissing && html`<th>Missing</th>`}
      </tr></thead>
      <tbody>${m.rows.length ? m.rows.map(r => html`<tr>
        <td class="name">
          <a class="${r.unlabelled ? 'iri' : ''}" href="${resourceHref(r.id)}" data-nav>${r.label}</a>
          ${r.sub && html`<div class="sub">${r.sub}</div>`}
        </td>
        ${r.cells.map(c => html`<td>${values(c)}</td>`)}
        ${m.showMissing && html`<td>${r.missing.length > 0 && html`<span class="pill warn">${r.missing.join(', ')}</span>`}</td>`}
      </tr>`) : html`<tr><td class="muted" colspan="${span}">No concepts</td></tr>`}</tbody>
    </table>
    <nav class="pager" aria-label="Pages">
      <span class="range">${m.total ? `${m.start + 1}–${end} of ${m.total}` : '0 concepts'}</span>
      <button class="btn" type="button" data-page="-1"${m.start === 0 && html` disabled`}>Previous</button>
      <button class="btn" type="button" data-page="1"${end >= m.total && html` disabled`}>Next</button>
    </nav>`;
}

export interface ResourceSection {
  title: string;
  rows: { key: string; title?: string; values: ShownValue[] }[];
}

export interface ResourceModel {
  id: string;
  label: string;
  unlabelled: boolean;
  /** Types shown above the title, such as "skos:Concept". */
  eyebrow: string;
  /** For a concept in the loaded scheme: from the scheme down to its broader concept. */
  path: ShownValue[];
  definition?: string;
  missing: string[];
  /** Whether to leave a slot for a canvas showing where the resource sits. */
  context: boolean;
  /** Links shown under the title, such as the scheme's list of concepts. */
  actions: { href: string; label: string }[];
  sections: ResourceSection[];
  turtle: string;
  /** Where the triples came from, such as "DESCRIBE at https://…". */
  source: string;
}

export function renderResourcePage(m: ResourceModel): SafeHtml {
  return html`
    <article class="doc concept">
      ${m.path.length > 0 && html`<nav class="crumbs" aria-label="Broader concepts">${m.path.map((v, i) => html`${i > 0 && html`<span class="sep">›</span>`}${renderValue(v)}`)}</nav>`}
      <header class="doc-head">
        <div class="eyebrow">${m.eyebrow}</div>
        <h1 class="${m.unlabelled ? 'iri' : ''}">${m.label}</h1>
        <div class="iri-line"><a href="${url(m.id)}" target="_blank" rel="noopener">${m.id}</a></div>
        ${m.actions.length > 0 && html`<div class="demo">${m.actions.map(a => html`<a class="btn" href="${a.href}" data-nav>${a.label}</a>`)}</div>`}
      </header>
      ${m.definition && html`<p class="def">${m.definition}</p>`}
      ${m.missing.length > 0 && html`<p class="missing-line"><span class="pill warn">Missing: ${m.missing.join(', ')}</span></p>`}
      ${m.context && html`<section class="ctx"><h2>Where it sits</h2><div class="ctx-canvas" data-context-canvas></div></section>`}
      ${m.sections.filter(s => s.rows.length).map(s => html`
        <section><h2>${s.title}</h2>
          <dl class="props">${s.rows.map(r => html`<dt title="${r.title ?? ''}">${r.key}</dt><dd>${values(r.values)}</dd>`)}</dl>
        </section>`)}
      ${m.turtle && html`<section><details><summary>Turtle</summary><pre>${m.turtle}</pre></details></section>`}
      <p class="meta">${m.source}</p>
    </article>`;
}

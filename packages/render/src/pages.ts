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
      return html`<span class="lv">${v.text}</span>${v.lang && html`<span class="tag">@${v.lang}</span>`}${v.datatype && html`<span class="tag">${v.datatype}</span>`}`;
    default:
      // A blank node shows its own properties in place, when the page has them.
      return v.rows?.length
        ? html`<dl class="nested">${v.rows.map(r => html`<dt title="${r.title ?? ''}">${r.key}</dt><dd>${values(r.values)}</dd>`)}</dl>`
        : html`<span class="lv muted">${v.text}</span>`;
  }
}

const values = (vs: ShownValue[]) => (vs.length ? html`<div class="vals">${vs.map(renderValue)}</div>` : html`<span class="muted">—</span>`);

/** A value as a chip, with an optional tag inside it, such as a mapping target with its scheme's prefix. */
function renderChip(v: ShownValue, tag?: string): SafeHtml {
  const t = tag && html`<span class="tag">${tag}</span>`;
  switch (v.kind) {
    case 'concept': return html`<a class="${v.unlabelled ? 'chip iri' : 'chip'}" href="${resourceHref(v.id)}" data-nav>${v.text}${t}</a>`;
    case 'iri': return html`<a class="${v.labelled ? 'chip' : 'chip iri'}" href="${resourceHref(v.iri)}" data-nav title="${v.iri}">${v.text}${t}</a>`;
    default: return html`<span class="chip">${v.text}${t}</span>`;
  }
}

const chips = (vs: ShownValue[], tags?: (string | undefined)[]) =>
  (vs.length ? html`<div class="chips">${vs.map((v, i) => renderChip(v, tags?.[i]))}</div>` : html`<span class="muted">—</span>`);

/** A column after the label. `sort` makes its header a sort button; `mono` sets its values in the monospace style, as for a notation. */
export interface ListColumn { key: string; label: string; title?: string; sort?: ListSort; mono?: boolean }

export interface ListRow {
  id: string;
  label: string;
  unlabelled: boolean;
  sub: string;
  /** One list of values per column. */
  cells: ShownValue[][];
  missing: string[];
}

/** How the rows are ordered: the hierarchy, or one column ascending. */
export type ListSort = 'tree' | 'label' | 'notation';

export interface ListModel {
  columns: ListColumn[];
  rows: ListRow[];
  /** Rows matching the search, before paging. */
  total: number;
  start: number;
  showMissing: boolean;
  /** The order the rows are in; the hierarchy when absent. */
  sort?: ListSort;
  /** What a row is, for the first header and the empty table: "concept" and "concepts" when absent. */
  noun?: { one: string; many: string };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The table and pager of a list page. The search box sits outside it; the first header and any
 * column with `sort` are buttons that sort, and the active one, pressed again, returns to
 * hierarchy order.
 */
export function renderListResults(m: ListModel): SafeHtml {
  const end = Math.min(m.start + m.rows.length, m.total);
  const span = m.columns.length + 1 + (m.showMissing ? 1 : 0);
  const sort = m.sort ?? 'tree';
  const noun = m.noun ?? { one: 'concept', many: 'concepts' };
  const sortable = (key: ListSort, label: string, title = '') => html`<th aria-sort="${sort === key ? 'ascending' : 'none'}"><button type="button" data-sort="${key}" title="${sort === key ? 'Hierarchy order' : `Sort by ${title || label}`}">${label}</button></th>`;
  return html`
    <table class="table list">
      <thead><tr>
        ${sortable('label', capital(noun.one), 'label')}
        ${m.columns.map(c => c.sort ? sortable(c.sort, c.label, c.label) : html`<th title="${c.title ?? ''}">${c.label}</th>`)}
        ${m.showMissing && html`<th>Missing</th>`}
      </tr></thead>
      <tbody>${m.rows.length ? m.rows.map(r => html`<tr>
        <td class="name">
          <a class="${r.unlabelled ? 'iri' : ''}" href="${resourceHref(r.id)}" data-nav>${r.label}</a>
          ${r.sub && html`<div class="sub">${r.sub}</div>`}
        </td>
        ${r.cells.map((c, i) => html`<td${m.columns[i]?.mono && html` class="mono"`}>${values(c)}</td>`)}
        ${m.showMissing && html`<td>${r.missing.length > 0 && html`<span class="pill warn">${r.missing.join(', ')}</span>`}</td>`}
      </tr>`) : html`<tr><td class="muted" colspan="${span}">${`No ${noun.many}`}</td></tr>`}</tbody>
    </table>
    <nav class="pager" aria-label="Pages">
      <span class="range">${m.total ? `${m.start + 1}–${end} of ${m.total}` : `0 ${noun.many}`}</span>
      <button class="btn" type="button" data-page="-1"${m.start === 0 && html` disabled`}>Previous</button>
      <button class="btn" type="button" data-page="1"${end >= m.total && html` disabled`}>Next</button>
    </nav>`;
}

export interface ResourceRow {
  key: string;
  title?: string;
  values: ShownValue[];
  /** Draw the values as chips rather than as text and links. */
  chips?: boolean;
  /** A tag inside each chip, by value index, such as a mapping target's scheme prefix. */
  tags?: (string | undefined)[];
}

export interface ResourceSection {
  title: string;
  rows: ResourceRow[];
}

export interface ResourceModel {
  id: string;
  label: string;
  unlabelled: boolean;
  /** Types shown above the title, such as "skos:Concept". */
  eyebrow: string;
  /** For a concept in the loaded scheme: from the scheme down to its broader concept. */
  path: ShownValue[];
  /** The other broader paths of a concept with more than one broader concept, each from the scheme down. */
  alsoPaths?: ShownValue[][];
  definition?: string;
  missing: string[];
  /** Whether to leave a slot for a canvas showing where the resource sits. */
  context: boolean;
  /** Links shown under the title, such as the scheme's list of concepts. */
  actions: { href: string; label: string }[];
  sections: ResourceSection[];
  turtle: string;
  /** Where the triples came from, such as the source's name. */
  source: string;
  /** The page the resource was opened from, linked above the title. */
  back?: { href: string; label: string };
  /** The triples whose object is this resource, as subject and property, in the order to show them. Each is drawn with the resource's label as its third column. */
  inbound?: InboundRow[];
  /** Whether the source has more inbound references than `inbound` holds. */
  inboundMore?: boolean;
  /** Draw the Design button; `open` while the designer is open. */
  design?: { open: boolean };
  /** The part name of the page's SPARQL button (app sparql-chip.ts), or no button. */
  sparql?: string;
}

export interface InboundRow { subject: ShownValue; key: string; title?: string }

/** The inbound references section, with a button to load more when there are more. */
export function renderInbound(rows: InboundRow[], label: string, more: boolean): SafeHtml {
  return html`<section data-inbound><h2 title="${`Each triple whose object is ${label}`}">Inbound references</h2>
    <div class="inbound-card">
      <dl class="props inbound">${rows.map(r => html`<dt>${renderValue(r.subject)}</dt><dd title="${r.title ?? ''}">${r.key}</dd><dd class="self">${label}</dd>`)}</dl>
      ${more && html`<div class="more-row"><button class="btn ghost sm" type="button" data-more-inbound>Show more <span aria-hidden="true">▾</span></button></div>`}
    </div>
  </section>`;
}

/**
 * The row above a resource page: a link back to where it was opened from, a field to open another
 * IRI and, when `design` is given, the button that opens the designer for the page's query.
 */
export function resourceTop(back: ResourceModel['back'], iri = '', design?: ResourceModel['design'], sparql?: string): SafeHtml {
  return html`<div class="res-top">
    ${back ? html`<a class="link back" href="${back.href}" data-nav>Back to ${back.label}</a>` : html`<span></span>`}
    <div class="res-tools">
      <form class="res-go" data-goto><input type="url" name="iri" value="${iri}" placeholder="IRI" aria-label="IRI" autocomplete="off" spellcheck="false" required></form>
      ${sparql && html`<button class="sparql-btn" type="button" data-sparql="${sparql}" title="The SPARQL that drew this">SPARQL</button>`}
      ${design && html`<button class="btn design-btn" type="button" data-design aria-pressed="${String(design.open)}" title="Design what this page reads"><svg class="i sm" aria-hidden="true"><use href="#i-design"/></svg>Design</button>`}
    </div>
  </div>`;
}

const crumbs = (path: ShownValue[]) => path.map((v, i) => html`${i > 0 && html`<span class="sep">›</span>`}${renderValue(v)}`);

export function renderResourcePage(m: ResourceModel): SafeHtml {
  return html`
    <article class="doc concept">
      ${resourceTop(m.back, m.id, m.design, m.sparql)}
      ${m.path.length > 0 && html`<div class="paths">
        <nav class="crumbs" aria-label="Broader concepts">${crumbs(m.path)}</nav>
        ${m.alsoPaths?.map(p => html`<nav class="crumbs" aria-label="Also under">${crumbs(p)}<span class="tag" title="Another broader concept">also</span></nav>`)}
      </div>`}
      <header class="doc-head">
        <div class="eyebrow">${m.eyebrow}</div>
        <h1 class="${m.unlabelled ? 'iri' : ''}">${m.label}</h1>
        <div class="iri-line"><a href="${url(m.id)}" target="_blank" rel="noopener">${m.id}</a></div>
        ${m.actions.length > 0 && html`<div class="demo">${m.actions.map(a => html`<a class="btn" href="${a.href}" data-nav>${a.label}</a>`)}</div>`}
      </header>
      ${m.definition && html`<p class="def prose">${m.definition}</p>`}
      ${m.missing.length > 0 && html`<p class="missing-line"><span class="pill warn">Missing: ${m.missing.join(', ')}</span></p>`}
      ${m.context && html`<section class="ctx"><h2>Where it sits</h2><div class="ctx-canvas" data-context-canvas></div></section>`}
      ${m.sections.filter(s => s.rows.length).map(s => html`
        <section><h2>${s.title}</h2>
          <dl class="props">${s.rows.map(r => html`<dt title="${r.title ?? ''}">${r.key}</dt><dd>${r.chips ? chips(r.values, r.tags) : values(r.values)}</dd>`)}</dl>
        </section>`)}
      ${m.inbound?.length && renderInbound(m.inbound, m.label, !!m.inboundMore)}
      ${m.turtle && html`<section><details><summary>Turtle</summary><pre>${m.turtle}</pre></details></section>`}
      <p class="meta">${m.source}</p>
    </article>`;
}

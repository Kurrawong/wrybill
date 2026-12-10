import { QUERIES, callText, compact, wellKnownPrefixes, type Parameters as WbParameters, type Runner } from '@wrybill/core';
import { highlightQuery } from './sparql-view.ts';
import { escapeHtml } from '@wrybill/render';

/**
 * Inline SPARQL: a SPARQL button on each part of a page, which shows the queries that drew that
 * part, as templates with the arguments of their last run.
 *
 * A page runs a part's queries through `scoped(part, runner)`, which records each call under the
 * part's name. The part's markup carries `sparqlButton(part)`. A click opens a popover beside
 * the button, listing the part's calls in the order they were first made: the template (the
 * query text with its `VALUES … { UNDEF }` slots), the arguments, Copy for either, and Open in
 * sqlib, which opens the call in sqlib's web app when the deployment names one (`setSqlibUi`).
 *
 * A part can also have a catalog (`setPartCatalog`): every query that could draw it. The popover
 * then lists the catalog, each query folded, and marks the ones that ran. A query the page ran
 * more than once under different labels, such as one count per filter list, has a row per run.
 */

type Params = WbParameters | undefined;

export interface Call {
  /** The query's name, for a named query. */
  name?: string;
  /** What the popover calls it, where that is not its name; it also tells calls of one name apart. */
  label?: string;
  /**
   * Where it runs, when that is not the deployment's usual backend: `lucene`, the Jena-Lucene
   * endpoint. sqlib's web app has no backend for it, so such a call has no Open in sqlib.
   */
  on?: 'lucene';
  /** The template: a named query's text, or the text a page wrote, such as a design. */
  text: string;
  params?: Params;
}

const parts = new Map<string, Map<string, Call & { n: number }>>();
const catalogs = new Map<string, Call[]>();
const partPrefixes = new Map<string, Record<string, string>>();

/** Forgets the calls recorded for a part, before it is drawn for something else. */
export const resetPart = (part: string) => { parts.delete(part); };

/** Every query that could draw a part, for the popover to list with the ones that ran marked. */
export const setPartCatalog = (part: string, calls: Call[]) => { catalogs.set(part, calls); };

/** Prefixes for writing a part's IRIs, before the well-known ones. */
export const setPartPrefixes = (part: string, prefixes: Record<string, string>) => { partPrefixes.set(part, prefixes); };

/**
 * Records a call under a part, for a page that reads through a cache and so does not always call.
 * A text call is kept under its label and operation, so a text that changes with each edit, such
 * as a form's write query, replaces its earlier version.
 */
export const noteCall = (part: string, c: Call) => {
  let calls = parts.get(part);
  if (!calls) parts.set(part, (calls = new Map()));
  const key = c.label ?? c.name ?? `${textLabel(c.text)}\u0000${operation(c.text)}`;
  calls.set(key, { ...c, n: (calls.get(key)?.n ?? 0) + 1 });
};

/** The query's operation keyword, after its comments and prologue: SELECT, CONSTRUCT, INSERT and so on. */
const operation = (text: string) =>
  /\b(SELECT|CONSTRUCT|ASK|DESCRIBE|INSERT|DELETE|WITH|LOAD|CLEAR|DROP|CREATE)\b/i.exec(text.replace(/^\s*#.*$/gm, '').replace(/<[^>]*>/g, ''))?.[1].toUpperCase() ?? '';

/** A runner that records each call it passes on under `part`. */
export function scoped(part: string, r: Runner): Runner {
  return {
    select: (name, params, signal) => { noteCall(part, { name, text: QUERIES[name], params }); return r.select(name, params, signal); },
    construct: (name, params, signal) => { noteCall(part, { name, text: QUERIES[name], params }); return r.construct(name, params, signal); },
    selectText: (text, params, signal) => { noteCall(part, { text, params }); return r.selectText(text, params, signal); },
    constructText: (text, params, signal) => { noteCall(part, { text, params }); return r.constructText(text, params, signal); },
    updateText: (text, params, signal) => { noteCall(part, { text, params }); return r.updateText(text, params, signal); },
  };
}

/** The calls recorded for a part. */
export const callsOf = (part: string): (Call & { n: number })[] => [...(parts.get(part)?.values() ?? [])];

/** The SPARQL button for a part, as markup. */
export const sparqlButton = (part: string, title = 'The SPARQL that drew this') =>
  `<button class="sparql-btn" type="button" data-sparql="${escapeHtml(part)}" title="${escapeHtml(title)}">SPARQL</button>`;

let sqlibUi: { url: string; backend?: string } | undefined;
/** sqlib's web app, where "Open in sqlib" opens a call, or nothing (deployment `sqlibUi`). */
export const setSqlibUi = (ui: typeof sqlibUi) => { sqlibUi = ui; };

/** sqlib's share links carry at most this many characters of data (MAX_SHARE_DATA_LENGTH in sqlib's shareLink.ts). */
const MAX_SHARE = 8000;

/** Bytes as base64url with no padding, as sqlib's share links write them. */
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** sqlib's share fragment data: `v1.` and the payload's JSON, deflated (raw) and in base64url. */
async function shareData(payload: object): Promise<string> {
  const stream = new Blob([JSON.stringify(payload)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return `v1.${base64url(new Uint8Array(await new Response(stream).arrayBuffer()))}`;
}

/**
 * The call opened in sqlib's web app: a named query as its saved query `urn:sqlib:query:<name>`,
 * a text query as a draft, each with the call's arguments and the deployment's backend. A call
 * whose arguments make the link too long opens a named query without them, and a text query not at all.
 */
export async function sqlibHref(c: Call): Promise<string | undefined> {
  if (!sqlibUi) return undefined;
  const p = c.params;
  const args = (p?.tables ?? []).map(t => ({
    head: { vars: t.vars },
    results: { bindings: t.rows.map(r => Object.fromEntries(t.vars.flatMap(v => {
      const term = r[v];
      if (!term) return [];
      return [[v, term.type === 'uri' ? { type: 'uri', value: term.value }
        : { type: 'literal', value: term.value, ...(term.lang ? { 'xml:lang': term.lang } : {}), ...(term.datatype ? { datatype: term.datatype } : {}) }]];
    }))) },
  }));
  const nums = (o?: Record<number, number>) => Object.entries(o ?? {}).map(([name, value]) => ({ name, value }));
  const payload = {
    ...(c.name ? {} : { body: shown(c.text), name: textLabel(c.text) }),
    ...(args.length ? { arguments: args } : {}),
    ...(nums(p?.limits).length ? { limits: nums(p?.limits) } : {}),
    ...(nums(p?.offsets).length ? { offsets: nums(p?.offsets) } : {}),
  };
  const path = `${sqlibUi.url}/queries${c.name ? `/${encodeURIComponent(`urn:sqlib:query:${c.name}`)}` : ''}`;
  if (c.on === 'lucene') return undefined;
  const query = sqlibUi.backend ? `?backend=${encodeURIComponent(sqlibUi.backend)}` : '';
  const data = Object.keys(payload).length ? await shareData(payload) : '';
  if (data.length > MAX_SHARE) return c.name ? `${path}${query}` : undefined;
  return `${path}${query}${data ? `#share=${data}` : ''}`;
}

/** The name a text call is shown under: its first comment line, or "Query". */
const textLabel = (text: string) => {
  const design = /^# wrybill-design: /.test(text);
  const comment = text.split('\n').find(l => /^#\s*\S/.test(l) && !l.startsWith('# wrybill-design:'));
  return design ? (/^(SELECT|CONSTRUCT|ASK|DESCRIBE)$/.test(operation(text)) ? 'Design query' : 'Design update') : comment?.replace(/^#\s*/, '').slice(0, 60) ?? 'Query';
};

const ROWS_SHOWN = 8;

/** A term as a table cell: an IRI as a prefixed name where a prefix fits, a literal with its tag or type. */
function cell(v: { type: string; value: string; lang?: string; datatype?: string } | undefined, prefixes: Record<string, string>): string {
  if (v === undefined) return '<td class="muted" title="No value: the variable is unconstrained in this row">UNDEF</td>';
  if (v.type === 'uri') return `<td title="${escapeHtml(v.value)}">${escapeHtml(compact(v.value, prefixes) ?? `<${v.value}>`)}</td>`;
  const dt = v.datatype && !v.datatype.endsWith('#string') ? `^^${compact(v.datatype, prefixes) ?? `<${v.datatype}>`}` : '';
  return `<td>${escapeHtml(JSON.stringify(v.value))}${v.lang ? escapeHtml(`@${v.lang}`) : ''}<span class="muted">${escapeHtml(dt)}</span></td>`;
}

/**
 * The arguments of a call: one table per VALUES clause, its variables as the header and one row
 * per binding, as a SELECT result is read; then the LIMIT and OFFSET values.
 */
export function argTables(params: Params, prefixes: Record<string, string>): string {
  const tables = (params?.tables ?? []).map(t => `<table class="sp-table">
    <thead><tr>${t.vars.map(v => `<th>?${escapeHtml(v)}</th>`).join('')}</tr></thead>
    <tbody>${t.rows.slice(0, ROWS_SHOWN).map(r => `<tr>${t.vars.map(v => cell(r[v], prefixes)).join('')}</tr>`).join('')}${t.rows.length > ROWS_SHOWN ? `<tr><td class="muted" colspan="${t.vars.length}">${t.rows.length - ROWS_SHOWN} more rows</td></tr>` : ''}</tbody>
  </table>`);
  const nums = [
    ...Object.entries(params?.limits ?? {}).map(([k, v]) => `LIMIT 000${k} = ${v}`),
    ...Object.entries(params?.offsets ?? {}).map(([k, v]) => `OFFSET 000${k} = ${v}`),
  ];
  if (!tables.length && !nums.length) return '';
  return `${tables.join('')}${nums.length ? `<p class="mono sp-nums">${nums.map(escapeHtml).join(' · ')}</p>` : ''}`;
}

const shown = (text: string) => text.replace(/^# wrybill-design: .*\n/, '');

let pop: HTMLElement | undefined;
let openFor: HTMLElement | undefined;

function close() {
  pop?.remove();
  pop = undefined;
  openFor?.setAttribute('aria-expanded', 'false');
  openFor = undefined;
}

/** One query in the popover: its name, Copy, Copy as run and Open in sqlib, the template and the arguments it ran with. */
function entry(c: Call, i: number, prefixes: Record<string, string>): { head: string; body: string } {
  const args = argTables(c.params, prefixes);
  return {
    head: `<b class="mono">${escapeHtml(c.label ?? c.name ?? textLabel(c.text))}</b><span class="spacer"></span>
        <button class="btn sm" type="button" data-copy="${i}" data-with="0" title="The template, with its VALUES slots">Copy</button>
        ${args.length ? `<button class="btn sm" type="button" data-copy="${i}" data-with="1" title="The query as it ran, with these arguments">Copy as run</button>` : ''}
        ${sqlibUi ? `<a class="btn sm" data-sqlib="${i}" hidden target="_blank" rel="noopener" title="This query with these arguments in sqlib, to change and run">Open in sqlib <svg class="i sm" aria-hidden="true"><use href="#i-open"/></svg></a>` : ''}`,
    body: `<pre class="sq">${String(highlightQuery(shown(c.text), prefixes))}</pre>
      ${args && `<div class="sp-args"><span class="eyebrow">Arguments</span>${args}</div>`}`,
  };
}

function open(btn: HTMLElement) {
  close();
  const part = btn.dataset.sparql!;
  const ran = callsOf(part);
  const catalog = catalogs.get(part);
  const prefixes = { ...partPrefixes.get(part), ...wellKnownPrefixes() };
  pop = document.createElement('div');
  pop.className = 'sparql-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'SPARQL');
  let calls: Call[];
  if (catalog) {
    // Every query that could draw the part, each folded. A query that ran has a row per run that
    // the page labelled apart, each with its own arguments and label.
    type Listed = Call & { runLabel?: string; ran?: Call & { n: number } };
    const listed = catalog.flatMap((c): Listed[] => {
      const runs = ran.filter(r => r.name === c.name);
      return runs.length ? runs.map(r => ({ ...c, ...r, label: undefined, runLabel: r.label, ran: r })) : [{ ...c }];
    });
    calls = listed;
    const ranCount = catalog.filter(c => ran.some(r => r.name === c.name)).length;
    pop.innerHTML = `<p class="eyebrow sp-count">${ranCount} of ${catalog.length} ran</p>` + listed.map((c, i) => {
      const e = entry(c, i, prefixes);
      const n = c.ran ? `<span class="sp-n" title="Times the last search ran it with these arguments">${c.ran.n > 1 ? `ran ×${c.ran.n}` : 'ran'}</span>` : '';
      const label = c.runLabel ? `<span class="sp-run">${escapeHtml(c.runLabel)}</span>` : '';
      return `<details class="sp-q${c.ran ? ' sp-ran' : ''}"><summary class="sp-head">${e.head}${label}${n}</summary>${e.body}</details>`;
    }).join('');
  } else {
    calls = ran;
    pop.innerHTML = ran.length ? ran.map((c, i) => { const e = entry(c, i, prefixes); return `<section class="sp-q"><div class="sp-head">${e.head}</div>${e.body}</section>`; }).join('') : '<p class="meta">No query has run here yet.</p>';
  }
  pop.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-copy]');
    if (!b) return;
    e.preventDefault();
    const c = calls[Number(b.dataset.copy)];
    const text = b.dataset.with === '1' ? callText({ text: c.text, params: c.params ?? {} }) : c.text;
    void navigator.clipboard?.writeText(text).then(() => { const t = b.textContent; b.textContent = 'Copied'; setTimeout(() => { b.textContent = t; }, 1200); });
  });
  document.body.append(pop);
  const thisPop = pop;
  for (const a of pop.querySelectorAll<HTMLAnchorElement>('[data-sqlib]')) {
    void sqlibHref(calls[Number(a.dataset.sqlib)]).then(href => { if (href && pop === thisPop) { a.href = href; a.hidden = false; } });
  }
  const r = btn.getBoundingClientRect();
  const w = Math.min(640, window.innerWidth - 16);
  pop.style.width = `${w}px`;
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  const below = r.bottom + 6;
  pop.style.top = `${below}px`;
  pop.style.maxHeight = `${Math.max(200, window.innerHeight - below - 12)}px`;
  openFor = btn;
  btn.setAttribute('aria-expanded', 'true');
}

// The popover's listeners, where there is a document: a test can import the page's modules without one.
if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const t = e.target as Element;
    const btn = t.closest<HTMLElement>('[data-sparql]');
    if (btn) { e.preventDefault(); e.stopPropagation(); if (btn === openFor) close(); else open(btn); return; }
    if (pop && !pop.contains(t)) close();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && pop) close(); });
  window.addEventListener('popstate', close);
}

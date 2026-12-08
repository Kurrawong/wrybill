import { QUERIES, callText, wellKnownPrefixes, type Parameters as WbParameters, type Runner } from '@wrybill/core';
import { highlightQuery } from './sparql-view.ts';
import { escapeHtml } from '@wrybill/render';

/**
 * Inline SPARQL: a SPARQL button on each part of a page, which shows the queries that drew that
 * part, as templates with the arguments of their last run.
 *
 * A page runs a part's queries through `scoped(part, runner)`, which records each call under the
 * part's name. The part's markup carries `sparqlButton(part)`. A click opens a popover beside
 * the button, listing the part's calls in the order they were first made: the template (the
 * query text with its `VALUES … { UNDEF }` slots), the arguments, Copy for either, and a link
 * to the query in sqlib's web app when the deployment names one (`setSqlibLinks`).
 */

type Params = WbParameters | undefined;

export interface Call {
  /** The query's name, for a named query. */
  name?: string;
  /** The template: a named query's text, or the text a page wrote, such as a design. */
  text: string;
  params?: Params;
}

const parts = new Map<string, Map<string, Call>>();

/** Forgets the calls recorded for a part, before it is drawn for something else. */
export const resetPart = (part: string) => { parts.delete(part); };

/** Records a call under a part, for a page that reads through a cache and so does not always call. */
export const noteCall = (part: string, c: Call) => {
  let calls = parts.get(part);
  if (!calls) parts.set(part, (calls = new Map()));
  calls.set(c.name ?? c.text, c);
};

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
export const callsOf = (part: string): Call[] => [...(parts.get(part)?.values() ?? [])];

/** The SPARQL button for a part, as markup. */
export const sparqlButton = (part: string, title = 'The SPARQL that drew this') =>
  `<button class="sparql-btn" type="button" data-sparql="${escapeHtml(part)}" title="${escapeHtml(title)}">SPARQL</button>`;

let sqlibLink: ((name: string) => string | undefined) | undefined;
/** Links a named query to its page in sqlib's web app, or to nothing. */
export const setSqlibLinks = (f: typeof sqlibLink) => { sqlibLink = f; };

/** The name a text call is shown under: its first comment line, or "Query". */
const textLabel = (text: string) => {
  const design = /^# wrybill-design: /.test(text);
  const comment = text.split('\n').find(l => /^#\s*\S/.test(l) && !l.startsWith('# wrybill-design:'));
  return design ? 'Design query' : comment?.replace(/^#\s*/, '').slice(0, 60) ?? 'Query';
};

/** The arguments of a call, one `?var = value` line per row and variable. */
function argLines(params: Params): string[] {
  const out: string[] = [];
  for (const t of params?.tables ?? []) {
    for (const row of t.rows.slice(0, 8)) {
      out.push(t.vars.map(k => {
        const v = row[k];
        if (v === undefined) return `?${k} = UNDEF`;
        return `?${k} = ${v.type === 'uri' ? `<${v.value}>` : JSON.stringify(v.value)}${v.type === 'literal' && v.lang ? `@${v.lang}` : ''}`;
      }).join('  '));
    }
    if (t.rows.length > 8) out.push(`… ${t.rows.length - 8} more rows`);
  }
  for (const [k, v] of Object.entries(params?.limits ?? {})) out.push(`LIMIT ${k} = ${v}`);
  for (const [k, v] of Object.entries(params?.offsets ?? {})) out.push(`OFFSET ${k} = ${v}`);
  return out;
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

function open(btn: HTMLElement) {
  close();
  const part = btn.dataset.sparql!;
  const calls = callsOf(part);
  const prefixes = wellKnownPrefixes();
  pop = document.createElement('div');
  pop.className = 'sparql-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'SPARQL');
  pop.innerHTML = calls.length ? calls.map((c, i) => {
    const label = c.name ?? textLabel(c.text);
    const args = argLines(c.params);
    const link = c.name ? sqlibLink?.(c.name) : undefined;
    return `<section class="sp-q">
      <div class="sp-head"><b class="mono">${escapeHtml(label)}</b><span class="spacer"></span>
        <button class="btn sm" type="button" data-copy="${i}" data-with="0" title="The template, with its VALUES slots">Copy</button>
        ${args.length ? `<button class="btn sm" type="button" data-copy="${i}" data-with="1" title="The query as it ran, with these arguments">Copy as run</button>` : ''}
        ${link ? `<a class="btn sm" href="${escapeHtml(link)}" target="_blank" rel="noopener" title="Open this query in sqlib, to change it and run it">sqlib <svg class="i sm" aria-hidden="true"><use href="#i-open"/></svg></a>` : ''}
      </div>
      <pre class="sq">${String(highlightQuery(shown(c.text), prefixes))}</pre>
      ${args.length ? `<div class="sp-args"><span class="eyebrow">Arguments</span><pre class="mono">${args.map(escapeHtml).join('\n')}</pre></div>` : ''}
    </section>`;
  }).join('') : '<p class="meta">No query has run here yet.</p>';
  pop.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-copy]');
    if (!b) return;
    const c = calls[Number(b.dataset.copy)];
    const text = b.dataset.with === '1' ? callText(c.name ? { name: c.name as never, params: c.params ?? {} } : { text: c.text, params: c.params ?? {} }) : c.text;
    void navigator.clipboard?.writeText(text).then(() => { const t = b.textContent; b.textContent = 'Copied'; setTimeout(() => { b.textContent = t; }, 1200); });
  });
  document.body.append(pop);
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

document.addEventListener('click', e => {
  const t = e.target as Element;
  const btn = t.closest<HTMLElement>('[data-sparql]');
  if (btn) { e.preventDefault(); e.stopPropagation(); if (btn === openFor) close(); else open(btn); return; }
  if (pop && !pop.contains(t)) close();
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && pop) close(); });
window.addEventListener('popstate', close);

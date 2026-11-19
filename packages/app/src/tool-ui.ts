import { html, type SafeHtml } from '@wrybill/render';
import { labelsFor } from './labels.ts';
import { deployment } from './deployment.ts';
import type { Args, RunResult, SelectResult, SparqlTerm, ToolParam } from './sqlib-api.ts';

/**
 * The form for a sqlib tool's parameters, and the view of what running it returned. Inputs are
 * named `p:<parameter>`. A list parameter is a text area with one value per line.
 */

const inputType = (p: ToolParam) => (p.kind === 'integer' || p.kind === 'decimal' || p.kind === 'number' ? 'number' : 'text');

export function paramFields(params: Record<string, ToolParam>, args: Args, opts: { idPrefix: string; suggest?: (name: string, p: ToolParam) => string[] } = { idPrefix: 'p' }): SafeHtml {
  return html`${Object.entries(params).map(([name, p]) => {
    const id = `${opts.idPrefix}-${name}`;
    const values = args[name] ?? [];
    const v = values[0] ?? '';
    const tip = [p.description, p.kind + (p.list ? ', one per line' : '')].filter(Boolean).join(' · ');
    const suggestions = opts.suggest?.(name, p) ?? [];
    const listId = suggestions.length ? `${id}-list` : '';
    let control: SafeHtml;
    if (p.enum?.length) {
      control = html`<select id="${id}" name="p:${name}">${!p.required && html`<option value=""></option>`}${p.enum.map(e => html`<option${e === v && html` selected`}>${e}</option>`)}</select>`;
    } else if (p.kind === 'boolean') {
      control = html`<select id="${id}" name="p:${name}"><option value=""></option><option${v === 'true' && html` selected`}>true</option><option${v === 'false' && html` selected`}>false</option></select>`;
    } else if (p.list) {
      control = html`<textarea id="${id}" name="p:${name}" rows="${Math.max(2, values.length)}" spellcheck="false">${values.join('\n')}</textarea>`;
    } else {
      control = html`<input id="${id}" name="p:${name}" type="${inputType(p)}" value="${v}"${p.kind === 'integer' && html` step="1"`}${listId && html` list="${listId}"`} autocomplete="off" spellcheck="false">`;
    }
    return html`<div class="tf-field${p.kind === 'iri' || p.list ? ' wide' : ''}">
      <label for="${id}" title="${tip}"><span class="mono">${name}</span>${p.required && html`<span class="tf-req" aria-label="required">*</span>`}</label>
      ${control}
      ${listId && html`<datalist id="${listId}">${suggestions.map(s => html`<option value="${s}"></option>`)}</datalist>`}
    </div>`;
  })}`;
}

/** The arguments the form holds. */
export function readParams(form: HTMLFormElement, params: Record<string, ToolParam>): Args {
  const data = new FormData(form);
  const out: Args = {};
  for (const [name, p] of Object.entries(params)) {
    const raw = String(data.get(`p:${name}`) ?? '');
    out[name] = p.list ? raw.split('\n').map(s => s.trim()).filter(Boolean) : [raw.trim()].filter(Boolean);
  }
  return out;
}

const XSD = 'http://www.w3.org/2001/XMLSchema#';

/** The rows of a SELECT result as a table, with labels for IRIs from the label cache. */
async function selectTable(r: SelectResult): Promise<SafeHtml> {
  if (!r.rows.length) return html`<p class="empty">No rows</p>`;
  const iris = [...new Set(r.rows.flatMap(row => Object.values(row).filter((t): t is SparqlTerm => t?.type === 'uri').map(t => t.value)))];
  let labels = new Map<string, string>();
  try { labels = await labelsFor(deployment()?.endpoint, iris, 'en'); } catch { /* IRIs are shown as they are */ }
  const cell = (t: SparqlTerm | undefined): SafeHtml => {
    if (!t) return html``;
    if (t.type === 'uri') {
      const label = labels.get(t.value);
      return label ? html`<span title="${t.value}">${label}</span>` : html`<span class="iri">${t.value}</span>`;
    }
    if (t.type === 'bnode') return html`<span class="muted">_:${t.value}</span>`;
    const num = t.datatype?.startsWith(XSD) && /(integer|decimal|double|float|long|int)$/.test(t.datatype);
    return html`<span class="${num ? 'num' : ''}" title="${t.datatype ?? t['xml:lang'] ?? ''}">${t.value}</span>`;
  };
  return html`<div class="tf-table"><table class="table">
    <thead><tr>${r.vars.map(v => html`<th class="mono">${v}</th>`)}</tr></thead>
    <tbody>${r.rows.map(row => html`<tr>${r.vars.map(v => html`<td>${cell(row[v])}</td>`)}</tr>`)}</tbody>
  </table></div>`;
}

/** What a run returned: a table, Turtle, yes or no, or why it failed. */
export async function resultView(r: RunResult): Promise<SafeHtml> {
  switch (r.kind) {
    case 'select': return html`<div class="meta">${r.result.rows.length} ${r.result.rows.length === 1 ? 'row' : 'rows'}</div>${await selectTable(r.result)}`;
    case 'ask': return html`<p class="tf-ask">${r.value ? 'true' : 'false'}</p>`;
    case 'turtle': return r.text.trim() ? html`<pre class="tf-code">${r.text}</pre>` : html`<p class="empty">No triples</p>`;
    case 'update': return html`<p class="tf-ok" role="status">Done</p>`;
    case 'refused': return html`<ul class="tf-refused" role="alert">${r.messages.map(m => html`<li>${m}</li>`)}</ul>`;
    case 'error': return html`<p class="error" role="alert">${r.message}</p>`;
  }
}

/** A Turtle download, as a link a person clicks. */
export function downloadTurtle(text: string, file: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/turtle' }));
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
}

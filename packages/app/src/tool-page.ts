import { html, type SafeHtml } from '@wrybill/render';
import type { ToolPage } from './deployment.ts';
import type { Args, QueryDetail, SqlibApi } from './sqlib-api.ts';
import { downloadTurtle, paramFields, readParams, resultView } from './tool-ui.ts';
import { showNotFound } from './query-pages.ts';

/**
 * A page for a sqlib library whose tools edit something, such as an index definition: a form for
 * each tool, in the deployment's groups, beside the result of its check tool and its Turtle
 * export. The key parameter (such as `index`) is one field at the top, shared by every form that
 * takes it, and kept in the address. After each change the checks and the export are read again.
 * A library the server does not have shows as not on this server.
 */

/** The IRIs in Turtle, for the forms' suggestions: angle-bracketed absolute IRIs outside literals. Prefixed names are not read. */
export function irisIn(turtle: string): string[] {
  const outside = turtle.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
  return [...new Set([...outside.matchAll(/<([a-z][\w+.-]*:[^<>\s"]*)>/gi)].map(m => m[1]))];
}

export async function showToolPage(el: HTMLElement, api: SqlibApi, page: ToolPage, alive: () => boolean) {
  el.innerHTML = String(html`<div class="doc site-doc"><p class="empty">Loading…</p></div>`);
  const lib = await api.library(page.library).catch(() => undefined);
  if (!alive()) return;
  if (!lib) {
    el.innerHTML = String(html`<div class="doc site-doc" data-part="tool-page"><header class="doc-head"><h1>${page.title}</h1></header><p class="empty">Not on this server</p></div>`);
    return;
  }
  const names = [...new Set([...page.groups.flatMap(g => g.tools), page.check, page.export].filter((n): n is string => !!n))];
  const details = new Map<string, QueryDetail>();
  for (const [n, d] of await Promise.all(names.map(async n => [n, await api.query(page.library, n)] as const))) if (d) details.set(n, d);
  if (!alive()) return;
  if (!details.size) { showNotFound(el); return; }
  const examples = new Map<string, Args>(await Promise.all([...details.values()].map(async d => [d.name, await api.exampleArgs(d)] as const)));
  if (!alive()) return;

  const key = page.key;
  const search = new URLSearchParams(location.search);
  const firstKey = key ? [...examples.values()].map(a => a[key]?.[0]).find(Boolean) ?? '' : '';
  let keyValue = (key && search.get(key)) || firstKey;
  let known: string[] = [];
  const sent = new Set<string>();
  const suggest = (_n: string, p: { kind: string }) => (p.kind === 'iri' ? [...new Set([...known, ...sent])] : []);

  const toolForm = (d: QueryDetail, open: boolean): SafeHtml => {
    const params = Object.fromEntries(Object.entries(d.tool?.params ?? {}).filter(([n]) => n !== key));
    return html`<details class="tp-tool"${open && html` open`} data-tool="${d.name}">
      <summary title="${d.tool?.description ?? d.description ?? ''}"><span class="mono">${d.name}</span></summary>
      <form class="tf-form" novalidate data-tool-form="${d.name}">
        ${paramFields(params, examples.get(d.name) ?? {}, { idPrefix: `tp-${d.name}`, suggest })}
        <div class="tf-actions"><button class="btn" type="submit">Run</button></div>
        <div class="tp-out" aria-live="polite"></div>
      </form>
    </details>`;
  };

  el.innerHTML = String(html`<div class="doc site-doc wide tp" data-part="tool-page">
    <header class="doc-head">
      <div class="eyebrow">${lib.name}</div>
      <h1>${page.title}</h1>
    </header>
    ${key && html`<form class="tp-key" id="tp-key" novalidate>
      <label class="tp-keyfield"><span class="mono">${key}</span><input name="key" value="${keyValue}" autocomplete="off" spellcheck="false" aria-label="${key}" required></label>
      <button class="btn" type="submit">Open</button>
    </form>`}
    <div class="tp-grid">
      <div class="tp-forms" data-part="tool-forms">
        ${page.groups.map((g, gi) => html`<section class="tp-group" aria-labelledby="tp-g-${gi}">
          <h2 class="section-h" id="tp-g-${gi}">${g.label}</h2>
          ${g.tools.filter(n => details.has(n)).map((n, i) => toolForm(details.get(n)!, i === 0))}
        </section>`)}
      </div>
      <div class="tp-side">
        ${page.check && details.has(page.check) && html`<section class="tp-check" data-part="tool-check" aria-labelledby="tp-check-h">
          <div class="tp-head"><h2 class="section-h" id="tp-check-h">Check</h2><span class="tp-verdict" role="status"></span></div>
          <div id="tp-check"></div>
        </section>`}
        ${page.export && details.has(page.export) && html`<section class="tp-export" data-part="tool-export" aria-labelledby="tp-export-h">
          <div class="tp-head"><h2 class="section-h" id="tp-export-h">Turtle</h2><button class="btn sm" type="button" id="tp-download" disabled>Download</button></div>
          <div id="tp-export"></div>
        </section>`}
      </div>
    </div>
  </div>`);

  let turtle = '';
  const refresh = async () => {
    const args: Args = key ? { [key]: [keyValue] } : {};
    const check = page.check ? details.get(page.check) : undefined;
    const exp = page.export ? details.get(page.export) : undefined;
    const [c, x] = await Promise.all([check && api.run(page.library, check, args), exp && api.run(page.library, exp, args)]);
    if (!alive()) return;
    // Nothing exported: nothing exists under the key yet, so there is nothing to pass.
    const empty = x?.kind === 'turtle' && !x.text.trim();
    if (c) {
      const box = el.querySelector<HTMLElement>('#tp-check')!;
      const verdict = el.querySelector<HTMLElement>('.tp-verdict')!;
      if (c.kind === 'select') {
        const n = c.result.rows.length;
        verdict.textContent = n ? `${n} ${n === 1 ? 'breach' : 'breaches'}` : empty ? '' : 'Passes';
        verdict.className = `tp-verdict ${n ? 'bad' : 'good'}`;
        box.innerHTML = n ? String(await resultView(c)) : empty ? String(html`<p class="empty">No definition</p>`) : '';
      } else { verdict.textContent = ''; box.innerHTML = String(await resultView(c)); }
    }
    if (x) {
      const box = el.querySelector<HTMLElement>('#tp-export')!;
      turtle = x.kind === 'turtle' ? x.text : '';
      known = irisIn(turtle);
      el.querySelector<HTMLButtonElement>('#tp-download')!.disabled = !turtle.trim();
      box.innerHTML = String(await resultView(x));
      for (const dl of el.querySelectorAll('datalist')) {
        dl.innerHTML = String(html`${[...new Set([...known, ...sent])].map(s => html`<option value="${s}"></option>`)}`);
      }
    }
  };

  el.querySelector('#tp-key')?.addEventListener('submit', e => {
    e.preventDefault();
    const v = new FormData(e.target as HTMLFormElement).get('key');
    keyValue = String(v ?? '').trim();
    const u = new URL(location.href);
    if (keyValue) u.searchParams.set(key!, keyValue); else u.searchParams.delete(key!);
    if (u.href !== location.href) history.pushState(null, '', u);
    void refresh();
  });
  el.querySelector('#tp-download')?.addEventListener('click', () => {
    if (turtle.trim()) downloadTurtle(turtle, page.file ?? `${page.library}.ttl`);
  });
  for (const form of el.querySelectorAll<HTMLFormElement>('[data-tool-form]')) {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = details.get(form.dataset.toolForm!)!;
      const params = d.tool?.params ?? {};
      const args = readParams(form, params);
      if (key && key in params) args[key] = [keyValue];
      for (const [n, vs] of Object.entries(args)) if (params[n]?.kind === 'iri') vs.forEach(v => sent.add(v));
      const out = form.querySelector<HTMLElement>('.tp-out')!;
      const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      button.disabled = true;
      out.innerHTML = String(html`<p class="muted">Running…</p>`);
      const r = await api.run(page.library, d, args);
      button.disabled = false;
      if (!alive()) return;
      out.innerHTML = String(await resultView(r));
      if (r.kind === 'update') void refresh();
    });
  }
  await refresh();
}

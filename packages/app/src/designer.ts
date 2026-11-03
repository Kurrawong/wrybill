import { wellKnownPrefixes } from '@wrybill/core';
import { html, nothing, render, type TemplateResult } from 'lit-html';
import { unsafeHTML } from 'lit-html/directives/unsafe-html.js';
import { highlightQuery } from './sparql-view.ts';

/**
 * The designer: a drawer at the right of a page holding the controls that shape the page's query,
 * and a pane along the bottom showing the SPARQL those controls generate. The page beside them
 * redraws as the controls change, so what is designed is what is shown.
 *
 * The SPARQL is read only. It is written from the controls (see @wrybill/core design.ts) and the
 * controls are the only way to change it, so the two cannot disagree.
 *
 * One designer is open at a time. A page opens it with `openDesigner(spec)` and calls
 * `redrawDesigner()` after anything in the spec changes.
 */

export interface DesignQuery {
  label: string;
  text: string;
  /** Shown as the label's tooltip. */
  title?: string;
}

export interface DesignSaved { id: string; name: string }

export interface DesignerSpec {
  /** "Scheme view", "Resource query", "Search". */
  title: string;
  /** What the design applies to, such as the scheme's label. */
  subject?: string;
  /** The controls, drawn in the drawer's body. */
  controls(): TemplateResult;
  /** The queries the controls generate, in the order to show them. */
  queries(): DesignQuery[];
  /** Prefixes for showing IRIs as prefixed names. */
  prefixes?(): Record<string, string>;
  /** Saved designs of this kind for this source, the one in use, and the name being edited. */
  saved(): DesignSaved[];
  current(): string | undefined;
  name(): string;
  setName(name: string): void;
  /** Uses a saved design, or '' for the default. */
  choose(id: string): void;
  /** Saves the design under its name. Returns a status word: "Saved", "Name required". */
  save(): string;
  remove(id: string): void;
  /** Called when the designer closes. */
  closed?(): void;
}

let spec: DesignerSpec | undefined;
let host: HTMLElement | undefined;
let status = '';
const QUERY_OPEN_KEY = 'wrybill:design-query-open';

const queryOpen = () => { try { return localStorage.getItem(QUERY_OPEN_KEY) !== 'false'; } catch { return true; } };
const setQueryOpen = (open: boolean) => { try { localStorage.setItem(QUERY_OPEN_KEY, String(open)); } catch { /* storage unavailable */ } };

/** The text without the settings line, which only the designer reads. */
const shown = (text: string) => text.replace(/^# wrybill-design: .*\n/, '');

export const designerOpen = () => !!spec;

export function openDesigner(s: DesignerSpec) {
  if (spec && spec !== s) spec.closed?.();
  spec = s;
  status = '';
  host ??= Object.assign(document.createElement('div'), { id: 'designer' });
  if (!host.isConnected) document.body.append(host);
  document.body.classList.add('designing');
  redrawDesigner();
}

export function closeDesigner() {
  const s = spec;
  spec = undefined;
  document.body.classList.remove('designing', 'design-query-open');
  if (host) render(nothing, host);
  s?.closed?.();
}

/** Sets the status word under the save button, until the next change. */
export function designStatus(text: string) { status = text; redrawDesigner(); }

export function redrawDesigner() {
  const s = spec;
  if (!s || !host) return;
  let queries: DesignQuery[] = [];
  let error = '';
  try { queries = s.queries(); } catch (e) { error = (e as Error).message; }
  const open = queryOpen();
  document.body.classList.toggle('design-query-open', open);
  const prefixes = { ...wellKnownPrefixes(), ...(s.prefixes?.() ?? {}) };
  const saved = s.saved(), current = s.current() ?? '';
  render(html`
    <aside class="designer" aria-label=${`Design: ${s.title}`}>
      <header class="dz-head">
        <div class="dz-title"><span class="eyebrow">Design</span><b>${s.title}</b>${s.subject ? html`<span class="meta">${s.subject}</span>` : nothing}</div>
        <button class="btn icon ghost sm" type="button" title="Close the designer" aria-label="Close" @click=${() => closeDesigner()}>
          <svg class="i sm" aria-hidden="true"><use href="#i-x"/></svg></button>
      </header>
      <div class="dz-saved">
        <select aria-label="Design in use" @change=${(e: Event) => { status = ''; s.choose((e.target as HTMLSelectElement).value); }}>
          <option value="" ?selected=${!current}>Default</option>
          ${current === 'unsaved' ? html`<option value="unsaved" selected>Unsaved</option>` : nothing}
          ${saved.map(d => html`<option value=${d.id} ?selected=${d.id === current}>${d.name}</option>`)}
        </select>
        ${current && current !== 'unsaved' ? html`<button class="link danger" type="button" @click=${() => { s.remove(current); status = 'Deleted'; redrawDesigner(); }}>Delete</button>` : nothing}
      </div>
      <div class="dz-body">${s.controls()}</div>
      <footer class="dz-foot">
        <input type="text" aria-label="Name" placeholder="Name" .value=${s.name()} @input=${(e: Event) => { status = ''; s.setName((e.target as HTMLInputElement).value); }}>
        <button class="btn primary" type="button" ?disabled=${!!error} @click=${() => { status = s.save(); redrawDesigner(); }}>Save</button>
        ${status ? html`<span class="meta" role="status">${status}</span>` : nothing}
      </footer>
    </aside>
    <section class=${open ? 'design-query open' : 'design-query'} aria-label="SPARQL">
      <button class="q-tab" type="button" aria-expanded=${String(open)} @click=${() => { setQueryOpen(!open); redrawDesigner(); }}>SPARQL</button>
      ${open ? html`<div class="dq-body">
        ${error ? html`<p class="error">${error}</p>` : queries.map((q, i) => html`<div class="q-item">
          <div class="q-head"><span class="eyebrow" title=${q.title ?? ''}>${q.label}</span><span class="spacer"></span>
            <button class="btn sm" type="button" title="Copy, with the settings line" @click=${(e: Event) => copy(e.currentTarget as HTMLButtonElement, queries[i].text)}>Copy</button></div>
          <pre class="sq">${unsafeHTML(String(highlightQuery(shown(q.text), prefixes)))}</pre>
        </div>`)}
      </div>` : nothing}
    </section>`, host);
}

function copy(b: HTMLButtonElement, text: string) {
  void navigator.clipboard?.writeText(text).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1200); });
}

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !spec) return;
  const t = e.target as Element | null;
  if (t?.closest?.('.designer')) closeDesigner();
});

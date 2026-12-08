import { html, nothing, render, type TemplateResult } from 'lit-html';

/**
 * The designer: a drawer at the right of a page holding the controls that shape the page's query.
 * The page beside it redraws as the controls change, so what is designed is what is shown, and
 * the page's SPARQL buttons show the query the controls wrote.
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

/**
 * Lines of the query pane to light up: each line holding one of the `needles` as a whole term,
 * with `before` lines above it and `after` lines below, or the lines down to one matching `until`.
 */
export interface DesignMark { needles: string[]; before?: number; after?: number; until?: RegExp }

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
  /** The name of the '' choice: "Default" when absent. */
  defaultLabel?: string;
  /** Saves the design under its name. Returns a status word: "Saved", "Name required". */
  save(): string;
  remove(id: string): void;
  /** Called when the designer closes. */
  closed?(): void;
  /** The part of the queries the control under the pointer writes, to light up in the pane. */
  mark?(): DesignMark | undefined;
}

let spec: DesignerSpec | undefined;
let host: HTMLElement | undefined;
let status = '';

const plain = (line: string) => line.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Highlighted query text, one block per line, with the lines `mark` names lit. The pane lays the
 * query out without changing its lines (see sparql-view.ts), so a line of the text is a line here.
 */
export function markedQuery(htmlText: string, mark: DesignMark | undefined): string {
  const lines = htmlText.split('\n');
  const lit = new Set<number>();
  if (mark?.needles.length) {
    const re = new RegExp(`(?:${mark.needles.map(escRe).join('|')})(?![\\w:#/-])`);
    lines.forEach((l, i) => {
      if (!re.test(plain(l))) return;
      let end = i + (mark.after ?? 0);
      if (mark.until) for (end = i; end < lines.length - 1 && !mark.until.test(plain(lines[end])); end++);
      for (let k = Math.max(0, i - (mark.before ?? 0)); k <= Math.min(lines.length - 1, end); k++) lit.add(k);
    });
  }
  return lines.map((l, i) => `<span class="${lit.has(i) ? 'ln hot' : 'ln'}">${l || ' '}</span>`).join('');
}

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
  document.body.classList.remove('designing');
  if (host) render(nothing, host);
  s?.closed?.();
}

/** Sets the status word under the save button, until the next change. */
export function designStatus(text: string) { status = text; redrawDesigner(); }

export function redrawDesigner() {
  const s = spec;
  if (!s || !host) return;
  // The queries are not shown here: each part of the page has a SPARQL button (sparql-chip.ts)
  // showing what ran. A design the queries cannot be written from cannot be saved.
  let error = '';
  try { s.queries(); } catch (e) { error = (e as Error).message; }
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
          <option value="" ?selected=${!current}>${s.defaultLabel ?? 'Default'}</option>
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
    </aside>`, host);
}

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !spec) return;
  const t = e.target as Element | null;
  if (t?.closest?.('.designer')) closeDesigner();
});

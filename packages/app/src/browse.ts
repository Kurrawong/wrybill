import { ConceptSearch, ancestorsOf, conceptParent, narrowerOf, type Tree } from '@wrybill/core';
import { canvasPath, deployment } from './deployment.ts';
import { html, resourceHref, type SafeHtml } from '@wrybill/render';
import type { Dataset } from './pages.ts';
import { renderPanel } from './panel.ts';
import { members } from './terms.ts';

/**
 * Browse: the hierarchy as columns that fill the width. The first column holds the top concepts;
 * selecting a concept highlights it, fades its siblings, opens its narrower concepts as the next
 * column, and shows its details in the last column. A bar above the columns shows the path, the
 * sibling order, the row density, a jump box that finds any concept, and the way to the canvas.
 * Each column can filter its own list. A skos:Collection array is a group header among the rows,
 * never a column of its own. A concept with a second broader concept is listed under it too, as a
 * ghost row that leads to its canonical place. The address is /browse?at=<iri>; the columns
 * before it are rebuilt from the tree.
 */

export const browseHref = (iri?: string) => (iri ? `/browse?at=${encodeURIComponent(iri)}` : '/browse');
const canvasHref = (iri: string) => `${canvasPath()}?at=${encodeURIComponent(iri)}`;

/** Filter text per column, keyed by the column's parent, kept while moving through the hierarchy. */
const filters = new Map<string, string>();
const searches = new WeakMap<Tree, ConceptSearch>();
/** Non-canonical broader links per broader concept, from the tree's poly links. */
const ghosts = new WeakMap<Tree, Map<string, string[]>>();
/** Scroll position per column, restored when the columns are redrawn. */
const scrolls = new Map<string, number>();
/** The concept to focus after the next draw, for keyboard navigation. */
let focusAfter: string | undefined;
let resizer: ResizeObserver | undefined;
/** Type-ahead: the letters typed so far and when the last one came. */
let typed = '', typedAt = 0;
const TYPE_AHEAD_MS = 500;

/** Column widths. Phones show one column per screen instead (app.css). */
const COL_W = 260, SPINE_W = 40, DETAIL_W = 400;

/**
 * Every column has the same width. When more than three list columns are open and the window has
 * no room for them all beside the details, the leftmost columns fold to spines, one at a time,
 * until the rest fit. The last list column never folds.
 */
function fitColumns(cols: HTMLElement) {
  const lists = [...cols.querySelectorAll<HTMLElement>('.col[data-parent]')];
  const phone = matchMedia('(max-width: 760px)').matches;
  const room = cols.clientWidth - DETAIL_W;
  let fold = 0;
  if (!phone && lists.length > 3) while (fold < lists.length - 1 && (lists.length - fold) * COL_W + fold * SPINE_W > room) fold++;
  lists.forEach((c, i) => c.classList.toggle('spine', i < fold));
}

const icon = (name: string, sm = true) => html`<svg class="${sm ? 'i sm' : 'i'}" aria-hidden="true"><use href="${`#i-${name}`}"/></svg>`;

function searcher(tree: Tree): ConceptSearch {
  let s = searches.get(tree);
  if (!s) searches.set(tree, (s = new ConceptSearch(tree)));
  return s;
}

function ghostsOf(tree: Tree, parent: string): string[] {
  let m = ghosts.get(tree);
  if (!m) {
    m = new Map();
    for (const [b, n] of tree.poly) { const l = m.get(b); if (l) l.push(n); else m.set(b, [n]); }
    ghosts.set(tree, m);
  }
  return m.get(parent) ?? [];
}

const colorOf = (t: Tree, id: string) => { const n = t.nodes.get(id)!; return n.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${n.branch % 8})`; };

/** The dot's shape for an ontology term: class stays square; property, datatype and individual differ. */
function kindClass(kind: string | undefined): string {
  if (!kind) return 'dot';
  if (kind.endsWith('ObjectProperty') || kind.endsWith('AnnotationProperty')) return 'dot k-property';
  if (kind.endsWith('DatatypeProperty')) return 'dot k-datatype';
  if (kind.endsWith('NamedIndividual')) return 'dot k-individual';
  return 'dot';
}

const firstSentence = (text: string) => text.trim().split(/(?<=[.!?])\s/)[0];

function row(d: Dataset, id: string, selected: string | undefined, level: number, pos: number, size: number, under?: string, member = false): SafeHtml {
  const t = d.tree;
  const n = t.nodes.get(id)!;
  const c = n.concept;
  const kids = narrowerOf(t, id).length;
  const cls = ['item', member && 'member', under && 'ghost', c?.deprecated && 'deprecated'].filter(Boolean).join(' ');
  const def = d.density === 'comfortable' && c?.definition ? firstSentence(c.definition) : '';
  return html`<li><a class="${cls}" href="${browseHref(id)}" data-nav data-id="${id}" role="option" aria-selected="${id === selected}"
      aria-level="${level}" aria-posinset="${pos}" aria-setsize="${size}" ${under && html`title="${`Also under ${under}`}"`} style="${`--branch:${colorOf(t, id)}`}">
    <span class="${kindClass(c?.kind)}"></span>
    <span class="b-text">
      <span class="b-line"><span class="${n.unlabelled ? 'lbl iri' : 'lbl'}">${n.label}</span>${c?.external && html`<span class="tag">${c.external}</span>`}${under && html`<span class="tag">also</span>`}</span>
      ${n.sub && html`<span class="sub">${n.sub}</span>`}${n.byline && html`<span class="byline meta" title="${n.byline}">${n.byline}</span>`}${def && html`<span class="def meta serif" title="${def}">${def}</span>`}
    </span>
    <span class="b-end">${n.missing && n.missing.length > 0 && html`<span class="pill warn" title="${`Missing: ${n.missing.join(', ')}`}">${n.missing.length}</span>`}${kids > 0 && html`<span class="n" title="${`${kids} narrower`}">${kids}${icon('chevr')}</span>`}</span>
  </a></li>`;
}

/**
 * The rows of one column: the narrower concepts of `parent`, each array as a group header followed
 * by its members, then the concepts whose canonical place is elsewhere as ghost rows.
 */
function rows(d: Dataset, parent: string, selected: string | undefined): SafeHtml {
  const t = d.tree;
  const q = filters.get(parent)?.trim() ?? '';
  const hits = q ? new Set(searcher(t).search(q).map(h => h.id)) : undefined;
  const show = (k: string) => !hits || hits.has(k) || k === selected;
  const level = t.nodes.get(parent)!.depth + 1;
  // Flatten first, so position and count cover every option in the column, headers left out.
  const entries: { id: string; header?: string; under?: string; member?: boolean }[] = [];
  const walk = (ids: string[], member: boolean) => {
    for (const k of ids) {
      const n = t.nodes.get(k)!;
      if (n.collection) {
        if (!narrowerOf(t, k).some(show)) continue;
        entries.push({ id: k, header: n.label });
        walk(n.kids, true);
      } else if (show(k)) entries.push({ id: k, member });
    }
  };
  walk(t.nodes.get(parent)!.kids, false);
  for (const g of ghostsOf(t, parent)) {
    if (!show(g)) continue;
    const cp = conceptParent(t, g);
    entries.push({ id: g, under: cp ? t.nodes.get(cp)!.label : '' });
  }
  const options = entries.filter(e => !e.header);
  if (!options.length) return html`<li class="b-none">No matches</li>`;
  let pos = 0;
  return html`${entries.map(e => e.header
    ? html`<li class="b-group" role="presentation"><span class="label">${e.header}</span></li>`
    : row(d, e.id, selected, level, ++pos, options.length, e.under, e.member))}`;
}

/** Up to eight concepts whose label matches the jump text, as a list the keyboard can walk. */
function jumpList(t: Tree, q: string): SafeHtml {
  const hits = q.trim() ? searcher(t).search(q).slice(0, 8) : [];
  if (!hits.length) return html``;
  return html`${hits.map((h, i) => {
    const n = t.nodes.get(h.id)!;
    const path = ancestorsOf(t, h.id).filter(p => p !== t.root).map(p => t.nodes.get(p)!.label);
    return html`<li><a class="${i === 0 ? 'jump-item active' : 'jump-item'}" href="${browseHref(h.id)}" data-nav style="${`--branch:${colorOf(t, h.id)}`}"><span class="dot"></span><span class="${n.unlabelled ? 'lbl iri' : 'lbl'}">${n.label}</span>${path.length > 0 && html`<span class="path">${path.join(' › ')}</span>`}</a></li>`;
  })}`;
}

/**
 * Columns or Canvas: the same scheme as columns to drill into, or as a canvas of cards. The
 * other view opens at the same concept; main.ts follows data-view-go.
 */
export const viewSwitch = (shown: 'columns' | 'canvas', other: string) => html`<div class="seg view-switch" role="group" aria-label="View">
  <button type="button" aria-pressed="${String(shown === 'columns')}"${shown !== 'columns' && html` data-view-go="${other}"`} title="Columns to drill into">Columns</button>
  <button type="button" aria-pressed="${String(shown === 'canvas')}"${shown !== 'canvas' && html` data-view-go="${other}"`} title="The scheme as a canvas of cards">Canvas</button>
</div>${browseNote()}`;

/** The site's note beside the switch (deployment.ts site.browseNote), on Browse and the canvas. */
export const browseNote = () => {
  const n = deployment()?.site?.browseNote;
  return n ? html`<span class="tag view-note" title="${n.title ?? ''}">${n.text}</span>` : '';
};

const seg = (label: string, choices: [string, string][], current: string, attr: string) =>
  html`<div class="seg" role="group" aria-label="${label}">${choices.map(([v, text]) => html`<button type="button" data-set="${attr}" data-value="${v}" aria-pressed="${v === current}">${text}</button>`)}</div>`;

/** The source's schemes, for a choice of scheme above the columns, and the way to open one. */
export interface SchemeChoice { schemes: { iri: string; label: string }[]; current: string; choose: (iri: string) => void }

export function showBrowse(el: HTMLElement, d: Dataset | undefined, at: string | null, navigate: (path: string) => void, choice?: SchemeChoice) {
  if (!d) {
    el.innerHTML = String(html`<div class="doc"><p class="empty">Nothing loaded</p><a class="btn" href="/open" data-nav>Open data</a></div>`);
    return;
  }
  const t = d.tree;
  const one = members(d.vocab, 1), many = members(d.vocab);
  const aOne = `${/^[aeiou]/.test(one) ? 'an' : 'a'} ${one}`;
  const target = at && t.nodes.has(at) && !t.nodes.get(at)!.collection ? at : undefined;
  const path = target ? [...ancestorsOf(t, target), target] : [t.root];
  if (path[0] !== t.root) path.unshift(t.root);
  // A column for every node on the path that has narrower concepts.
  const parents = path.filter(p => narrowerOf(t, p).length);
  const current = target ?? t.root;
  const href = (p: string | null) => browseHref(p && p !== t.root ? p : undefined);

  // With more than one scheme, the first step of the path is a choice of scheme, and the address names the scheme.
  const schemeMenu = !!choice && choice.schemes.length > 1 && choice.schemes.some(s => s.iri === t.root);
  if (schemeMenu) {
    const u = new URL(location.href);
    if (u.searchParams.get('scheme') !== t.root) { u.searchParams.set('scheme', t.root); history.replaceState(null, '', u); }
  }
  for (const col of el.querySelectorAll<HTMLElement>('.col[data-parent]')) scrolls.set(col.dataset.parent!, col.querySelector('.col-list')!.scrollTop);
  el.innerHTML = String(html`
    <div class="${d.density === 'comfortable' ? 'browse comfortable' : 'browse'}">
      <div class="b-bar">
        ${viewSwitch('columns', canvasHref(current))}
        ${schemeMenu && html`<select class="b-scheme" aria-label="Scheme" data-scheme>${choice!.schemes.map(s => html`<option value="${s.iri}"${s.iri === choice!.current && html` selected`}>${s.label}</option>`)}</select>`}
        <nav class="crumbs" aria-label="Path">${path.map((p, i) => {
          if (i === 0 && schemeMenu) return '';
          const near = i === path.length - 2 ? ' near' : '';
          return html`${i > 1 || (i === 1 && !schemeMenu) ? html`<span class="${`sep${near}`}">›</span>` : ''}${i === path.length - 1 ? html`<b>${t.nodes.get(p)!.label}</b>` : html`<a class="${near.trim()}" href="${href(p)}" data-nav>${t.nodes.get(p)!.label}</a>`}`;
        })}</nav>
        <span class="spacer"></span>
        ${seg('Order', [['notation', 'Notation'], ['label', 'Label']], d.order, 'order')}
        ${seg('Density', [['compact', 'Compact'], ['comfortable', 'Comfortable']], d.density, 'density')}
        <div class="filterbox jump" role="search">
          ${icon('search')}
          <input type="search" placeholder="${`Jump to ${aOne}`}" aria-label="${`Jump to ${aOne}`}" autocomplete="off" spellcheck="false" data-jump>
          <ul class="jump-list" hidden></ul>
        </div>
        ${d.design && html`<button class="btn design-btn" type="button" data-design aria-pressed="${d.design.open}" title="Design what this page fetches and shows">${icon('design')} Design</button>`}
      </div>
      <div class="cols" role="group" aria-label="Hierarchy">
        ${parents.map(p => {
          const n = t.nodes.get(p)!;
          const selected = path[path.indexOf(p) + 1];
          const q = filters.get(p) ?? '';
          const count = narrowerOf(t, p).length;
          return html`<section class="${selected ? 'col faded' : 'col'}" data-parent="${p}" data-selected="${selected ?? ''}" style="${`--branch:${colorOf(t, p)}`}">
            <header class="col-head">
              ${p !== t.root && html`<a class="btn icon ghost sm b-back" href="${href(conceptParent(t, p))}" data-nav title="Back" aria-label="Back">${icon('chevr')}</a>`}
              <span class="dot"></span>
              <span class="t" title="${n.label}">${p === t.root ? `Top ${many}` : n.label}</span>
              <span class="pill" title="${`${count} narrower`}">${count}</span>
              <button class="btn icon ghost sm" type="button" data-filter-toggle="${p}" title="Filter this column" aria-label="Filter this column" aria-pressed="${!!q}">${icon('filter')}</button>
            </header>
            <div class="col-filter" ${!q && html`hidden`}><input type="search" placeholder="Filter" aria-label="${`Filter the column under ${n.label}`}" value="${q}" data-filter="${p}" autocomplete="off" spellcheck="false"></div>
            <ul class="col-list" role="listbox" aria-label="${n.label}">${rows(d, p, selected)}</ul>
          </section>`;
        })}
        <section class="col detail"><aside class="panel" aria-live="polite"></aside></section>
      </div>
      <div class="keys"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Home</kbd><kbd>End</kbd> ends</span><span>type to jump</span><span><kbd>→</kbd> narrower</span><span><kbd>←</kbd> broader</span><span><kbd>/</kbd> jump box</span><span><kbd>Enter</kbd> open the page</span></div>
    </div>`);

  renderPanel(el.querySelector<HTMLElement>('.col.detail .panel')!, d.vocab, t, current, d.view, { where: 'browse', lang: d.lang, setLang: d.setLang, labels: d.labels, labelNow: d.labelNow });
  for (const col of el.querySelectorAll<HTMLElement>('.col[data-parent]')) col.querySelector('.col-list')!.scrollTop = scrolls.get(col.dataset.parent!) ?? 0;
  const cols = el.querySelector<HTMLElement>('.cols')!;
  fitColumns(cols);
  resizer?.disconnect();
  resizer = new ResizeObserver(() => fitColumns(cols));
  resizer.observe(cols);
  const lists = cols.querySelectorAll<HTMLElement>('.col[data-parent]');
  const last = lists[lists.length - 1];
  if (last) cols.scrollLeft = Math.max(0, last.offsetLeft - 8);
  // The keys work on the row that has focus: after a redraw that row is the one moved to, or, when
  // nothing else has focus (a click, or the page just opened), the current concept's row.
  const idle = !document.activeElement || document.activeElement === document.body;
  const row = (id: string) => el.querySelector<HTMLElement>(`.item:not(.ghost)[data-id="${CSS.escape(id)}"]`);
  if (focusAfter) row(focusAfter)?.focus();
  // A phone stacks the details under the list, so a tapped concept's details are brought into view.
  else if (at && matchMedia('(max-width: 760px)').matches) cols.querySelector<HTMLElement>('.col.detail')?.scrollIntoView({ block: 'start' });
  else if (idle) (row(current) ?? el.querySelector<HTMLElement>('.col-list .item:not(.ghost)'))?.focus({ preventScroll: true });
  focusAfter = undefined;

  // Column filters redraw only their own list, so typing keeps focus. The jump box draws its list.
  let timer = 0;
  const jump = el.querySelector<HTMLInputElement>('[data-jump]')!;
  const jumpList_ = el.querySelector<HTMLElement>('.jump-list')!;
  el.onchange = e => {
    const sel = (e.target as Element).closest<HTMLSelectElement>('[data-scheme]');
    if (sel && choice) choice.choose(sel.value);
  };
  el.oninput = e => {
    const input = e.target as HTMLInputElement;
    if (input === jump) {
      jumpList_.innerHTML = String(jumpList(t, jump.value));
      jumpList_.hidden = !jumpList_.children.length;
      return;
    }
    if (!input.dataset.filter) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      const p = input.dataset.filter!;
      filters.set(p, input.value);
      input.closest('.col')!.querySelector<HTMLElement>('[data-filter-toggle]')!.setAttribute('aria-pressed', String(!!input.value));
      input.closest('.col')!.querySelector('.col-list')!.innerHTML = String(rows(d, p, path[path.indexOf(p) + 1]));
    }, 100);
  };
  el.onclick = e => {
    const spine = (e.target as Element).closest<HTMLElement>('.col.spine');
    if (spine) { navigate(browseHref(spine.dataset.selected || undefined)); return; }
    if ((e.target as Element).closest('[data-design]')) { d.design?.toggle(); return; }
    const b = (e.target as Element).closest<HTMLElement>('[data-filter-toggle], [data-go], [data-set]');
    if (!b) return;
    if (b.dataset.filterToggle) {
      const box = b.closest('.col')!.querySelector<HTMLElement>('.col-filter')!;
      const input = box.querySelector('input')!;
      if (box.hidden) { box.hidden = false; input.focus(); }
      else { box.hidden = true; if (input.value) { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); } }
    } else if (b.dataset.set === 'order') d.setOrder(b.dataset.value as Dataset['order']);
    else if (b.dataset.set === 'density') d.setDensity(b.dataset.value as Dataset['density']);
    else if (b.dataset.go) navigate(browseHref(b.dataset.go));
  };
  jump.onblur = () => setTimeout(() => { jumpList_.hidden = true; }, 150);
  jump.onfocus = () => { jumpList_.hidden = !jumpList_.children.length; };

  // Up and down move within a column, Home and End to its ends, and typed letters to the next row
  // whose label starts with them; right opens the narrower concepts; left goes back.
  // In the jump box, up and down walk its list and Enter opens the active match.
  el.onkeydown = e => {
    if (e.target === jump) {
      const items = [...jumpList_.querySelectorAll<HTMLAnchorElement>('.jump-item')];
      const i = items.findIndex(a => a.classList.contains('active'));
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        items[i]?.classList.remove('active');
        items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.classList.add('active');
      } else if (e.key === 'Enter' && items[i]) { e.preventDefault(); jump.value = ''; jumpList_.hidden = true; navigate(items[i].getAttribute('href')!); }
      else if (e.key === 'Escape') { jump.value = ''; jumpList_.hidden = true; jump.blur(); }
      return;
    }
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
    if (e.key === '/' && !typing) { e.preventDefault(); jump.focus(); return; }
    const item = (e.target as Element).closest<HTMLAnchorElement>('.item');
    if (!item) return;
    const id = item.dataset.id!;
    const siblings = [...item.closest('.col-list')!.querySelectorAll<HTMLAnchorElement>('.item')];
    const i = siblings.indexOf(item);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      siblings[Math.max(0, Math.min(siblings.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      siblings[e.key === 'Home' ? 0 : siblings.length - 1]?.focus();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const first = narrowerOf(t, id)[0];
      focusAfter = first ?? id;
      navigate(browseHref(id));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      navigate(resourceHref(id));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const parent = item.closest<HTMLElement>('.col')!.dataset.parent!;
      if (parent !== t.root) { focusAfter = parent; navigate(href(parent)); }
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && /[\p{L}\p{N}]/u.test(e.key)) {
      e.preventDefault();
      const now = Date.now();
      typed = (now - typedAt < TYPE_AHEAD_MS ? typed : '') + e.key.toLowerCase();
      typedAt = now;
      // One letter repeated walks the rows that start with it; a longer prefix finds the next match from here.
      const same = typed.length > 1 && typed.split('').every(ch => ch === typed[0]);
      const prefix = same ? typed[0] : typed;
      const label = (a: Element) => (a.querySelector('.lbl')?.textContent ?? '').trim().toLowerCase();
      const start = typed.length === 1 || same ? i + 1 : i;
      for (let k = 0; k < siblings.length; k++) {
        const s = siblings[(start + k) % siblings.length];
        if (label(s).startsWith(prefix)) { s.focus(); break; }
      }
    }
  };
}

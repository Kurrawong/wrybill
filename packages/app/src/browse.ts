import { ConceptSearch, type Tree } from '@wrybill/core';
import { html, type SafeHtml } from '@wrybill/render';
import type { Dataset } from './pages.ts';
import { renderPanel } from './panel.ts';

/**
 * Browse: the hierarchy as columns that fill the width. The first column holds the top concepts;
 * selecting a concept highlights it, fades its siblings, opens its narrower concepts as the next
 * column, and shows its details in the last column. A bar above the columns shows the path, a
 * jump box that finds any concept, and the way to the canvas. Each column can filter its own
 * list. The address is /browse?at=<iri>; the columns before it are rebuilt from the tree.
 */

export const browseHref = (iri?: string) => (iri ? `/browse?at=${encodeURIComponent(iri)}` : '/browse');
const canvasHref = (iri: string) => `/?at=${encodeURIComponent(iri)}`;

/** Filter text per column, keyed by the column's parent, kept while moving through the hierarchy. */
const filters = new Map<string, string>();
const searches = new WeakMap<Tree, ConceptSearch>();
/** Scroll position per column, restored when the columns are redrawn. */
const scrolls = new Map<string, number>();
/** The concept to focus after the next draw, for keyboard navigation. */
let focusAfter: string | undefined;
let resizer: ResizeObserver | undefined;

/** Column widths. Phones show one column per screen instead (app.css). */
const COL_W = 260, STRIP_W = 36, DETAIL_W = 400;

/**
 * Every column has the same width. When the window has no room for them all beside the details,
 * the leftmost columns collapse to strips, one at a time, until the rest fit. The last list
 * column never collapses.
 */
function fitColumns(cols: HTMLElement) {
  const lists = [...cols.querySelectorAll<HTMLElement>('.col[data-parent]')];
  const phone = matchMedia('(max-width: 760px)').matches;
  const room = cols.clientWidth - DETAIL_W;
  let collapse = 0;
  if (!phone) while (collapse < lists.length - 1 && (lists.length - collapse) * COL_W + collapse * STRIP_W > room) collapse++;
  lists.forEach((c, i) => c.classList.toggle('collapsed', i < collapse));
}

const icon = (name: string, sm = true) => html`<svg class="${sm ? 'i sm' : 'i'}" aria-hidden="true"><use href="${`#i-${name}`}"/></svg>`;

function searcher(tree: Tree): ConceptSearch {
  let s = searches.get(tree);
  if (!s) searches.set(tree, (s = new ConceptSearch(tree)));
  return s;
}

const colorOf = (t: Tree, id: string) => { const n = t.nodes.get(id)!; return n.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${n.branch % 8})`; };

function rows(d: Dataset, parent: string, selected: string | undefined): SafeHtml {
  const t = d.tree;
  const q = filters.get(parent)?.trim() ?? '';
  const hits = q ? new Set(searcher(t).search(q).map(h => h.id)) : undefined;
  const kids = t.nodes.get(parent)!.kids.filter(k => !hits || hits.has(k) || k === selected);
  if (!kids.length) return html`<li class="b-none">No matches</li>`;
  return html`${kids.map(k => {
    const n = t.nodes.get(k)!;
    return html`<li><a class="item" href="${browseHref(k)}" data-nav data-id="${k}" role="option" aria-selected="${k === selected}" style="${`--branch:${colorOf(t, k)}`}">
      <span class="dot"></span>
      <span class="b-text"><span class="${n.unlabelled ? 'lbl iri' : 'lbl'}">${n.label}</span>${n.sub && html`<span class="sub">${n.sub}</span>`}</span>
      <span class="b-end">${n.missing && n.missing.length > 0 && html`<span class="pill warn" title="${`Missing: ${n.missing.join(', ')}`}">${n.missing.length}</span>`}${n.kids.length > 0 && html`<span class="n" title="${`${n.kids.length} narrower`}">${n.kids.length}${icon('chevr')}</span>`}</span>
    </a></li>`;
  })}`;
}

/** Up to eight concepts whose label matches the jump text, as a list the keyboard can walk. */
function jumpList(t: Tree, q: string): SafeHtml {
  const hits = q.trim() ? searcher(t).search(q).slice(0, 8) : [];
  if (!hits.length) return html``;
  return html`${hits.map((h, i) => {
    const n = t.nodes.get(h.id)!;
    const path: string[] = [];
    for (let p = n.parent; p && p !== t.root; p = t.nodes.get(p)!.parent) path.unshift(t.nodes.get(p)!.label);
    return html`<li><a class="${i === 0 ? 'jump-item active' : 'jump-item'}" href="${browseHref(h.id)}" data-nav style="${`--branch:${colorOf(t, h.id)}`}"><span class="dot"></span><span class="${n.unlabelled ? 'lbl iri' : 'lbl'}">${n.label}</span>${path.length > 0 && html`<span class="path">${path.join(' › ')}</span>`}</a></li>`;
  })}`;
}

export function showBrowse(el: HTMLElement, d: Dataset | undefined, at: string | null, navigate: (path: string) => void) {
  if (!d) {
    el.innerHTML = String(html`<div class="doc"><p class="empty">Nothing loaded</p><a class="btn" href="/open" data-nav>Open data</a></div>`);
    return;
  }
  const t = d.tree;
  const target = at && t.nodes.has(at) ? at : undefined;
  const path = [t.root];
  if (target) {
    const up: string[] = [];
    for (let p: string | null = target; p && p !== t.root; p = t.nodes.get(p)!.parent) up.unshift(p);
    path.push(...up);
  }
  // A column for every node on the path that has narrower concepts.
  const parents = path.filter(p => t.nodes.get(p)!.kids.length);
  const current = target ?? t.root;

  for (const col of el.querySelectorAll<HTMLElement>('.col[data-parent]')) scrolls.set(col.dataset.parent!, col.querySelector('.col-list')!.scrollTop);
  el.innerHTML = String(html`
    <div class="browse">
      <div class="b-bar">
        <nav class="crumbs" aria-label="Path">${path.map((p, i) => html`${i > 0 && html`<span class="sep">›</span>`}${i === path.length - 1 ? html`<b>${t.nodes.get(p)!.label}</b>` : html`<a href="${browseHref(p === t.root ? undefined : p)}" data-nav>${t.nodes.get(p)!.label}</a>`}`)}</nav>
        <span class="spacer"></span>
        <div class="filterbox jump" role="search">
          ${icon('search')}
          <input type="search" placeholder="Jump to a concept" aria-label="Jump to a concept" autocomplete="off" spellcheck="false" data-jump>
          <ul class="jump-list" hidden></ul>
        </div>
        <a class="btn" href="${canvasHref(current)}" data-nav title="Show this concept on the canvas">${icon('grid')} Canvas</a>
      </div>
      <div class="cols" role="group" aria-label="Hierarchy">
        ${parents.map(p => {
          const n = t.nodes.get(p)!;
          const selected = path[path.indexOf(p) + 1];
          const q = filters.get(p) ?? '';
          return html`<section class="${selected ? 'col faded' : 'col'}" data-parent="${p}" data-selected="${selected ?? ''}" style="${`--branch:${colorOf(t, p)}`}">
            <header class="col-head">
              <span class="dot"></span>
              <span class="t" title="${n.label}">${p === t.root ? 'Top concepts' : n.label}</span>
              <span class="pill" title="${`${n.kids.length} narrower`}">${n.kids.length}</span>
              <button class="btn icon ghost sm" type="button" data-filter-toggle="${p}" title="Filter this column" aria-label="Filter this column" aria-pressed="${!!q}">${icon('filter')}</button>
            </header>
            <div class="col-filter" ${!q && html`hidden`}><input type="search" placeholder="Filter" aria-label="${`Filter narrower concepts of ${n.label}`}" value="${q}" data-filter="${p}" autocomplete="off" spellcheck="false"></div>
            <ul class="col-list" role="listbox" aria-label="${n.label}">${rows(d, p, selected)}</ul>
          </section>`;
        })}
        <section class="col detail"><aside class="panel" aria-live="polite"></aside></section>
      </div>
      <div class="keys"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>→</kbd> narrower</span><span><kbd>←</kbd> broader</span><span><kbd>/</kbd> jump</span><span><kbd>Enter</kbd> open the page</span></div>
    </div>`);

  renderPanel(el.querySelector<HTMLElement>('.col.detail .panel')!, d.vocab, t, current, d.view, { where: 'browse' });
  for (const col of el.querySelectorAll<HTMLElement>('.col[data-parent]')) col.querySelector('.col-list')!.scrollTop = scrolls.get(col.dataset.parent!) ?? 0;
  const cols = el.querySelector<HTMLElement>('.cols')!;
  fitColumns(cols);
  resizer?.disconnect();
  resizer = new ResizeObserver(() => fitColumns(cols));
  resizer.observe(cols);
  const lists = cols.querySelectorAll<HTMLElement>('.col[data-parent]');
  const last = lists[lists.length - 1];
  if (last) cols.scrollLeft = Math.max(0, last.offsetLeft - 8);
  if (focusAfter) el.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusAfter)}"]`)?.focus();
  focusAfter = undefined;

  // Column filters redraw only their own list, so typing keeps focus. The jump box draws its list.
  let timer = 0;
  const jump = el.querySelector<HTMLInputElement>('[data-jump]')!;
  const jumpList_ = el.querySelector<HTMLElement>('.jump-list')!;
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
    const strip = (e.target as Element).closest<HTMLElement>('.col.collapsed');
    if (strip) { navigate(browseHref(strip.dataset.selected || undefined)); return; }
    const b = (e.target as Element).closest<HTMLElement>('[data-filter-toggle], [data-go]');
    if (!b) return;
    if (b.dataset.filterToggle) {
      const box = b.closest('.col')!.querySelector<HTMLElement>('.col-filter')!;
      const input = box.querySelector('input')!;
      if (box.hidden) { box.hidden = false; input.focus(); }
      else { box.hidden = true; if (input.value) { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); } }
    } else if (b.dataset.go) navigate(browseHref(b.dataset.go));
  };
  jump.onblur = () => setTimeout(() => { jumpList_.hidden = true; }, 150);
  jump.onfocus = () => { jumpList_.hidden = !jumpList_.children.length; };

  // Up and down move within a column; right opens the narrower concepts; left goes back.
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
    const item = (e.target as Element).closest<HTMLAnchorElement>('.item');
    if (!item) return;
    const id = item.dataset.id!;
    const siblings = [...item.closest('.col-list')!.querySelectorAll<HTMLAnchorElement>('.item')];
    const i = siblings.indexOf(item);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      siblings[Math.max(0, Math.min(siblings.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const first = t.nodes.get(id)!.kids[0];
      focusAfter = first ?? id;
      navigate(browseHref(id));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const parent = t.nodes.get(id)!.parent;
      if (parent && parent !== t.root) { focusAfter = parent; navigate(browseHref(parent)); }
    }
  };
}

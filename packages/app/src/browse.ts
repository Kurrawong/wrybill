import { ConceptSearch, type Tree } from '@wrybill/core';
import { html, type SafeHtml } from '@wrybill/render';
import type { Dataset } from './pages.ts';
import { renderPanel } from './panel.ts';

/**
 * Browse: the hierarchy as stacked lists. The first list holds the top concepts; selecting a
 * concept highlights it, fades its siblings, opens its narrower concepts as the next list, and
 * shows its details on the right. Each list has a filter that narrows that list only.
 * The address is /browse?at=<iri>; the lists before it are rebuilt from the tree.
 */

export const browseHref = (iri?: string) => (iri ? `/browse?at=${encodeURIComponent(iri)}` : '/browse');

/** Filter text per list, keyed by the list's parent, kept while moving through the hierarchy. */
const filters = new Map<string, string>();
const searches = new WeakMap<Tree, ConceptSearch>();
/** Scroll position per list, restored when the lists are redrawn. */
const scrolls = new Map<string, number>();
/** The concept to focus after the next draw, for keyboard navigation. */
let focusAfter: string | undefined;

function search(tree: Tree, q: string): Set<string> {
  let s = searches.get(tree);
  if (!s) searches.set(tree, (s = new ConceptSearch(tree)));
  return new Set(s.search(q).map(h => h.id));
}

function rows(d: Dataset, parent: string, selected: string | undefined): SafeHtml {
  const t = d.tree;
  const q = filters.get(parent)?.trim() ?? '';
  const hits = q ? search(t, q) : undefined;
  const kids = t.nodes.get(parent)!.kids.filter(k => !hits || hits.has(k) || k === selected);
  if (!kids.length) return html`<li class="b-none">No matches</li>`;
  return html`${kids.map(k => {
    const n = t.nodes.get(k)!;
    const color = n.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${n.branch % 8})`;
    return html`<li><a class="${k === selected ? 'b-item sel' : 'b-item'}" href="${browseHref(k)}" data-nav data-id="${k}" style="${`--branch:${color}`}"${k === selected && html` aria-current="true"`}>
      <span class="dot"></span>
      <span class="b-text"><span class="${n.unlabelled ? 'b-label iri' : 'b-label'}">${n.label}</span>${n.sub && html`<span class="b-sub">${n.sub}</span>`}</span>
      ${n.missing && n.missing.length > 0 && html`<span class="pill warn" title="${`Missing: ${n.missing.join(', ')}`}">${n.missing.length}</span>`}
      ${n.kids.length > 0 && html`<span class="b-count" title="${`${n.kids.length} narrower`}">${n.kids.length}</span><span class="b-more" aria-hidden="true">›</span>`}
    </a></li>`;
  })}`;
}

export function showBrowse(el: HTMLElement, d: Dataset | undefined, at: string | null, navigate: (path: string) => void) {
  if (!d) {
    el.innerHTML = String(html`<div class="doc"><p class="empty">No scheme loaded</p><a class="btn" href="/" data-nav>Open canvas</a></div>`);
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
  // A list for every node on the path that has narrower concepts.
  const parents = path.filter(p => t.nodes.get(p)!.kids.length);

  for (const col of el.querySelectorAll<HTMLElement>('.col')) scrolls.set(col.dataset.parent!, col.querySelector('.col-list')!.scrollTop);
  el.innerHTML = String(html`
    <div class="browse">
      <div class="cols" role="group" aria-label="Hierarchy">
        ${parents.map(p => {
          const n = t.nodes.get(p)!;
          const selected = path[path.indexOf(p) + 1];
          return html`<section class="${selected ? 'col has-sel' : 'col'}" data-parent="${p}">
            <header class="col-head">
              <div class="eyebrow" title="${n.label}">${n.label}</div>
              <input type="search" placeholder="Filter" aria-label="${`Filter narrower concepts of ${n.label}`}" value="${filters.get(p) ?? ''}" data-filter="${p}" autocomplete="off">
            </header>
            <ul class="col-list" role="listbox" aria-label="${n.label}">${rows(d, p, selected)}</ul>
          </section>`;
        })}
      </div>
      <aside class="panel browse-panel" aria-live="polite"></aside>
    </div>`);

  renderPanel(el.querySelector<HTMLElement>('.browse-panel')!, d.vocab, t, target ?? t.root, d.view);
  for (const col of el.querySelectorAll<HTMLElement>('.col')) col.querySelector('.col-list')!.scrollTop = scrolls.get(col.dataset.parent!) ?? 0;
  const cols = el.querySelector<HTMLElement>('.cols')!;
  cols.scrollLeft = cols.scrollWidth;
  if (focusAfter) el.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusAfter)}"]`)?.focus();
  focusAfter = undefined;

  // Filters redraw only their own list, so typing keeps focus.
  let timer = 0;
  cols.oninput = e => {
    const input = (e.target as Element).closest<HTMLInputElement>('[data-filter]');
    if (!input) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      const p = input.dataset.filter!;
      filters.set(p, input.value);
      const list = input.closest('.col')!.querySelector('.col-list')!;
      list.innerHTML = String(rows(d, p, path[path.indexOf(p) + 1]));
    }, 100);
  };

  // Up and down move within a list; right opens the narrower concepts; left goes back.
  cols.onkeydown = e => {
    const item = (e.target as Element).closest<HTMLAnchorElement>('.b-item');
    if (!item) return;
    const id = item.dataset.id!;
    const siblings = [...item.closest('.col-list')!.querySelectorAll<HTMLAnchorElement>('.b-item')];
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

  // Concepts named in the details panel open in the lists.
  el.querySelector<HTMLElement>('.browse-panel')!.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>('[data-go]');
    if (b) navigate(browseHref(b.dataset.go!));
  };
}

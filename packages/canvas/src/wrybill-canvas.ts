import {
  ConceptSearch, H, W, buildEdges, buildTree, conceptParent, defaultExpanded, edgePath, expandAll, expandToDepth, exprText, highlightRanges,
  isAncestor, joinExpr, layout, narrowerOf, rep, rowAnchorWidth, subtree,
  type Box, type CardRow, type Edge, type ExprPart, type Hit, type Layout, type Tree, type View,
} from '@wrybill/core';
import { renderSVG, type Measure, type SvgOptions } from '@wrybill/render';
import tokens from '@wrybill/style/tokens.css?inline';
import { TEXT } from '@wrybill/style';
import css from './wrybill-canvas.css?inline';

type Anim = Omit<Box, 'shape'> & { o: number };

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEWS: View[] = ['nested', 'compact', 'layered'];
/** The minimap shows once this many cards are visible. */
const MINIMAP_AT = 150;
/** Top concepts beyond which a card names its branch, since the eight branch colours cycle. */
const BRANCH_COLOURS = 8;
const FOCUS_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/><circle cx="12" cy="12" r="2.5"/></svg>';
const TEMPLATE = `
<div class="stage" part="stage">
  <div class="world">
    <svg class="under" aria-hidden="true"></svg>
    <div class="nodes" role="tree"></div>
    <svg class="over" aria-hidden="true"></svg>
  </div>
</div>
<div class="legend" aria-hidden="true">
  <span><svg><path class="e-tree" d="M0,4H26"/></svg><b>narrower</b></span>
  <span><svg><path class="e-poly" d="M0,4H26"/></svg><b>2nd broader</b></span>
  <span><svg><path class="e-rel" d="M1,4H26"/></svg><b>related</b></span>
</div>
<svg class="minimap" aria-hidden="true" hidden><path class="mark outline"/><path class="mark"/><rect class="frame"/></svg>
<div class="zoom">
  <button class="zout" aria-label="Zoom out" title="Zoom out">−</button>
  <output class="zlvl">100%</output>
  <button class="zin" aria-label="Zoom in" title="Zoom in">+</button>
</div>`;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The first sentence of a definition, for a tooltip: up to the first full stop, at most 160 characters. */
export function firstSentence(text: string | undefined): string {
  if (!text) return '';
  const t = text.trim();
  const i = t.search(/[.!?](\s|$)/);
  const s = i >= 0 ? t.slice(0, i + 1) : t;
  return s.length > 160 ? s.slice(0, 159).trimEnd() + '…' : s;
}

/** The dot's shape for an ontology term: a class stays square; a property, datatype and individual differ. */
function kindClass(kind: string | undefined): string {
  if (!kind) return '';
  if (kind.endsWith('ObjectProperty') || kind.endsWith('AnnotationProperty')) return ' k-property';
  if (kind.endsWith('DatatypeProperty')) return ' k-datatype';
  if (kind.endsWith('NamedIndividual')) return ' k-individual';
  return '';
}

/** A part of a card row: a named term can be clicked to go to it; a keyword is set apart. */
const rowPart = (p: ExprPart) =>
  p.iri ? `<span class="t${p.unlabelled ? ' iri' : ''}" data-go="${esc(p.iri)}">${esc(p.text)}</span>`
  : p.kw ? `<i>${esc(p.text)}</i>`
  : esc(p.text);

function rowsHtml(rows: CardRow[]): string {
  return '<div class="rows">' + rows.map((r, i) => {
    const brk = i > 0 && r.kind !== rows[i - 1].kind ? ' brk' : '';
    const tail = r.kind === 'property' && r.tail.length ? [{ text: '→', kw: true }, ...r.tail] : r.tail;
    return `<div class="r r-${r.kind}${brk}" title="${esc(exprText([r.head, ...tail]))}">` +
      `<span class="rh">${rowPart(r.head)}</span>${tail.length ? `<span class="rt">${joinExpr(tail, rowPart)}</span>` : ''}</div>`;
  }).join('') + '</div>';
}
let canvasCtx: CanvasRenderingContext2D | null = null;
/** Text width from the browser's font metrics, for truncating labels in exported SVG. */
const canvasMeasure: Measure = (text, size, weight, mono) => {
  canvasCtx ??= document.createElement('canvas').getContext('2d');
  if (!canvasCtx) return text.length * size * .56;
  canvasCtx.font = `${weight} ${size}px ${mono ? '"IBM Plex Mono", monospace' : '"IBM Plex Sans", sans-serif'}`;
  return canvasCtx.measureText(text).width;
};

/**
 * `<wrybill-canvas>`: an interactive canvas of one SKOS concept scheme.
 *
 * Set `tree` (from `buildTree`) or the `src` attribute (a Turtle URL). Attributes: `view`
 * (nested | compact | layered), `related` (boolean), `filter` (a search query), `theme`
 * (light | dark; follows the OS when absent).
 * Fires `select` with `detail.id` when a concept is selected by the user, `filter` with
 * `detail.query` and `detail.count` when the filter's matches change, `focus` with `detail.id`
 * (null when leaving) when the focus changes, and `expand` with `detail.ids` when the reader
 * opens or closes cards.
 *
 * Focus (`focusOn`) draws one concept's subtree as the whole canvas. Hovering or selecting a
 * card lights its broader, narrower and related cards and fades the rest.
 *
 * Filtering does not move anything. Matching concepts are highlighted, their ancestors stay
 * as they are, and everything else fades. A collapsed concept with matches inside it shows
 * their count.
 */
export class WrybillCanvas extends HTMLElement {
  static observedAttributes = ['view', 'related', 'src', 'filter'];

  #shadow: ShadowRoot;
  #stage: HTMLElement;
  #world: HTMLElement;
  #nodes: HTMLElement;
  #under: SVGSVGElement;
  #over: SVGSVGElement;
  #zlvl: HTMLOutputElement;
  #minimap: SVGSVGElement;
  #mmFill: SVGPathElement;
  #mmOutline: SVGPathElement;
  #mmFrame: SVGRectElement;

  /** The whole tree, as set by the host. */
  #full?: Tree;
  /** The tree drawn: the whole tree, or the subtree in focus. */
  #tree?: Tree;
  #focused: string | null = null;
  #view: View = 'nested';
  #related = false;
  #expanded = new Set<string>();
  #layout?: Layout;
  #edges: Edge[] = [];
  #cur = new Map<string, Anim>();
  #els = new Map<string, HTMLElement>();
  #paths = new Map<string, SVGPathElement>();
  #selected: string | null = null;
  #hover: string | null = null;
  #vt = { x: 0, y: 0, k: 1 };
  #settleTimer = 0;
  #raf = 0;
  #ticket = 0;
  #pendingFit = false;
  /** Whether the view has been fitted since the current tree's cards were built. */
  #placed = false;
  #drag: { x: number; y: number; vx: number; vy: number; id: number; on: boolean } | null = null;
  #dragged = false;
  #lastSize = { w: 0, h: 0 };
  #resizeTimer = 0;
  #search?: ConceptSearch;
  #query = '';
  #definitions = false;
  #hits: Map<string, Hit> | null = null;
  /** Matches and their ancestors: the nodes that stay at full strength while filtering. */
  #keep = new Set<string>();
  #matchIndex = -1;
  /** Rendered label widths, cleared when the tree changes or web fonts finish loading. */
  #labelWidths = new Map<string, number>();

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: 'open' });
    this.#shadow.innerHTML = `<style>${tokens}\n${css}</style>${TEMPLATE}`;
    const q = <T extends Element>(s: string) => this.#shadow.querySelector(s) as T;
    this.#stage = q('.stage');
    this.#world = q('.world');
    this.#nodes = q('.nodes');
    this.#under = q('.under');
    this.#over = q('.over');
    this.#zlvl = q('.zlvl');
    this.#minimap = q('.minimap');
    this.#mmFill = q('.minimap .mark:not(.outline)');
    this.#mmOutline = q('.minimap .outline');
    this.#mmFrame = q('.minimap .frame');
    q<HTMLButtonElement>('.zin').onclick = () => this.#zoomCenter(1.25);
    q<HTMLButtonElement>('.zout').onclick = () => this.#zoomCenter(.8);
    this.#bindPointer();
    this.#bindNodes();
    this.#bindMinimap();
    new ResizeObserver(() => this.#onResize()).observe(this.#stage);
    document.fonts?.addEventListener('loadingdone', () => { this.#labelWidths.clear(); this.#renderEdges(); });
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null) {
    if (name === 'view' && value && VIEWS.includes(value as View)) this.view = value as View;
    if (name === 'related') this.related = value !== null;
    if (name === 'src' && value) this.#load(value);
    if (name === 'filter') this.filter = value ?? '';
  }

  /** Reads the `src` file as one SKOS document. The n3 parser loads with the first file, so a page that sets `tree` itself never downloads it. */
  async #load(url: string) {
    const [text, { parseTurtle }] = await Promise.all([fetch(url).then(r => r.text()), import('@wrybill/core/n3')]);
    this.tree = buildTree(parseTurtle(text, { baseIRI: new URL(url, location.href).href }));
  }

  // ---------- public API ----------

  /** The whole tree, whether or not a subtree is in focus. */
  get tree() { return this.#full; }
  set tree(t: Tree | undefined) {
    this.#full = t;
    this.#focused = null;
    this.#show(t, t ? t.root : null);
  }

  /** The concept whose subtree fills the canvas, or null when the whole tree is drawn. */
  get focused() { return this.#focused; }

  /**
   * Draws the subtree below `id` as the whole canvas, or the whole tree for null. The subtree
   * opens fully when it has 250 concepts or fewer, else at its first level. Fires `focus`.
   */
  focusOn(id: string | null) {
    const full = this.#full;
    if (!full) return;
    const target = id && id !== full.root && full.nodes.has(id) && !full.nodes.get(id)!.collection ? id : null;
    if (target === this.#focused) return;
    this.#focused = target;
    this.#show(target ? subtree(full, target) : full, target ?? full.root);
    this.dispatchEvent(new CustomEvent('focus', { detail: { id: target }, bubbles: true, composed: true }));
  }

  get view() { return this.#view; }
  set view(v: View) {
    if (v === this.#view) return;
    this.#view = v;
    this.#relayout(true);
  }

  get related() { return this.#related; }
  set related(on: boolean) {
    this.#related = on;
    this.#renderEdges();
  }

  get selected() { return this.#selected; }

  /** The ids of the open cards. Setting it replaces the set and fits the view. */
  get expanded(): string[] { return [...this.#expanded]; }
  set expanded(ids: string[]) {
    const t = this.#tree;
    if (!t) return;
    this.#expanded = new Set([t.root, ...ids.filter(id => t.nodes.has(id))]);
    this.#relayout(true);
  }

  /** The deepest level below the root that is open throughout (0 when only the root shows). */
  get expandedDepth(): number {
    const t = this.#tree;
    if (!t) return 0;
    const d0 = t.nodes.get(t.root)!.depth;
    const max = Math.max(0, ...t.order.map(id => t.nodes.get(id)!.depth - d0));
    let depth = 0;
    for (let d = 1; d <= max; d++) {
      const need = [...expandToDepth(t, d)].filter(id => !t.nodes.get(id)!.collection);
      if (need.every(id => this.#expanded.has(id))) depth = d; else break;
    }
    return depth;
  }

  /** Names for the three kinds of line in the legend: tree edges, second parents and related links. */
  set legend(names: [string, string, string]) {
    this.#shadow.querySelectorAll('.legend b').forEach((b, i) => { b.textContent = names[i]; });
  }

  /** Selects a node without expanding anything. Does not fire `select`. */
  select(id: string | null) {
    this.#selected = id;
    this.#els.forEach((el, k) => el.classList.toggle('sel', k === id));
    this.#renderEdges();
    this.#applyLit();
  }

  /** Expands the ancestors of `id`, selects it and scrolls it into view. Leaves focus if `id` is outside it. Does not fire `select`. */
  async reveal(id: string) {
    this.#unfocusFor(id);
    const t = this.#tree;
    if (!t?.nodes.has(id)) return;
    for (let p = t.nodes.get(id)!.parent; p; p = t.nodes.get(p)!.parent) this.#expanded.add(p);
    this.select(id);
    this.#fireExpand();
    await this.#relayout(false);
    this.#centerOn(id);
  }

  /**
   * Shows where `id` sits: only the path from the scheme down to it is expanded, and its own
   * narrower concepts if it has any. Selects it and fits the view. Does not fire `select`.
   */
  async showPosition(id: string) {
    this.#unfocusFor(id);
    const t = this.#tree;
    if (!t?.nodes.has(id)) return;
    this.#expanded = new Set([t.root]);
    for (let p = t.nodes.get(id)!.parent; p; p = t.nodes.get(p)!.parent) this.#expanded.add(p);
    if (t.nodes.get(id)!.kids.length) this.#expanded.add(id);
    this.select(id);
    this.#fireExpand();
    await this.#relayout(true);
  }

  expandAll() {
    if (!this.#tree) return;
    this.#expanded = expandAll(this.#tree);
    this.#fireExpand();
    this.#relayout(true);
  }

  collapseAll() {
    if (!this.#tree) return;
    this.#expanded = new Set([this.#tree.root]);
    this.#fireExpand();
    this.#relayout(true);
  }

  /** Expands the tree down to `depth` levels below the root (top concepts are depth 1) and fits the view. */
  expandToDepth(depth: number) {
    if (!this.#tree) return;
    this.#expanded = new Set([this.#tree.root, ...expandToDepth(this.#tree, depth)]);
    this.#fireExpand();
    this.#relayout(true);
  }

  toggle(id: string) {
    const n = this.#tree?.nodes.get(id);
    if (!n?.kids.length || n.collection) return;
    if (this.#expanded.has(id)) this.#expanded.delete(id); else this.#expanded.add(id);
    this.#fireExpand();
    this.#relayout(false);
  }

  fit() { this.#fit(); }

  get filter() { return this.#query; }
  set filter(q: string) {
    if (q === this.#query) return;
    this.#query = q;
    this.#computeHits();
    this.#applyFilter();
  }

  /** Whether the filter also searches skos:definition. */
  get filterDefinitions() { return this.#definitions; }
  set filterDefinitions(on: boolean) {
    this.#definitions = on;
    this.#computeHits();
    this.#applyFilter();
  }

  /** Concepts matching the filter, in tree order. Empty when there is no filter. */
  get filterMatches(): string[] {
    return this.#hits && this.#tree ? this.#tree.order.filter(id => this.#hits!.has(id)) : [];
  }

  /** Collapses everything except the paths to the filter's matches, then fits the view. */
  expandToMatches() {
    if (!this.#tree || !this.#hits?.size) return;
    const t = this.#tree;
    this.#expanded = new Set([t.root]);
    for (const id of this.#hits.keys())
      for (let p = t.nodes.get(id)!.parent; p; p = t.nodes.get(p)!.parent) this.#expanded.add(p);
    this.#fireExpand();
    this.#relayout(true);
  }

  /** Reveals and selects the next (or previous, with -1) match. Returns its id. Fires `select`. */
  async nextMatch(step: 1 | -1 = 1): Promise<string | null> {
    const m = this.filterMatches;
    if (!m.length) return null;
    this.#matchIndex = (this.#matchIndex + step + m.length) % m.length;
    const id = m[this.#matchIndex];
    await this.reveal(id);
    this.dispatchEvent(new CustomEvent('select', { detail: { id }, bubbles: true, composed: true }));
    return id;
  }

  /** The current view, expansion state and related-link setting as a standalone SVG document. */
  toSVG(opts: Omit<SvgOptions, 'measure'> = {}): string {
    if (!this.#tree || !this.#layout) return '';
    return renderSVG(this.#tree, this.#layout, { showRelated: this.#related, measure: canvasMeasure, ...opts });
  }

  // ---------- DOM ----------

  /** Draws `t` from scratch with `selected` selected. */
  #show(t: Tree | undefined, selected: string | null) {
    cancelAnimationFrame(this.#raf);
    this.#tree = t;
    this.#expanded = t ? defaultExpanded(t) : new Set();
    this.#selected = selected;
    this.#hover = null;
    this.#cur.clear();
    this.#layout = undefined;
    this.#edges = [];
    this.#search = undefined;
    this.#labelWidths.clear();
    this.#placed = false;
    this.#buildNodes();
    this.#computeHits();
    this.#relayout(true);
  }

  /** Leaves focus when `id` is in the whole tree but not in the subtree drawn. */
  #unfocusFor(id: string) {
    if (this.#focused && !this.#tree?.nodes.has(id) && this.#full?.nodes.has(id)) this.focusOn(null);
  }

  #fireExpand() {
    this.dispatchEvent(new CustomEvent('expand', { detail: { ids: [...this.#expanded] }, bubbles: true, composed: true }));
  }

  #buildNodes() {
    this.#nodes.replaceChildren();
    this.#under.replaceChildren();
    this.#over.replaceChildren();
    this.#els.clear();
    this.#paths.clear();
    const t = this.#tree, full = this.#full;
    if (!t || !full) return;
    const d0 = t.nodes.get(t.root)!.depth;
    // With more top concepts than branch colours, a card below the top level names its branch.
    const manyTops = !this.#focused && full.nodes.get(full.root)!.kids.length > BRANCH_COLOURS;
    const branchLabel = (id: string): string | undefined => {
      if (!manyTops) return undefined;
      let top = id, p = conceptParent(full, id);
      while (p && p !== full.root) { top = p; p = conceptParent(full, p); }
      return p && top !== id ? full.nodes.get(top)!.label : undefined;
    };
    const frag = document.createDocumentFragment();
    for (const id of t.order) {
      const n = t.nodes.get(id)!, c = n.concept;
      const isRoot = id === t.root, depth = n.depth - d0, array = !!n.collection;
      const el = document.createElement('div');
      el.className = 'node' + (isRoot ? ' root' : '') + (depth === 1 ? ' top' : '') + (n.unlabelled ? ' nolabel' : '')
        + (array ? ' array' : '') + (c?.deprecated ? ' deprecated' : '');
      el.dataset.id = id;
      el.tabIndex = -1;
      el.setAttribute('role', array ? 'group' : 'treeitem');
      el.setAttribute('aria-label', n.label);
      el.style.setProperty('--branch', n.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${n.branch % BRANCH_COLOURS})`);
      el.style.setProperty('--tint', `${Math.min(4 + depth * 3, 16)}%`);
      if (array) {
        el.innerHTML = `<div class="card" title="${esc(n.label)}"><div class="txt"><div class="ln"><div class="lbl">${esc(n.label)}</div></div></div></div>`;
      } else {
        const branch = branchLabel(id);
        if (branch) el.dataset.branchLabel = branch;
        const sub = [branch, n.sub, n.note].filter(Boolean).join(' · ');
        const def = firstSentence(c?.definition);
        const primary = conceptParent(full, id);
        const others = c ? c.broader.filter(b => b !== primary && full.nodes.has(b)) : [];
        const after =
          (c?.external ? `<span class="ext" title="Defined in ${esc(c.external)}">${esc(c.external)}</span>` : '') +
          (others.length ? `<span class="pill" title="Also under: ${esc(others.map(b => full.nodes.get(b)!.label).join(', '))}">+${others.length} broader</span>` : '');
        el.innerHTML =
          `<div class="card" title="${esc(n.label + (def ? `\n${def}` : ''))}"><span class="dot${kindClass(c?.kind)}"></span>` +
          `<div class="txt"><div class="ln"><div class="lbl">${esc(n.label)}</div>${after}${n.note ? `<span class="rnote">${esc(n.note)}</span>` : ''}</div><div class="sub">${esc(sub)}</div></div>` +
          (n.missing?.length ? `<span class="warn" title="Missing: ${esc(n.missing.join(', '))}">${n.missing.length}</span>` : '') +
          '<span class="hits" hidden></span>' +
          (n.kids.length ? `<button class="kids" tabindex="-1"><span class="plus">+${n.kids.length}</span><span class="minus" aria-hidden="true">−</span></button>` : '') +
          (n.kids.length && !isRoot ? `<button class="focus" tabindex="-1" title="Focus on this concept" aria-label="Focus on this concept">${FOCUS_ICON}</button>` : '') +
          '</div>' + (n.rows?.length ? rowsHtml(n.rows) : '');
      }
      frag.appendChild(el);
      this.#els.set(id, el);
    }
    this.#nodes.appendChild(frag);
    this.select(this.#selected);
  }

  #bindNodes() {
    const nodeOf = (e: Event) => (e.target as Element).closest<HTMLElement>('.node');
    this.#nodes.addEventListener('click', e => {
      const el = nodeOf(e);
      if (!el || this.#dragged) return;
      const id = el.dataset.id!;
      const target = e.target as Element;
      const go = target.closest<HTMLElement>('[data-go]')?.dataset.go;
      if (target.closest('.kids')) this.toggle(id);
      else if (target.closest('.focus')) this.focusOn(id);
      else if (go) void this.#go(go);
      else if (this.#tree?.nodes.get(id)?.collection) {
        // An array is not selectable: a click on its frame falls through to the concept holding it.
        const p = conceptParent(this.#tree, id);
        if (p) this.#userSelect(p);
      }
      else this.#userSelect(id);
    });
    this.#nodes.addEventListener('dblclick', e => {
      const el = nodeOf(e);
      if (!el || (e.target as Element).closest('.kids, .focus, [data-go]')) return;
      const id = el.dataset.id!, n = this.#tree?.nodes.get(id);
      if (n && n.kids.length && !n.collection && id !== this.#tree!.root) { e.preventDefault(); this.focusOn(id); }
    });
    this.#nodes.addEventListener('keydown', e => {
      const el = nodeOf(e);
      if (!el) return;
      if (e.key === 'Enter') { e.preventDefault(); this.#userSelect(el.dataset.id!); }
      if (e.key === ' ') { e.preventDefault(); this.toggle(el.dataset.id!); }
    });
    this.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.#focused) { e.preventDefault(); this.focusOn(null); }
    });
    this.#nodes.addEventListener('pointerover', e => {
      const id = this.#focusable(nodeOf(e)?.dataset.id ?? null);
      if (id !== this.#hover) { this.#hover = id; this.#renderEdges(); this.#applyLit(); }
    });
    this.#nodes.addEventListener('pointerleave', () => { this.#hover = null; this.#renderEdges(); this.#applyLit(); });
  }

  /** `id` when it can be the centre of a neighbour highlight: a concept, not the root or an array. */
  #focusable(id: string | null): string | null {
    const t = this.#tree;
    if (!t || !id || id === t.root) return null;
    return t.nodes.get(id)?.collection ? null : id;
  }

  #labelWidth(id: string): number {
    let w = this.#labelWidths.get(id);
    if (w === undefined) {
      const n = this.#tree!.nodes.get(id)!;
      w = n.unlabelled ? canvasMeasure(n.label, TEXT['2xs'], 400, true) : canvasMeasure(n.label, TEXT.sm, 400, false);
      this.#labelWidths.set(id, w);
    }
    return w;
  }

  /**
   * Follows a term named in a card row. A term in the tree is revealed and selected; any other,
   * such as a property, is only announced with `select`, for the host to show.
   */
  async #go(id: string) {
    if (this.#full?.nodes.has(id)) await this.reveal(id);
    this.dispatchEvent(new CustomEvent('select', { detail: { id }, bubbles: true, composed: true }));
  }

  #userSelect(id: string) {
    this.select(id);
    this.dispatchEvent(new CustomEvent('select', { detail: { id }, bubbles: true, composed: true }));
  }

  // ---------- layout and animation ----------

  async #relayout(fit: boolean) {
    const t = this.#tree;
    if (!t) { this.#layout = undefined; this.#edges = []; this.#drawMinimap(); return; }
    const my = ++this.#ticket;
    const r = this.#stage.getBoundingClientRect();
    const aspect = r.width && r.height ? r.width / r.height : 1.6;
    const l = await layout(this.#view, t, this.#expanded, { aspect });
    if (my !== this.#ticket || t !== this.#tree) return;
    this.#layout = l;
    this.#edges = buildEdges(t, l);
    this.#animate();
    this.#applyFilter();
    if (fit) this.#fit();
  }

  // ---------- filter ----------

  #computeHits() {
    const t = this.#tree;
    this.#matchIndex = -1;
    this.#keep = new Set();
    if (!t || !this.#query.trim()) { this.#hits = null; return; }
    this.#search ??= new ConceptSearch(t);
    this.#hits = new Map(this.#search.search(this.#query, { definitions: this.#definitions }).map(h => [h.id, h]));
    for (const id of this.#hits.keys())
      for (let n: string | null = id; n && !this.#keep.has(n); n = t.nodes.get(n)!.parent) this.#keep.add(n);
    this.dispatchEvent(new CustomEvent('filter', { detail: { query: this.#query, count: this.#hits.size } }));
  }

  #applyFilter() {
    const t = this.#tree, l = this.#layout;
    if (!t) return;
    const active = this.#hits !== null;
    // Matches hidden inside a collapsed concept are counted on the nearest visible ancestor.
    const hidden = new Map<string, number>();
    if (active && l)
      for (const id of this.#hits!.keys())
        if (!l.visible.has(id)) { const r = rep(t, l.visible, id); hidden.set(r, (hidden.get(r) ?? 0) + 1); }
    for (const [id, el] of this.#els) {
      const hit = this.#hits?.get(id);
      el.classList.toggle('hit', !!hit);
      el.classList.toggle('dim', active && !this.#keep.has(id));
      const badge = el.querySelector<HTMLElement>('.hits');
      if (badge) {
        const n = hidden.get(id) ?? 0;
        badge.hidden = !n;
        badge.textContent = String(n);
        badge.title = `${n} matching concept${n === 1 ? '' : 's'} inside`;
      }
      const lbl = el.querySelector<HTMLElement>('.lbl')!;
      const label = t.nodes.get(id)!.label;
      const ranges = hit ? highlightRanges(label, hit.labelTerms) : [];
      const key = ranges.join(';');
      if (lbl.dataset.marks !== key) {
        lbl.dataset.marks = key;
        let html = '', at = 0;
        for (const [a, b] of ranges) { html += esc(label.slice(at, a)) + `<mark>${esc(label.slice(a, b))}</mark>`; at = b; }
        lbl.innerHTML = html + esc(label.slice(at));
      }
    }
    this.#renderEdges();
    this.#applyLit();
  }

  // ---------- neighbour highlight ----------

  /** The concepts linked to `id` in the tree drawn: its broader (through arrays), narrower, second broader and related concepts. */
  #neighbours(id: string): Set<string> {
    const t = this.#tree!, out = new Set<string>();
    const p = conceptParent(t, id);
    if (p && p !== t.root) out.add(p);
    for (const k of narrowerOf(t, id)) out.add(k);
    for (const [b, n] of t.poly) { if (b === id) out.add(n); else if (n === id) out.add(b); }
    for (const [a, b] of t.related) { if (a === id) out.add(b); else if (b === id) out.add(a); }
    return out;
  }

  /**
   * Lights the card in focus (hovered, else selected) and its neighbours; every other card fades,
   * except the containers holding a lit card in the nested view. A collapsed neighbour lights the
   * card standing for it.
   */
  #applyLit() {
    const t = this.#tree, l = this.#layout;
    if (!t || !l) return;
    const focus = this.#hover ?? this.#focusable(this.#selected);
    const lit = new Set<string>();
    if (focus) {
      lit.add(focus);
      for (const id of this.#neighbours(focus)) {
        const r = rep(t, l.visible, id);
        if (r !== focus && !isAncestor(t, r, focus)) lit.add(r);
      }
    }
    const keep = new Set<string>();
    if (focus && l.view === 'nested')
      for (const id of lit) for (let p = t.nodes.get(id)!.parent; p; p = t.nodes.get(p)!.parent) keep.add(p);
    for (const [id, el] of this.#els) {
      el.classList.toggle('lit', lit.has(id));
      el.classList.toggle('far', !!focus && !lit.has(id) && !keep.has(id));
    }
  }

  #animate() {
    const t = this.#tree!, l = this.#layout!;
    cancelAnimationFrame(this.#raf);
    const from = new Map<string, Anim>(), to = new Map<string, Anim>();
    for (const id of t.order) {
      const el = this.#els.get(id)!;
      const n = t.nodes.get(id)!, array = !!n.collection;
      const shown = l.visible.has(id);
      const box = l.boxes.get(shown ? id : rep(t, l.visible, id))!;
      const target: Anim = shown
        ? { x: box.x, y: box.y, w: box.w, h: box.h, o: 1 }
        : { x: box.x, y: box.y, w: Math.min(box.w, W), h: Math.min(box.h, H), o: 0 };
      let start = this.#cur.get(id);
      if (!start) start = { ...target };
      else if (start.o < .05 && shown) {
        const p = this.#cur.get(n.parent!) ?? target;
        start = { x: p.x, y: p.y, w: W, h: Math.min(target.h, H), o: 0 };
      }
      from.set(id, start);
      to.set(id, target);
      el.classList.toggle('ghost', !shown);
      el.style.visibility = '';
      el.tabIndex = shown && !array ? 0 : -1;
      const shape = shown ? l.boxes.get(id)!.shape : undefined;
      el.classList.toggle('box', shape === 'box');
      el.classList.toggle('row', shape === 'row');
      el.classList.toggle('group', shape === 'group');
      // Card rows are laid out by the nested view only; the other views draw every card one row high.
      el.classList.toggle('carded', shown && l.view === 'nested' && n.rows !== undefined);
      const open = this.#expanded.has(id) || array, kids = n.kids.length;
      el.classList.toggle('open', open);
      // A collapsed card with narrower concepts is drawn as a stack; rows and containers are not.
      el.classList.toggle('stacked', shown && !open && kids > 0 && shape === 'card');
      if (kids && !array) {
        el.setAttribute('aria-expanded', String(open));
        const b = el.querySelector<HTMLElement>('.kids')!;
        b.title = open ? 'Hide narrower concepts' : `Show ${kids} narrower concept${kids === 1 ? '' : 's'}`;
        b.setAttribute('aria-label', b.title);
      }
    }
    const D = reduceMotion() ? 0 : 200, t0 = performance.now();
    const step = (now: number) => {
      const p = D ? Math.min(1, (now - t0) / D) : 1, k = 1 - Math.pow(1 - p, 3);
      for (const id of t.order) {
        const a = from.get(id)!, b = to.get(id)!;
        const v = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: a.w + (b.w - a.w) * k, h: a.h + (b.h - a.h) * k, o: a.o + (b.o - a.o) * k };
        this.#cur.set(id, v);
        const el = this.#els.get(id)!;
        el.style.transform = `translate(${v.x}px,${v.y}px)`;
        el.style.width = `${v.w}px`;
        el.style.height = `${v.h}px`;
        el.style.opacity = String(v.o);
      }
      this.#renderEdges();
      if (p < 1) this.#raf = requestAnimationFrame(step);
      else {
        for (const id of t.order) if (!l.visible.has(id)) this.#els.get(id)!.style.visibility = 'hidden';
        this.#drawMinimap();
      }
    };
    // Paint the first frame now, so positions are set even where animation frames are paused (hidden tabs).
    step(t0);
  }

  #renderEdges() {
    const l = this.#layout;
    if (!l) return;
    const focus = this.#hover ?? this.#focusable(this.#selected);
    const hot = (e: Edge) => !!focus && (e.src.includes(focus) || e.a === focus || e.b === focus);
    // While filtering, tree edges on a path to a match stay; links stay when one end matches.
    const hits = this.#hits, keep = this.#keep;
    const faded = (e: Edge) => !!hits && (e.type === 'tree'
      ? !(keep.has(e.a) && keep.has(e.b))
      : !(hits.has(e.src[0]) || hits.has(e.src[1])));
    this.#over.classList.toggle('dim', !!focus);
    const boxes = new Map<string, Box>();
    for (const [id, b] of l.boxes) {
      const box = { ...b, ...this.#cur.get(id) };
      // Links attach where a row's label ends, not at the edge of its slot.
      if (b.shape === 'row') box.w = Math.min(box.w, rowAnchorWidth(this.#tree!, l, id, this.#labelWidth(id)));
      boxes.set(id, box);
    }
    const used = new Set<string>();
    for (const e of this.#edges) {
      const h = hot(e);
      if (e.type === 'rel' && !this.#related && !h) continue;
      // A link redrawn to a collapsed ancestor only shows while one of its concepts is in focus.
      if (e.indirect && !h) continue;
      if (!boxes.has(e.a) || !boxes.has(e.b)) continue;
      let p = this.#paths.get(e.key);
      if (!p) {
        p = document.createElementNS(SVG_NS, 'path');
        this.#paths.set(e.key, p);
        (e.type === 'tree' ? this.#under : this.#over).appendChild(p);
      }
      p.setAttribute('d', edgePath(e, boxes, l.view, l.kinds));
      p.setAttribute('class', `e-${e.type}${h ? ' e-hot' : faded(e) ? ' e-dim' : ''}`);
      used.add(e.key);
    }
    for (const [k, p] of this.#paths) if (!used.has(k)) { p.remove(); this.#paths.delete(k); }
  }

  // ---------- minimap ----------

  /** Draws the visible cards as marks once there are more than `MINIMAP_AT`; containers as outlines. */
  #drawMinimap() {
    const l = this.#layout, mm = this.#minimap;
    if (!l || l.visible.size <= MINIMAP_AT) { mm.toggleAttribute('hidden', true); return; }
    mm.toggleAttribute('hidden', false);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, fill = '', outline = '';
    for (const id of l.visible) {
      const b = l.boxes.get(id)!;
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
      const d = `M${b.x},${b.y}h${b.w}v${b.h}h${-b.w}z`;
      if (b.shape === 'box' || b.shape === 'group') outline += d; else fill += d;
    }
    const m = 8;
    mm.setAttribute('viewBox', `${x0 - m} ${y0 - m} ${x1 - x0 + 2 * m} ${y1 - y0 + 2 * m}`);
    this.#mmFill.setAttribute('d', fill);
    this.#mmOutline.setAttribute('d', outline);
    this.#drawFrame();
  }

  /** The window's rectangle on the minimap, in world coordinates. */
  #drawFrame() {
    if (this.#minimap.hasAttribute('hidden')) return;
    const { w, h } = this.#lastSize, { x, y, k } = this.#vt;
    this.#mmFrame.setAttribute('x', String(-x / k));
    this.#mmFrame.setAttribute('y', String(-y / k));
    this.#mmFrame.setAttribute('width', String(w / k));
    this.#mmFrame.setAttribute('height', String(h / k));
  }

  #bindMinimap() {
    const mm = this.#minimap;
    let down = false;
    const panTo = (e: PointerEvent) => {
      const ctm = mm.getScreenCTM();
      if (!ctm) return;
      const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
      const r = this.#stage.getBoundingClientRect(), k = this.#vt.k;
      this.#vt = { k, x: r.width / 2 - pt.x * k, y: r.height / 2 - pt.y * k };
      this.#applyView(false);
    };
    mm.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      down = true;
      mm.setPointerCapture(e.pointerId);
      panTo(e);
    });
    mm.addEventListener('pointermove', e => { if (down) panTo(e); });
    const end = () => { down = false; };
    mm.addEventListener('pointerup', end);
    mm.addEventListener('pointercancel', end);
  }

  // ---------- viewport ----------

  #applyView(ease: boolean) {
    const { x, y, k } = this.#vt;
    this.#world.classList.toggle('ease', ease && !reduceMotion());
    // Snap the translation to device pixels so borders and edges at rest land on the pixel grid.
    const dpr = window.devicePixelRatio || 1;
    this.#world.style.transform = `translate(${Math.round(x * dpr) / dpr}px,${Math.round(y * dpr) / dpr}px) scale(${k})`;
    // A compositor layer keeps panning and zooming smooth but is rasterised once and stretched,
    // so it is held only while the view is moving; dropping it makes the browser re-rasterise sharp.
    this.#world.style.willChange = 'transform';
    clearTimeout(this.#settleTimer);
    this.#settleTimer = window.setTimeout(() => { this.#world.style.willChange = ''; }, ease ? 500 : 150);
    this.#stage.style.backgroundSize = `${20 * k}px ${20 * k}px`;
    this.#stage.style.backgroundPosition = `${x}px ${y}px`;
    this.#zlvl.value = `${Math.round(k * 100)}%`;
    this.#drawFrame();
  }

  #fit() {
    const l = this.#layout;
    const r = this.#stage.getBoundingClientRect();
    if (!l || !r.width || !r.height) { this.#pendingFit = true; return; }
    this.#pendingFit = false;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of l.visible) {
      const b = l.boxes.get(id)!;
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    }
    const m = 32;
    const k = Math.max(.15, Math.min(1.1, (r.width - 2 * m) / (x1 - x0), (r.height - 2 * m) / (y1 - y0)));
    this.#vt = { k, x: (r.width - (x1 - x0) * k) / 2 - x0 * k, y: Math.max(m, (r.height - (y1 - y0) * k) / 2) - y0 * k };
    if (this.#placed) { this.#applyView(true); return; }
    // New cards are placed at once: easing from the last tree's view would draw them at that
    // view's scale first and then move them, on every load. Reading the computed transform makes
    // the browser take this one as the start of any transition, as when the first resize
    // observation fits again before the first paint.
    this.#applyView(false);
    void getComputedStyle(this.#world).transform;
    this.#placed = true;
  }

  #centerOn(id: string) {
    const b = this.#layout?.boxes.get(id);
    if (!b) return;
    const r = this.#stage.getBoundingClientRect();
    const k = Math.max(this.#vt.k, .8);
    this.#vt = { k, x: r.width / 2 - (b.x + b.w / 2) * k, y: r.height / 3 - (b.y + H / 2) * k };
    this.#applyView(true);
  }

  #zoomAt(mx: number, my: number, f: number, ease: boolean) {
    const { x, y, k } = this.#vt;
    const k2 = Math.min(2.5, Math.max(.15, k * f));
    this.#vt = { k: k2, x: mx - (mx - x) * (k2 / k), y: my - (my - y) * (k2 / k) };
    this.#applyView(ease);
  }

  #zoomCenter(f: number) {
    const r = this.#stage.getBoundingClientRect();
    this.#zoomAt(r.width / 2, r.height / 2, f, true);
  }

  #onResize() {
    const r = this.#stage.getBoundingClientRect();
    if (Math.abs(r.width - this.#lastSize.w) < 2 && Math.abs(r.height - this.#lastSize.h) < 2) return;
    const first = !this.#lastSize.w;
    this.#lastSize = { w: r.width, h: r.height };
    if (this.#pendingFit || first) { this.#relayout(true); return; }
    clearTimeout(this.#resizeTimer);
    // The nested view packs to the viewport's shape, so it is redone after a resize settles.
    this.#resizeTimer = window.setTimeout(() => { if (this.#view === 'nested') this.#relayout(true); else this.#drawFrame(); }, 200);
  }

  #bindPointer() {
    const s = this.#stage;
    s.addEventListener('wheel', e => {
      e.preventDefault();
      const r = s.getBoundingClientRect();
      this.#zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0015)), false);
    }, { passive: false });
    s.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      this.#drag = { x: e.clientX, y: e.clientY, vx: this.#vt.x, vy: this.#vt.y, id: e.pointerId, on: false };
      this.#dragged = false;
    });
    s.addEventListener('pointermove', e => {
      const d = this.#drag;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.on && Math.hypot(dx, dy) > 4) {
        // Capture only once the pointer has moved, so a plain click still reaches the node under it.
        d.on = true;
        this.#dragged = true;
        s.setPointerCapture(d.id);
        s.classList.add('panning');
      }
      if (d.on) { this.#vt = { ...this.#vt, x: d.vx + dx, y: d.vy + dy }; this.#applyView(false); }
    });
    const end = () => {
      if (!this.#drag) return;
      s.classList.remove('panning');
      this.#drag = null;
      setTimeout(() => { this.#dragged = false; }, 0);
    };
    s.addEventListener('pointerup', end);
    s.addEventListener('pointercancel', end);
  }
}

if (!customElements.get('wrybill-canvas')) customElements.define('wrybill-canvas', WrybillCanvas);

declare global {
  interface HTMLElementTagNameMap { 'wrybill-canvas': WrybillCanvas }
}

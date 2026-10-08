import {
  ConceptSearch, compact, pickLiterals, showValue, triplesAbout, triplesReferring, turtleFor, valuesOf,
  type RdfTerm, type ShownValue, type Tree, type ViewResult, type Vocab,
} from '@wrybill/core';
import '@wrybill/canvas';
import {
  conceptHref, html, renderConceptPage, renderListResults, type ConceptSection, type ListColumn, type ListRow,
} from '@wrybill/render';
import { exportViews, importViews, loadViews, deleteView, type SavedView } from './views.ts';

/** What the list and concept pages draw from: the scheme currently loaded in the app. */
export interface Dataset {
  vocab: Vocab;
  tree: Tree;
  view?: ViewResult;
  viewName?: string;
  lang: string;
}

const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const SHOWN_ELSEWHERE = new Set([RDF_TYPE, ...['prefLabel', 'definition', 'broader', 'narrower', 'related', 'inScheme', 'topConceptOf'].map(k => SKOS + k)]);
const STRUCTURAL_REFS = new Set(['broader', 'narrower', 'related', 'inScheme', 'topConceptOf', 'hasTopConcept'].map(k => SKOS + k));

const key = (vocab: Vocab, p: string) => compact(p, vocab.prefixes) ?? p;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Values to show for a property: literals in the preferred language (else all), plus every IRI. */
function shown(d: Dataset, subject: string, property: string): ShownValue[] {
  const terms = valuesOf(d.vocab, subject, property);
  const keep = new Set(pickLiterals(terms, d.lang));
  return terms.filter(t => t.termType !== 'Literal' || keep.has(t.value)).map(t => showValue(t, d.vocab));
}

const noData = (el: HTMLElement) => {
  el.innerHTML = String(html`<div class="doc"><p class="empty">No scheme loaded</p><a class="btn" href="/" data-nav>Open canvas</a></div>`);
};

// ---------- list ----------

const listState = { q: '', sort: 'tree' as 'tree' | 'label' | 'notation', start: 0 };
const PAGE = 50;
const searches = new WeakMap<Tree, ConceptSearch>();

function listColumns(d: Dataset): { columns: ListColumn[]; cell: (id: string) => ShownValue[][] } {
  const props = d.view ? d.view.card : [SKOS + 'definition'];
  const columns: ListColumn[] = [
    { key: 'broader', label: 'Broader' },
    ...props.map(p => ({ key: p, label: key(d.vocab, p), title: p })),
  ];
  const cell = (id: string): ShownValue[][] => {
    const n = d.tree.nodes.get(id)!;
    const broader = n.concept!.broader.filter(b => d.tree.nodes.has(b)).sort((a, b) => (a === n.parent ? -1 : b === n.parent ? 1 : 0));
    return [broader.map(b => showValue({ termType: 'NamedNode', value: b } as RdfTerm, d.vocab)), ...props.map(p => shown(d, id, p))];
  };
  return { columns, cell };
}

function renderList(el: HTMLElement, d: Dataset) {
  const results = el.querySelector<HTMLElement>('#list-results')!;
  let ids = d.tree.order.filter(id => id !== d.tree.root);
  if (listState.q.trim()) {
    let s = searches.get(d.tree);
    if (!s) searches.set(d.tree, (s = new ConceptSearch(d.tree)));
    const hits = new Set(s.search(listState.q).map(h => h.id));
    ids = ids.filter(id => hits.has(id));
  }
  const node = (id: string) => d.tree.nodes.get(id)!;
  if (listState.sort === 'label') ids = [...ids].sort((a, b) => collator.compare(node(a).label, node(b).label));
  if (listState.sort === 'notation') ids = [...ids].sort((a, b) => collator.compare(node(a).concept?.notation ?? '￿', node(b).concept?.notation ?? '￿') || collator.compare(node(a).label, node(b).label));
  if (listState.start >= ids.length) listState.start = Math.max(0, ids.length - PAGE - ((ids.length - PAGE) % PAGE));
  const { columns, cell } = listColumns(d);
  const rows: ListRow[] = ids.slice(listState.start, listState.start + PAGE).map(id => {
    const n = node(id);
    return { id, label: n.label, unlabelled: n.unlabelled, sub: n.sub, cells: cell(id), missing: n.missing ?? [] };
  });
  results.innerHTML = String(renderListResults({ columns, rows, total: ids.length, start: listState.start, showMissing: !!d.view?.required.length }));
}

export function showList(el: HTMLElement, d: Dataset | undefined) {
  if (!d) return noData(el);
  const root = d.tree.nodes.get(d.tree.root)!;
  el.innerHTML = String(html`
    <div class="doc">
      <header class="doc-head">
        <div class="eyebrow">Concepts</div>
        <h1 class="${root.unlabelled ? 'iri' : ''}">${root.label}</h1>
        <div class="meta">${d.tree.order.length - 1} concepts${d.viewName ? ` · ${d.viewName}` : ''}</div>
      </header>
      <div class="list-tools">
        <input type="search" id="list-q" placeholder="Filter" aria-label="Filter concepts" autocomplete="off" value="${listState.q}">
        <select id="list-sort" aria-label="Order">
          <option value="tree"${listState.sort === 'tree' && html` selected`}>Hierarchy order</option>
          <option value="label"${listState.sort === 'label' && html` selected`}>Label</option>
          <option value="notation"${listState.sort === 'notation' && html` selected`}>Notation</option>
        </select>
      </div>
      <div id="list-results"></div>
    </div>`);
  const q = el.querySelector<HTMLInputElement>('#list-q')!;
  let t = 0;
  q.addEventListener('input', () => { clearTimeout(t); t = window.setTimeout(() => { listState.q = q.value; listState.start = 0; renderList(el, d); }, 120); });
  el.querySelector<HTMLSelectElement>('#list-sort')!.addEventListener('change', e => { listState.sort = (e.target as HTMLSelectElement).value as typeof listState.sort; listState.start = 0; renderList(el, d); });
  el.querySelector('#list-results')!.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-page]');
    if (!b || b.disabled) return;
    listState.start = Math.max(0, listState.start + Number(b.dataset.page) * PAGE);
    renderList(el, d);
    el.querySelector('.list')?.scrollIntoView({ block: 'start' });
  });
  renderList(el, d);
}

// ---------- concept ----------

export function showConcept(el: HTMLElement, d: Dataset | undefined, iri: string) {
  if (!d) return noData(el);
  const n = d.tree.nodes.get(iri);
  const c = d.vocab.concepts.get(iri);
  if (!n || !c) {
    el.innerHTML = String(html`<div class="doc"><p class="empty">Not in this scheme</p><div class="iri-line">${iri}</div><a class="btn" href="/list" data-nav>Open list</a></div>`);
    return;
  }
  const concept = (id: string) => showValue({ termType: 'NamedNode', value: id } as RdfTerm, d.vocab);
  const root = d.tree.nodes.get(d.tree.root)!;
  const path: ShownValue[] = [{ kind: 'concept', id: root.id, text: root.label, unlabelled: root.unlabelled }];
  const ancestors: string[] = [];
  for (let p = n.parent; p && p !== d.tree.root; p = d.tree.nodes.get(p)!.parent) ancestors.unshift(p);
  path.push(...ancestors.map(concept));

  const types = valuesOf(d.vocab, iri, RDF_TYPE).map(t => key(d.vocab, t.value));
  const sections: ConceptSection[] = [];
  const rel = (label: string, ids: string[]) => ({ key: label, values: ids.filter(i => d.tree.nodes.has(i)).map(concept) });
  sections.push({ title: 'Relations', rows: [rel('broader', c.broader), rel('narrower', c.narrower), rel('related', c.related)].filter(r => r.values.length) });

  // The view's detail properties, or, with no view, every property not shown elsewhere.
  const props = d.view
    ? d.view.details.filter(p => !SHOWN_ELSEWHERE.has(p))
    : [...new Set(triplesAbout(d.vocab, iri).map(q => q.predicate.value))].filter(p => !SHOWN_ELSEWHERE.has(p)).sort();
  sections.push({ title: 'Properties', rows: props.map(p => ({ key: key(d.vocab, p), title: p, values: d.view ? shown(d, iri, p) : valuesOf(d.vocab, iri, p).map(t => showValue(t, d.vocab)) })).filter(r => r.values.length) });

  const refs = new Map<string, string[]>();
  for (const q of triplesReferring(d.vocab, iri)) {
    if (STRUCTURAL_REFS.has(q.predicate.value) || q.subject.termType !== 'NamedNode' || q.subject.value === iri) continue;
    refs.set(q.predicate.value, [...new Set([...(refs.get(q.predicate.value) ?? []), q.subject.value])]);
  }
  sections.push({ title: 'Referred to by', rows: [...refs].map(([p, ids]) => ({ key: key(d.vocab, p), title: p, values: ids.map(concept) })) });

  el.innerHTML = String(renderConceptPage({
    id: iri, label: c.label, unlabelled: !!c.unlabelled,
    eyebrow: types.length ? types.join(' · ') : 'skos:Concept',
    path, definition: c.definition, missing: n.missing ?? [], sections, turtle: turtleFor(d.vocab, iri),
  }));
  const slot = el.querySelector<HTMLElement>('[data-context-canvas]')!;
  const canvas = document.createElement('wrybill-canvas');
  canvas.setAttribute('view', 'nested');
  slot.appendChild(canvas);
  canvas.tree = d.tree;
  canvas.showPosition(iri);
  canvas.addEventListener('select', e => {
    const id = (e as CustomEvent<{ id: string }>).detail.id;
    if (id !== iri) slot.dispatchEvent(new CustomEvent('navigate', { bubbles: true, detail: { path: id === d.tree.root ? '/list' : conceptHref(id) } }));
  });
}

// ---------- saved views ----------

export interface ViewsPageHooks {
  openCanvas(v: SavedView): void;
  openList(v: SavedView): void;
  edit(v: SavedView): void;
  /** The scheme's label if the app knows it, for views saved without one. */
  schemeLabel(v: SavedView): string | undefined;
}

export function showViews(el: HTMLElement, hooks: ViewsPageHooks, message?: string) {
  const views = loadViews().sort((a, b) => a.name.localeCompare(b.name));
  el.innerHTML = String(html`
    <div class="doc">
      <header class="doc-head">
        <div class="eyebrow">Saved in this browser</div>
        <h1>Views</h1>
        <div class="meta">${views.length} view${views.length === 1 ? '' : 's'}</div>
      </header>
      <div class="list-tools">
        <button class="btn" type="button" data-act="export"${!views.length && html` disabled`} title="Download every saved view as a JSON file">Export</button>
        <button class="btn" type="button" data-act="import" title="Add views from an exported file">Import…</button>
        <input type="file" accept=".json,application/json" hidden data-import>
        ${message && html`<span class="b-msg" role="status">${message}</span>`}
      </div>
      ${views.length ? html`<table class="list">
        <thead><tr><th>View</th><th>Scheme</th><th>Endpoint</th><th>Saved</th><th></th></tr></thead>
        <tbody>${views.map(v => html`<tr>
          <td class="name">${v.name}</td>
          ${(() => { const label = v.schemeLabel ?? hooks.schemeLabel(v); return html`<td class="${label ? '' : 'iri'}" title="${v.scheme}">${label ?? v.scheme}</td>`; })()}
          <td class="iri">${v.endpoint}</td>
          <td class="num">${new Date(v.saved).toLocaleDateString()}</td>
          <td class="acts">
            <button class="link" type="button" data-act="canvas" data-id="${v.id}">Canvas</button>
            <button class="link" type="button" data-act="list" data-id="${v.id}">List</button>
            <button class="link" type="button" data-act="edit" data-id="${v.id}">Edit</button>
            <button class="link danger" type="button" data-act="delete" data-id="${v.id}">Delete</button>
          </td>
        </tr>`)}</tbody>
      </table>` : html`<p class="empty">No saved views</p>`}
    </div>`);
  const input = el.querySelector<HTMLInputElement>('[data-import]')!;
  el.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>('[data-act]');
    if (!b) return;
    const v = views.find(x => x.id === b.dataset.id);
    switch (b.dataset.act) {
      case 'export': {
        const blob = new Blob([JSON.stringify(exportViews(), null, 2)], { type: 'application/json' });
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'wrybill-views.json' });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        break;
      }
      case 'import': input.click(); break;
      case 'canvas': if (v) hooks.openCanvas(v); break;
      case 'list': if (v) hooks.openList(v); break;
      case 'edit': if (v) hooks.edit(v); break;
      case 'delete': if (v) { deleteView(v.id); showViews(el, hooks, 'Deleted'); } break;
    }
  };
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    let msg: string;
    try { const n = importViews(JSON.parse(await f.text())); msg = `Imported ${n}`; } catch (e) { msg = (e as Error).message; }
    showViews(el, hooks, msg);
  };
}

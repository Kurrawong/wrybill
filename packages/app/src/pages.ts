import {
  ConceptSearch, EndpointRunner, SparqlError, compact, exportView, prefixesFor, pickLiterals, showValue, table, toTurtle, triplesAbout, triplesReferring, valuesOf,
  wellKnownPrefixes, type Quad, type RdfTerm, type ShownValue, type Tree, type ViewResult, type Vocab,
} from '@wrybill/core';
import '@wrybill/canvas';
import {
  html, renderListResults, renderResourcePage, resourceHref, type ListColumn, type ListRow, type ResourceSection,
} from '@wrybill/render';
import { labelsFor } from './labels.ts';
import { SKOS, noteUnlabelled, term, RDFS_RESOURCE } from './terms.ts';
import { RADIUS, SPACE, TEXT } from '@wrybill/style';
import { currentPalette } from './palette.ts';
import { exportViews, importViews, loadViews, deleteView, type SavedView } from './views.ts';

/** What the list and concept pages draw from: the scheme currently loaded in the app. */
export interface Dataset {
  vocab: Vocab;
  tree: Tree;
  view?: ViewResult;
  viewName?: string;
  lang: string;
}

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

const key = (vocab: Vocab, p: string) => compact(p, vocab.prefixes) ?? p;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Values to show for a property: literals in the preferred language (else all), plus every IRI. */
function shown(d: Dataset, subject: string, property: string): ShownValue[] {
  const terms = valuesOf(d.vocab, subject, property);
  const keep = new Set(pickLiterals(terms, d.lang));
  return terms.filter(t => t.termType !== 'Literal' || keep.has(t.value)).map(t => showValue(t, d.vocab));
}

const noData = (el: HTMLElement) => {
  el.innerHTML = String(html`<div class="doc"><p class="empty">Nothing loaded</p><a class="btn" href="/open" data-nav>Open data</a></div>`);
};

// ---------- list ----------

const listState = { q: '', sort: 'tree' as 'tree' | 'label' | 'notation', start: 0 };
const PAGE = 50;
const searches = new WeakMap<Tree, ConceptSearch>();

function listColumns(d: Dataset): { columns: ListColumn[]; cell: (id: string) => ShownValue[][] } {
  const props = d.view ? d.view.card : [SKOS + 'definition'];
  const columns: ListColumn[] = [
    { key: 'broader', label: term(SKOS + 'broader') },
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

// ---------- resource ----------

const LABEL_PROPS = new Set(['prefLabel', 'altLabel', 'hiddenLabel'].map(k => SKOS + k).concat([
  'http://www.w3.org/2000/01/rdf-schema#label', 'http://purl.org/dc/terms/title', 'https://schema.org/name']));
const RELATION_PROPS = ['broader', 'narrower', 'related'].map(k => SKOS + k);
const DEFINITION_PROPS = [SKOS + 'definition', 'http://purl.org/dc/terms/description', 'https://schema.org/description'];

export interface ResourceSource {
  /** The SPARQL endpoint to describe from; without one, the loaded Turtle is used. */
  endpoint?: string;
}

const described = new Map<string, Promise<{ quads: Quad[]; referrers: { s: string; p: string }[] }>>();

/** The default view of a resource: DESCRIBE, plus what refers to it, cached for the session. */
function describe(endpoint: string, iri: string) {
  const key = `${endpoint} ${iri}`;
  let p = described.get(key);
  if (!p) {
    const runner = new EndpointRunner(endpoint);
    const arg = { tables: [table('resource', [iri])] };
    p = Promise.all([
      runner.construct('wrybill-describe', arg),
      runner.select('wrybill-referrers', { ...arg, limits: { 1: 200 } }),
    ]).then(([quads, rows]) => ({
      quads,
      referrers: rows.filter(r => r.s && r.p).map(r => ({ s: r.s!.value, p: r.p!.value })),
    }));
    p.catch(() => described.delete(key));
    described.set(key, p);
  }
  return p;
}

let resourceTicket = 0;
let resourceEndpoint: string | undefined;

/** One resource: what the source says about it, grouped, with labels from the label cache. */
export async function showResource(el: HTMLElement, d: Dataset | undefined, iri: string, src: ResourceSource) {
  const my = ++resourceTicket;
  resourceEndpoint = src.endpoint;
  if (!d && !src.endpoint) return noData(el);
  el.innerHTML = String(html`<div class="doc"><p class="empty">Loading…</p></div>`);

  let quads: Quad[];
  let referrers: { s: string; p: string }[];
  try {
    if (src.endpoint) ({ quads, referrers } = await describe(src.endpoint, iri));
    else {
      quads = triplesAbout(d!.vocab, iri);
      referrers = triplesReferring(d!.vocab, iri).filter(q => q.subject.termType === 'NamedNode').map(q => ({ s: q.subject.value, p: q.predicate.value }));
    }
  } catch (e) {
    if (my !== resourceTicket) return;
    el.innerHTML = String(html`<div class="doc"><p class="empty">${e instanceof SparqlError ? e.message : String(e)}</p></div>`);
    return;
  }
  const lang = d?.lang ?? 'en';
  const about = quads.filter(q => q.subject.value === iri);
  const vocab = d?.vocab ?? emptyVocab(quads);
  const iris = [iri, ...about.map(q => q.predicate.value), ...about.filter(q => q.object.termType === 'NamedNode').map(q => q.object.value),
    ...referrers.flatMap(r => [r.s, r.p])];
  // The page is drawn at once with the labels the data holds, then again when the label cache answers.
  drawResource(el, d, iri, quads, referrers, new Map());
  const labels = await labelsFor(src.endpoint, iris.filter(i => !vocab.concepts.has(i)), lang);
  if (my !== resourceTicket) return;
  for (const i of new Set(iris)) {
    const c = vocab.concepts.get(i);
    if (c ? c.unlabelled : !labels.has(i)) noteUnlabelled(i, 'resource page');
  }
  if (labels.size) drawResource(el, d, iri, quads, referrers, labels);
}

function drawResource(el: HTMLElement, d: Dataset | undefined, iri: string, quads: Quad[], referrers: { s: string; p: string }[], labels: Map<string, string>) {
  const lang = d?.lang ?? 'en';
  const about = quads.filter(q => q.subject.value === iri);
  const vocab = d?.vocab ?? emptyVocab(quads);
  const src = { endpoint: resourceEndpoint };

  const show = (t: RdfTerm) => showValue(t, vocab, labels);
  const named = (id: string) => show({ termType: 'NamedNode', value: id } as RdfTerm);
  const keyOf = (p: string) => labels.get(p) ?? key(vocab, p);
  const values = (p: string) => about.filter(q => q.predicate.value === p).map(q => show(q.object));
  const props = [...new Set(about.map(q => q.predicate.value))];
  const row = (p: string) => ({ key: keyOf(p), title: p, values: values(p) });

  const n = d?.tree.nodes.get(iri);
  const c = vocab.concepts.get(iri);
  const ownLabel = c && !c.unlabelled ? c.label : n && !n.unlabelled ? n.label : labels.get(iri);
  const path: ShownValue[] = [];
  if (n && d) {
    const root = d.tree.nodes.get(d.tree.root)!;
    if (iri !== root.id) path.push({ kind: 'concept', id: root.id, text: root.label, unlabelled: root.unlabelled });
    const ancestors: string[] = [];
    for (let p = n.parent; p && p !== d.tree.root; p = d.tree.nodes.get(p)!.parent) ancestors.unshift(p);
    path.push(...ancestors.map(named));
  }
  const definition = DEFINITION_PROPS.map(p => pickLiterals(about.filter(q => q.predicate.value === p).map(q => q.object), lang)[0]).find(Boolean);
  const types = about.filter(q => q.predicate.value === RDF_TYPE).map(q => named(q.object.value).text);

  const refs = new Map<string, string[]>();
  for (const r of referrers) if (r.s !== iri) refs.set(r.p, [...new Set([...(refs.get(r.p) ?? []), r.s])]);

  const sections: ResourceSection[] = [
    { title: 'Labels', rows: props.filter(p => LABEL_PROPS.has(p)).map(row) },
    { title: 'Relations', rows: RELATION_PROPS.filter(p => props.includes(p)).map(row) },
    { title: 'Properties', rows: props.filter(p => !LABEL_PROPS.has(p) && !RELATION_PROPS.includes(p) && p !== RDF_TYPE && !DEFINITION_PROPS.includes(p)).sort((a, b) => keyOf(a).localeCompare(keyOf(b))).map(row) },
    { title: 'Referred to by', rows: [...refs].map(([p, ids]) => ({ key: keyOf(p), title: p, values: ids.map(named) })) },
  ];
  el.innerHTML = String(renderResourcePage({
    id: iri, label: ownLabel ?? iri, unlabelled: !ownLabel,
    eyebrow: types.length ? types.join(' · ') : term(RDFS_RESOURCE),
    path, definition, missing: n?.missing ?? [], context: !!n,
    actions: d && iri === d.tree.root ? [{ href: '/list', label: 'List concepts' }] : [],
    sections, turtle: toTurtle(quads, vocab.prefixes),
    source: src.endpoint ? `DESCRIBE · ${src.endpoint}` : 'Loaded Turtle',
  }));
  const slot = el.querySelector<HTMLElement>('[data-context-canvas]');
  if (!slot || !d) return;
  const canvas = document.createElement('wrybill-canvas');
  canvas.setAttribute('view', 'nested');
  slot.appendChild(canvas);
  canvas.tree = d.tree;
  canvas.showPosition(iri);
  canvas.addEventListener('select', e => {
    const id = (e as CustomEvent<{ id: string }>).detail.id;
    if (id !== iri) slot.dispatchEvent(new CustomEvent('navigate', { bubbles: true, detail: { path: resourceHref(id) } }));
  });
}

/** A vocabulary holding only prefixes, for showing values when no scheme is loaded. */
function emptyVocab(quads: Quad[]): Vocab {
  return { schemes: [], concepts: new Map(), prefixes: wellKnownPrefixes(), languages: [], quads };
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
      ${views.length ? html`<table class="table">
        <thead><tr><th>View</th><th>Scheme</th><th>Endpoint</th><th>Saved</th><th></th></tr></thead>
        <tbody>${views.map(v => html`<tr>
          <td class="name">${v.name}<details class="v-query"><summary>Query</summary><pre>${v.query}</pre></details></td>
          ${(() => { const label = v.schemeLabel ?? hooks.schemeLabel(v); return html`<td class="${label ? '' : 'iri'}" title="${v.scheme}">${label ?? v.scheme}</td>`; })()}
          <td class="iri">${v.endpoint}</td>
          <td class="num">${new Date(v.saved).toLocaleDateString()}</td>
          <td class="acts">
            <button class="link" type="button" data-act="canvas" data-id="${v.id}">Canvas</button>
            <button class="link" type="button" data-act="list" data-id="${v.id}">List</button>
            <button class="link" type="button" data-act="edit" data-id="${v.id}">Edit</button>
            <button class="link" type="button" data-act="turtle" data-id="${v.id}" title="Download the triples this view selects, as Turtle">Turtle</button>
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
      case 'turtle': if (v) void downloadTurtle(el, v); break;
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

/** Runs a view's CONSTRUCT form and downloads the result as Turtle. */
async function downloadTurtle(el: HTMLElement, v: SavedView) {
  const status = (msg: string) => {
    const s = el.querySelector('.list-tools .b-msg') ?? el.querySelector('.list-tools')!.appendChild(Object.assign(document.createElement('span'), { className: 'b-msg' }));
    s.setAttribute('role', 'status');
    s.textContent = msg;
  };
  status('Exporting…');
  let quads: Quad[];
  try {
    quads = await exportView(new EndpointRunner(v.endpoint), v.scheme, v.query, { onProgress: n => status(`Exporting… ${n}`) });
  } catch (e) {
    status(e instanceof SparqlError ? e.message : String(e));
    return;
  }
  const name = v.name.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'view';
  const blob = new Blob([toTurtle(quads, prefixesFor(v.scheme, quads)) + '\n'], { type: 'text/turtle' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${name}.ttl` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  status(`${quads.length} triples`);
}

// ---------- styles ----------

/**
 * Every token and primitive from @wrybill/style, in the light and the dark theme side by side,
 * with a small canvas in each. Labels are the token and class names, for anyone theming an embed.
 */
export function showStyles(el: HTMLElement, sample: Tree) {
  const column = (theme: 'light' | 'dark') => {
    const pal = currentPalette();
    const c = pal[theme];
    const { branches, ...colors } = c;
    const kebab = (s: string) => s.replace(/[A-Z]/g, ch => `-${ch.toLowerCase()}`);
    return html`
      <div class="specimen" data-theme="${theme}">
        <h2>${theme === 'light' ? 'Light' : 'Dark'}</h2>
        <section><div class="eyebrow">Colour</div>
          <div class="swatches">${Object.entries(colors).map(([k, v]) => html`
            <div class="swatch"><span style="${`background:${v}`}"></span><code>--wb-${kebab(k)}</code><code class="muted">${v}</code></div>`)}
          </div>
          <div class="swatches branches">${branches.map((v, i) => html`
            <div class="swatch"><span style="${`background:${v}`}"></span><code>--wb-b${i}</code></div>`)}
          </div>
        </section>
        <section><div class="eyebrow">Type</div>
          ${Object.entries(TEXT).reverse().map(([k, v]) => html`<div class="type-row"><code class="muted">--wb-text-${k} · ${v}px</code><span style="${`font-size:${v}px`}">Sedimentary rock</span></div>`)}
          <div class="type-row"><code class="muted">--wb-serif</code><span class="serif" style="font-size:20px;font-weight:600">Sedimentary rock</span></div>
          <div class="type-row"><code class="muted">--wb-mono</code><span class="mono">rt:sedimentary</span></div>
        </section>
        <section><div class="eyebrow">Space and corners</div>
          ${Object.entries(SPACE).sort((a, b) => a[1] - b[1]).map(([k, v]) => html`<div class="space-row"><code class="muted">--wb-space-${k}</code><i style="${`width:${v}px`}"></i></div>`)}
          <div class="radii">${Object.entries({ ...pal.radius, pill: RADIUS.pill }).map(([k, v]) => html`<div><span style="${`border-radius:${Math.min(v, 24)}px`}"></span><code class="muted">${k}</code></div>`)}</div>
        </section>
        <section><div class="eyebrow">Controls</div>
          <div class="demo">
            <button class="btn" type="button">.btn</button>
            <button class="btn primary" type="button">.btn.primary</button>
            <button class="btn" type="button" disabled>disabled</button>
            <button class="btn icon" type="button" aria-label="Next">↓</button>
            <button class="btn ghost" type="button">.btn.ghost</button>
            <button class="btn sm" type="button">.btn.sm</button>
            <button class="link" type="button">.link</button>
            <button class="link danger" type="button">.link.danger</button>
          </div>
          <div class="demo">
            <div class="seg" role="group" aria-label="Layout"><button aria-pressed="true">Nested</button><button aria-pressed="false">Compact</button><button aria-pressed="false">Layered</button></div>
          </div>
          <div class="tabs" role="tablist"><button role="tab" aria-selected="true">Turtle</button><button role="tab" aria-selected="false">SPARQL</button></div>
          <div class="demo">
            <input type="search" placeholder="Filter" aria-label="Filter">
            <select aria-label="Order"><option>Label</option><option>Notation</option></select>
            <label class="tog"><input type="checkbox" checked> Related</label>
          </div>
          <label class="field-stack"><span>.field-stack</span><input type="text" value="Provenance check"></label>
        </section>
        <section><div class="eyebrow">Labels and counts</div>
          <div class="chips">
            <a class="chip" href="#" style="--branch: var(--wb-b0)"><span class="dot"></span>.chip</a>
            <a class="chip" href="#" style="--branch: var(--wb-b2)"><span class="dot"></span>Sedimentary rock</a>
            <a class="chip iri" href="#">.chip.iri https://example.org/x</a>
          </div>
          <div class="demo">
            <span class="pill">12</span><span class="pill accent">3</span><span class="pill warn">2 missing</span>
            <span class="pill branch" style="--branch: var(--wb-b1)">+4</span><span class="tag">@en</span><span class="tag">xsd:date</span>
          </div>
          <div><div class="eyebrow">.eyebrow</div><div class="meta">.meta · 77 concepts</div><p class="empty">.empty</p></div>
        </section>
        <section><div class="eyebrow">Card and table</div>
          <div class="card">.card</div>
          <div class="demo"><span class="meta">Next match</span><kbd>Enter</kbd><span class="meta">Clear</span><kbd>Esc</kbd></div>
          <table class="table"><thead><tr><th>Concept</th><th>Broader</th></tr></thead>
            <tbody><tr><td>Granite</td><td>Plutonic rock</td></tr><tr><td>Basalt</td><td>Volcanic rock</td></tr></tbody></table>
        </section>
        <section><div class="eyebrow">Canvas</div><div class="ctx-canvas" data-specimen-canvas="${theme}"></div></section>
      </div>`;
  };
  el.innerHTML = String(html`
    <div class="doc wide">
      <header class="doc-head"><div class="eyebrow">@wrybill/style · ${currentPalette().name}</div><h1>Styles</h1></header>
      <div class="specimens">${column('light')}${column('dark')}</div>
    </div>`);
  for (const slot of el.querySelectorAll<HTMLElement>('[data-specimen-canvas]')) {
    const c = document.createElement('wrybill-canvas');
    c.setAttribute('theme', slot.dataset.specimenCanvas!);
    c.setAttribute('view', 'compact');
    slot.appendChild(c);
    c.tree = sample;
    c.collapseAll();
  }
}

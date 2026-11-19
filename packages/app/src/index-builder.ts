import { html } from '@wrybill/render';
import {
  CONFIG_BASE, DefinitionClient, SKOLEM, fieldNameFor, notEditable, readProfile, suggestField,
  type Breach, type ExportBundle, type FieldSuggestion, type NotEditable, type Quad, type ValueProfile, type Row, type Runner,
} from '@wrybill/core';
import { fieldEditor, readFieldEditor } from './index-editors.ts';
import { labelsFor } from './labels.ts';
import {
  DEFINITION_PREFIXES, FIELD_FLAGS, FIELD_TYPES, compactIri, expandIri, generatedDirectories, indexSlug, pathText,
  type Field, type IndexDefinition, type Shape, type Step,
} from './index-definition.ts';
import {
  bind, createIndex, definitionOf, exportConfig, fieldIri, importConfig, indexClass, newBuilder, putField, skipClass, specFrom, unbind,
  type Builder,
} from './index-builder-model.ts';

/**
 * The index builder (`/index-builder`): a text:shapes index definition built from the data. The
 * source's classes are cards in one column, each with its instance count and one instance;
 * expanding a card profiles its properties over a sample of its instances, and on a class that is
 * indexed each property can feed a field, with a field type suggested from the profile. The field
 * view lists the fields with the shapes and paths that feed them. The definition, with the Fuseki
 * configuration around it, is held in this browser and edited by the index-config library's
 * updates (index-builder-model.ts), run in a Web Worker so that the store's queries and the checks
 * stay off the main thread. Each redraw reads one snapshot of the store, taken after each change.
 * docs/index-builder.md in jena-lucene-demo is the design.
 */

export interface BuilderHooks {
  /** The current source's key, for its runner and labels; undefined with no source. */
  source: string | undefined;
  sourceName: string;
  runner: Runner | undefined;
  lang: string;
  /** The index-config library as an export bundle with updates (wrybill.json `indexBuilder.bundle`). */
  bundleUrl: string | undefined;
  /** Prefixes the source declares, for showing and typing IRIs. */
  prefixes: () => Record<string, string>;
  navigate: (path: string) => void;
}

const STORAGE_KEY = 'wrybill.index-builder';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
export const SAMPLE_SIZE = 1000;
const CLASS_LIMIT = 200;

interface ClassRow { iri: string; instances: number; example?: string }
interface Profile { sampled: number; props: ValueProfile[] }

let builder: Promise<Builder> | undefined;
let builderUrl: string | undefined;
let classes: { source: string; rows?: ClassRow[]; error?: string } | undefined;
const profiles = new Map<string, Profile | 'loading' | { error: string }>();
const labels = new Map<string, string>();
let breaches: Breach[] | undefined;
let showProblems = false;
let newOpen = false;
let status = '';
/** A form whose typed values the next redraw drops, after it was submitted: `form|shape|`. */
let dropForm: string | undefined;
/** The store as last read, and what is drawn from it; replaced after each change. */
interface Snapshot { quads: Quad[]; def?: IndexDefinition; extras: NotEditable[] }
let snap: Snapshot = { quads: [], extras: [] };
/** A change is running: the page shows Working… and takes no other edit until it ends. */
let busy = false;
/** The field whose editor is open in the field view. */
let editing: string | undefined;

function load(): { nt: string; prefixes: Record<string, string> } | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    return v && typeof v.nt === 'string' ? v : undefined;
  } catch { return undefined; }
}

async function save(b: Builder) {
  const nt = await b.store.dump();
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ nt, prefixes: b.prefixes })); } catch { /* storage full or blocked: the definition stays in this page */ }
}

async function refresh(b: Builder) {
  const quads = await b.store.quads();
  const def = definitionOf(quads);
  snap = { quads, def, extras: def ? notEditable(quads) : [] };
}

/**
 * The definition store in a Web Worker, where the browser has them; else in this thread. The
 * worker's URL is written here, in the app, so that Vite bundles the worker module.
 */
async function makeBuilder(bundle: ExportBundle): Promise<Builder> {
  const saved = load();
  if (typeof Worker === 'undefined') return newBuilder(bundle, saved);
  const worker = new Worker(new URL('../../core/src/indexconfig/definition-worker.ts', import.meta.url), { type: 'module' });
  try {
    return await newBuilder(bundle, saved, await DefinitionClient.create(worker, bundle, saved?.nt ?? ''));
  } catch (e) {
    worker.terminate();
    console.warn(`Index builder: no worker (${(e as Error).message}); the store runs in the page`);
    return newBuilder(bundle, saved);
  }
}

async function getBuilder(url: string): Promise<Builder> {
  if (!builder || builderUrl !== url) {
    builderUrl = url;
    builder = fetch(url, { cache: 'no-cache' }).then(r => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.json() as Promise<ExportBundle>;
    }).then(makeBuilder).then(async b => { await refresh(b); return b; });
    builder.catch(() => { builder = undefined; });
  }
  return builder;
}

const params = () => new URLSearchParams(location.search);
const openClasses = () => new Set(params().getAll('open'));

function setParams(f: (p: URLSearchParams) => void) {
  const u = new URL(location.href);
  f(u.searchParams);
  history.replaceState(null, '', u);
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : '–');
const TYPE_LABEL = Object.fromEntries(FIELD_TYPES);
const typeLabel = (t: string) => TYPE_LABEL[t] ?? t;

export async function showIndexBuilder(el: HTMLElement, hooks: BuilderHooks): Promise<void> {
  const alive = () => el.isConnected && location.pathname.replace(/\/+$/, '').endsWith('/index-builder');
  if (!hooks.bundleUrl) {
    el.innerHTML = String(html`<div class="doc ib"><header class="doc-head"><h1>Index configuration</h1></header><p class="empty">No index library</p></div>`);
    return;
  }
  el.innerHTML = String(html`<div class="doc ib"><header class="doc-head"><h1>Index configuration</h1></header><p class="empty">Loading…</p></div>`);
  let b: Builder;
  try { b = await getBuilder(hooks.bundleUrl); } catch (e) {
    el.innerHTML = String(html`<div class="doc ib"><header class="doc-head"><h1>Index configuration</h1></header><p class="empty">${(e as Error).message}</p></div>`);
    return;
  }
  if (!alive()) return;

  const prefixes = () => ({ ...DEFINITION_PREFIXES, ...hooks.prefixes(), ...b.prefixes });
  // An IRI relative to the configuration file, such as <#index>, is shown as the file writes it.
  const c = (iri: string) => (iri.startsWith(CONFIG_BASE) ? `<${iri.slice(CONFIG_BASE.length)}>` : iri.startsWith(SKOLEM) ? '[ ]' : compactIri(iri, prefixes()));
  /** The class of an analyzer node, such as text:EdgeNGramAnalyzer. */
  const analyzerClass = (node: string) => snap.quads.find(q => q.subject.value === node && q.predicate.value === RDF_TYPE)?.object.value;
  const label = (iri: string) => labels.get(iri) ?? c(iri);

  // Classes, once per source.
  if (hooks.source && hooks.runner && classes?.source !== hooks.source) {
    classes = { source: hooks.source };
    profiles.clear();
    const src = hooks.source;
    hooks.runner.select('wrybill-profile-classes', { limits: { 1: CLASS_LIMIT } }).then(rows => {
      if (classes?.source !== src) return;
      classes.rows = rows.map(r => ({ iri: r.class!.value, instances: Number(r.instances?.value ?? 0), example: r.example?.type === 'uri' ? r.example.value : undefined }));
      void fetchLabels(classes.rows.flatMap(r => [r.iri, ...(r.example ? [r.example] : [])]));
      draw();
    }, e => { if (classes?.source === src) { classes.error = (e as Error).message; draw(); } });
  }

  async function fetchLabels(iris: string[]) {
    const want = iris.filter(i => !labels.has(i));
    if (!want.length) return;
    const found = await labelsFor(hooks.source, want, hooks.lang).catch(() => new Map<string, string>());
    for (const [k, v] of found) labels.set(k, v);
    if (found.size && alive()) draw();
  }

  function profile(cls: string, property?: string) {
    const k = `${cls} ${property ?? ''}`;
    if (profiles.has(k) || !hooks.runner) return;
    profiles.set(k, 'loading');
    const tables = [{ vars: ['class'], rows: [{ class: { type: 'uri' as const, value: cls } }] }];
    if (property) tables.push({ vars: ['property'], rows: [{ property: { type: 'uri' as const, value: property } }] } as never);
    const src = hooks.source;
    hooks.runner.select(property ? 'wrybill-profile-next' : 'wrybill-profile-properties', { tables, limits: { 1: SAMPLE_SIZE } }).then((rows: Row[]) => {
      if (src !== hooks.source) return;
      const inst = classes?.rows?.find(r => r.iri === cls)?.instances ?? 0;
      const props = rows.map(readProfile);
      // For a second step the share is of the resources reached, the most any property was found on.
      const sampled = property ? Math.max(0, ...props.map(p => p.subjects)) : Math.min(inst, SAMPLE_SIZE);
      profiles.set(k, { sampled, props });
      void fetchLabels([...props.map(p => p.property), ...props.flatMap(p => p.samples.filter(s => /^https?:/.test(s)))]);
      draw();
    }, e => { profiles.set(k, { error: (e as Error).message }); draw(); });
  }

  /** Runs one change: Working… while it runs, then a new snapshot, saved, drawn and checked. */
  async function act(f: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    draw();
    try {
      await f();
      status = '';
    } catch (e) { status = (e as Error).message; }
    try { await refresh(b); await save(b); } catch (e) { status = (e as Error).message; }
    breaches = undefined;
    busy = false;
    draw();
  }

  let checking = false;
  /** The check queries, run in the worker; the bar says Checking… until they answer. */
  async function check() {
    if (breaches || checking || !snap.def) return;
    checking = true;
    const quads = snap.quads;
    const found = await b.store.check().catch(e => [{ check: 'check', rule: 'error', focus: '', detail: (e as Error).message }]);
    checking = false;
    // A change made while the checks ran is checked again.
    if (snap.quads !== quads) { void check(); return; }
    breaches = found;
    if (alive()) draw();
  }

  /** What the reader has typed or opened that a redraw would lose: text inputs and selects by form and name, open details, and focus. */
  function keep(): () => void {
    const id = (x: Element) => {
      const f = x.closest<HTMLElement>('form,[data-path]');
      return `${f?.dataset.form ?? ''}|${f?.dataset.shape ?? f?.dataset.path ?? ''}|${x.getAttribute('name') ?? x.getAttribute('data-field-for') ?? x.getAttribute('data-type-for') ?? ''}`;
    };
    const values = new Map<string, string>();
    for (const x of el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('form input:not([type=checkbox]):not([type=file]), select[data-field-for], select[data-type-for], form select')) if (!dropForm || !id(x).startsWith(dropForm)) values.set(id(x), x.value);
    dropForm = undefined;
    const open = new Set([...el.querySelectorAll('details[open]')].map(id));
    const focused = document.activeElement && el.contains(document.activeElement) ? id(document.activeElement) : undefined;
    return () => {
      for (const x of el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('form input:not([type=checkbox]):not([type=file]), select[data-field-for], select[data-type-for], form select')) {
        const v = values.get(id(x));
        if (v !== undefined && (!(x instanceof HTMLSelectElement) || [...x.options].some(o => o.value === v))) x.value = v;
        if (focused && id(x) === focused) x.focus();
      }
      for (const d of el.querySelectorAll<HTMLDetailsElement>('details')) if (open.has(id(d))) d.open = true;
      for (const s of el.querySelectorAll<HTMLSelectElement>('select[data-field-for]')) { const ts = s.closest('.ib-pfield')?.querySelector<HTMLSelectElement>('select[data-type-for]'); if (ts) ts.hidden = s.value !== ''; }
    };
  }

  function draw() {
    if (!alive()) return;
    const { def, extras } = snap;
    const view = params().get('view') === 'fields' ? 'fields' : 'classes';
    const restore = keep();
    el.innerHTML = String(html`<div class="doc ib${busy ? ' busy' : ''}" aria-busy="${busy}">
      <header class="doc-head ib-head">
        <h1>Index configuration</h1>
        <div class="seg" role="group" aria-label="View">
          <button type="button" data-view="classes" aria-pressed="${view === 'classes'}">Classes</button>
          <button type="button" data-view="fields" aria-pressed="${view === 'fields'}">Fields</button>
        </div>
      </header>
      ${bar(def)}
      ${indexPanel(def)}
      ${status && html`<p class="ib-status bad" role="status">${status}</p>`}
      ${view === 'fields' ? fieldView(def, extras) : classView(def, extras)}
    </div>`);
    restore();
    void check();
  }

  function bar(def: IndexDefinition | undefined) {
    const n = breaches?.length;
    return html`<div class="ib-bar">
      ${busy ? html`<span class="muted ib-checks" role="status">Working…</span>`
        : !def ? html`<span class="muted ib-checks"></span>`
        : breaches === undefined ? html`<span class="muted ib-checks">Checking…</span>`
        : n === 0 ? html`<span class="ib-checks good" title="${`${b.store.checks.length} check queries`}">✓ Checks pass</span>`
        : html`<button type="button" class="link ib-checks bad" data-problems aria-expanded="${showProblems}">${n} ${n === 1 ? 'problem' : 'problems'}</button>`}
      <span class="ib-actions">
        <button type="button" class="btn" data-download${!def && html` disabled`}>Download config.ttl</button>
        <label class="btn ib-upload">Upload<input type="file" accept=".ttl,text/turtle" data-upload hidden></label>
      </span>
      <span class="ib-source muted">${hooks.source ? hooks.sourceName : 'No data'} <a href="/open" data-nav>Data</a></span>
    </div>
    ${showProblems && n ? html`<ul class="ib-problems">${breaches!.map(x => html`<li><span class="mono">${x.rule}</span> ${x.focus && html`<span class="muted mono">${c(x.focus)}</span>`} ${x.detail}</li>`)}</ul>` : ''}`;
  }

  /** The index: its settings once it exists, the form for a new one before that or after New. Both fill the same box, so the cards below do not move. */
  function indexPanel(def: IndexDefinition | undefined) {
    if (def && !newOpen) {
      const one = (p: string) => snap.quads.find(q => q.predicate.value === p)?.object.value;
      const tdb = one('http://jena.apache.org/2016/tdb#location');
      // The service's own fuseki:name; its endpoints have names too.
      const svc = snap.quads.find(q => q.predicate.value === RDF_TYPE && q.object.value === 'http://jena.apache.org/fuseki#Service')?.subject.value;
      const service = snap.quads.find(q => q.subject.value === svc && q.predicate.value === 'http://jena.apache.org/fuseki#name')?.object.value;
      return html`<section class="ib-new ib-index-panel" aria-label="Index">
        <dl class="ib-settings">
          <div><dt>Name</dt><dd>${def.indexId ?? ''}</dd></div>
          <div><dt>IRI</dt><dd class="mono">${c(def.iri)}</dd></div>
          <div><dt title="text:directory">Lucene index</dt><dd class="mono">${def.directory === 'mem' ? 'In memory' : def.directory ?? ''}</dd></div>
          <div><dt title="tdb2:location">TDB2</dt><dd class="mono">${tdb ?? 'In memory'}</dd></div>
          <div><dt title="fuseki:name">Service</dt><dd class="mono">${service ? `/${service}` : ''}</dd></div>
        </dl>
        <div class="ix-actions"><button type="button" class="link" data-new>New index</button></div>
      </section>`;
    }
    return html`<form class="ib-new ix-form" data-form="new" novalidate>
      <div class="ix-row">
        <label class="ix-f"><span title="text:indexId; the IRI is urn:index: and the name">Name</span><input name="name" required autocomplete="off" spellcheck="false" placeholder="mining"></label>
      </div>
      <details class="ix-more"><summary>More</summary>
        <label class="ix-f"><span title="text:directory. Empty: on disk under the name. mem: in memory">Lucene index</span><input class="mono" name="directory" placeholder="${generatedDirectories('name').lucene.replace('/name/', '/<name>/')}" autocomplete="off" spellcheck="false"></label>
        <label class="ix-f"><span title="tdb2:location. Empty: on disk under the name. mem: an in-memory dataset">TDB2</span><input class="mono" name="tdb" placeholder="${generatedDirectories('name').tdb.replace('/name/', '/<name>/')}" autocomplete="off" spellcheck="false"></label>
        <label class="ix-f"><span title="fuseki:name. Empty: the name">Service</span><input class="mono" name="service" autocomplete="off" spellcheck="false"></label>
      </details>
      <div class="ix-actions"><button class="btn" type="submit">Create</button>${def && html`<button type="button" class="link" data-cancel-new>Cancel</button>`}</div>
    </form>`;
  }

  function shapeFor(def: IndexDefinition | undefined, cls: string): Shape | undefined {
    return def?.shapes.find(s => s.targetClasses.includes(cls));
  }

  function notEditableTag(owner: string, extras: NotEditable[]) {
    const mine = extras.filter(x => x.owner === owner);
    return mine.length > 0 && html`<span class="tag ib-ne" title="${mine.map(x => c(x.predicate)).join(', ')}">not editable here</span>`;
  }

  function classView(def: IndexDefinition | undefined, extras: NotEditable[]) {
    if (!hooks.source) return html`<p class="empty">No data. <a href="/open" data-nav>Open data</a></p>`;
    if (classes?.error) return html`<p class="empty">${classes.error}</p>`;
    if (!classes?.rows) return html`<p class="empty">Loading…</p>`;
    // Shapes for classes the source does not have stay visible, so they can be skipped.
    const rows: ClassRow[] = [...classes.rows];
    for (const s of def?.shapes ?? []) for (const t of s.targetClasses) if (!rows.some(r => r.iri === t)) rows.push({ iri: t, instances: 0 });
    if (!rows.length) return html`<p class="empty">No classes</p>`;
    const open = openClasses();
    return html`<div class="ib-cards">${rows.map(r => card(r, def, open.has(r.iri), extras))}</div>`;
  }

  function card(r: ClassRow, def: IndexDefinition | undefined, expanded: boolean, extras: NotEditable[]) {
    const shape = shapeFor(def, r.iri);
    if (expanded) profile(r.iri);
    const bound = shape?.occurrences.length ?? 0;
    return html`<article class="ib-card${shape ? ' indexed' : ''}" data-class="${r.iri}">
      <header class="ib-card-head">
        <button type="button" class="ib-expand" data-toggle="${r.iri}" aria-expanded="${expanded}" aria-label="${expanded ? 'Collapse' : 'Expand'}">${expanded ? '▾' : '▸'}</button>
        <div class="ib-title">
          <span class="ib-label">${label(r.iri)}</span>
          <span class="mono muted ib-iri" title="${r.iri}">${c(r.iri)}</span>
        </div>
        <span class="ib-count" title="Instances">${r.instances.toLocaleString()}</span>
        ${def && html`<div class="seg ib-choice" role="group" aria-label="${`Index ${label(r.iri)}`}">
          <button type="button" data-index="${r.iri}" aria-pressed="${!!shape}">Index</button>
          <button type="button" data-skip="${r.iri}" aria-pressed="${!shape}">Skip</button>
        </div>`}
      </header>
      <div class="ib-meta">
        ${r.example && html`<span class="ib-eg"><span class="muted">e.g.</span> <a href="${`/resource?iri=${encodeURIComponent(r.example)}`}" data-nav>${label(r.example)}</a></span>`}
        ${shape && bound > 0 && html`<span class="tag">${bound} ${bound === 1 ? 'field' : 'fields'}</span>`}
        ${shape && notEditableTag(shape.iri, extras)}
      </div>
      ${expanded && cardBody(r, def, shape)}
    </article>`;
  }

  function cardBody(r: ClassRow, def: IndexDefinition | undefined, shape: Shape | undefined) {
    const p = profiles.get(`${r.iri} `);
    if (!p || p === 'loading') return html`<p class="empty ib-body">Profiling…</p>`;
    if ('error' in p) return html`<p class="empty ib-body">${p.error}</p>`;
    const paths = (shape?.occurrences ?? []).filter(o => !(o.path.length === 1 && !o.path[0].inverse) || !p.props.some(x => x.property === o.path[0].iri));
    return html`<div class="ib-body">
      <div class="ib-sub muted">Properties <span title="${`The first ${SAMPLE_SIZE.toLocaleString()} instances at most`}">of ${p.sampled.toLocaleString()} sampled</span></div>
      <ul class="ib-props">${p.props.map(x => propRow(r.iri, [{ iri: x.property, inverse: false }], x, p.sampled, def, shape))}</ul>
      ${shape && html`<div class="ib-paths">
        ${paths.length > 0 && html`<ul class="ib-props">${paths.map(o => html`<li class="ib-prop ib-path-row">
          <span class="mono">${pathText(o, c)}</span><span class="tag">${fieldName(def, o.field)}</span>
          <button type="button" class="link danger" data-unbind="${shape.iri}" data-field="${o.field}">Remove</button>
        </li>`)}</ul>`}
        ${pathForm(shape, def)}
      </div>`}
    </div>`;
  }

  function fieldName(def: IndexDefinition | undefined, iri: string) {
    return def?.fields.find(f => f.iri === iri)?.name || c(iri);
  }

  function propRow(cls: string, path: Step[], x: ValueProfile, sampled: number, def: IndexDefinition | undefined, shape: Shape | undefined): ReturnType<typeof html> {
    const key = path.map(s => s.iri).join(' ');
    const occ = shape?.occurrences.find(o => o.path.length === path.length && o.path.every((s, i) => s.iri === path[i].iri && !s.inverse));
    const sug = suggestField(x);
    const kind = x.iris + x.blanks > x.literals ? 'IRI' : x.datatypes.length ? x.datatypes.map(d => c(d)).join(', ') : 'literal';
    const stepOpen = path.length === 1 && params().getAll('step').includes(`${cls} ${x.property}`);
    if (stepOpen) profile(cls, x.property);
    const next = stepOpen ? profiles.get(`${cls} ${x.property}`) : undefined;
    const samples = x.samples.map(s => (s.startsWith('http') ? label(s) : s)).map(s => (s.length > 40 ? `${s.slice(0, 39)}…` : s));
    return html`<li class="ib-prop${occ ? ' bound' : ''}" data-path="${key}">
      <label class="ib-tick" title="${shape ? (occ ? 'Unbind' : 'Bind') : 'Index the class first'}"><input type="checkbox" aria-label="${`Index ${path.map(s => label(s.iri)).join(' / ')}`}" data-bind="${key}" data-cls="${cls}"${occ && html` checked`}${!shape && html` disabled`}></label>
      <div class="ib-pmain">
        <div class="ib-pname">${path.length > 1 && html`<span class="muted">${label(path[0].iri)} /</span> `}<span>${label(x.property)}</span> <span class="mono muted" title="${x.property}">${c(x.property)}</span></div>
        <div class="ib-pstats">
          <span class="ib-share" title="${`${x.subjects} of ${sampled}`}"><span class="ib-bar-fill" style="${`width:${Math.min(100, (100 * x.subjects) / Math.max(1, sampled))}%`}"></span></span>
          <span>${pct(x.subjects, sampled)}</span>
          <span class="muted">${kind} · ${x.distinct.toLocaleString()} distinct${x.literals > 0 && html` · ${Math.round(x.meanLength)} chars`}</span>
        </div>
        ${samples.length > 0 && html`<div class="ib-samples muted">${samples.join(' · ')}</div>`}
      </div>
      <div class="ib-pfield">
        ${occ ? html`<span class="tag">${fieldName(def, occ.field)}</span> <span class="muted">${typeLabel(def?.fields.find(f => f.iri === occ.field)?.type ?? '')}</span>`
          : shape && fieldPicker(key, sug, def)}
        ${path.length === 1 && x.iris + x.blanks > 0 && html`<button type="button" class="link ib-step" data-step="${`${cls} ${x.property}`}" aria-expanded="${stepOpen}" title="Properties of the values">${stepOpen ? 'Hide' : 'Next'} ›</button>`}
      </div>
      ${stepOpen && html`<div class="ib-next">${
        !next || next === 'loading' ? html`<p class="empty">Profiling…</p>`
        : 'error' in next ? html`<p class="empty">${next.error}</p>`
        : next.props.length ? html`<ul class="ib-props">${next.props.map(y => propRow(cls, [...path, { iri: y.property, inverse: false }], y, next.sampled, def, shape))}</ul>`
        : html`<p class="empty">None</p>`}</div>`}
    </li>`;
  }

  function fieldPicker(key: string, sug: FieldSuggestion, def: IndexDefinition | undefined) {
    const taken = def?.fields.map(f => f.name) ?? [];
    const name = fieldNameFor(key.split(' '), taken);
    const reason = `${sug.reason}${sug.facetable ? ' · facetable' : ''}${sug.sortable ? ' · sortable' : ''}${sug.multiValued ? ' · multi-valued' : ''}${sug.defaultSearch ? ' · default search' : ''}${sug.analyzer ? ' · edge n-grams' : ''}`;
    // A field another shape feeds from the same path is the default, so one field covers both classes.
    const same = def?.shapes.flatMap(s => s.occurrences).find(o => !o.self && o.path.every(s => !s.inverse) && o.path.map(s => s.iri).join(' ') === key)?.field;
    return html`<select class="ib-fsel" data-field-for="${key}" aria-label="Field">
        <option value="" data-name="${name}"${!same && html` selected`}>New: ${name}</option>
        ${(def?.fields ?? []).map(f => html`<option value="${f.iri}"${f.iri === same && html` selected`}>${f.name}</option>`)}
      </select>
      <select class="ib-tsel" data-type-for="${key}" aria-label="Type" title="${reason}"${!!same && html` hidden`}>
        ${FIELD_TYPES.map(([k, l]) => html`<option value="${k}"${k === sug.type && html` selected`}>${l}${k === sug.type ? `${sug.analyzer ? ' n-gram' : ''} ★` : ''}</option>`)}
      </select>`;
  }

  function pathForm(shape: Shape, def: IndexDefinition | undefined) {
    return html`<form class="ib-pathform" data-form="path" data-shape="${shape.iri}" novalidate>
      <input class="mono" name="path" placeholder="ex:site / rdfs:label" aria-label="Path" autocomplete="off" spellcheck="false" required>
      <input class="mono" name="field" placeholder="field" aria-label="Field name" list="ib-fields" autocomplete="off" spellcheck="false" required>
      <select name="type" aria-label="Type">${FIELD_TYPES.map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select>
      <datalist id="ib-fields">${(def?.fields ?? []).map(f => html`<option value="${f.name}">`)}</datalist>
      <button class="btn" type="submit">Add path</button>
    </form>`;
  }

  function fieldView(def: IndexDefinition | undefined, extras: NotEditable[]) {
    if (!def) return '';
    if (!def.fields.length) return html`<p class="empty">No fields</p>`;
    const fedBy = (f: Field) => def.shapes.flatMap(s => s.occurrences.filter(o => o.field === f.iri).map(o => ({ s, o })));
    return html`<ul class="ib-fields">${def.fields.map(f => {
      const locked = extras.some(x => x.owner === f.iri);
      const flags = FIELD_FLAGS.filter(([k, , d]) => (f.flags[k] ?? d) !== d || (k === 'facetable' && f.flags[k]));
      return html`<li class="ib-field" data-field-iri="${f.iri}">
      <div class="ib-fhead">
        <span class="ib-fname">${f.name}</span>
        <span class="mono muted" title="${f.iri}">${c(f.iri)}</span>
        <span class="muted">${typeLabel(f.type)}</span>
        ${flags.map(([k, l, d]) => html`<span class="tag" title="${`idx:${k}`}">${(f.flags[k] ?? d) ? l.toLowerCase() : `not ${l.toLowerCase()}`}</span>`)}
        ${f.analyzer && html`<span class="tag" title="idx:analyzer">${c(analyzerClass(f.analyzer) ?? f.analyzer)}</span>`}
        ${notEditableTag(f.iri, extras)}
        ${!locked && editing !== f.iri && html`<button type="button" class="link ib-edit" data-edit-field="${f.iri}">Edit</button>`}
      </div>
      ${editing === f.iri && html`<div class="ib-feditor">${fieldEditor(f, { compact: c, analyzerClass })}</div>`}
      <ul class="ib-fed">${fedBy(f).map(({ s, o }) => html`<li>
        <span>${s.targetClasses.map(t => label(t)).join(', ')}</span> <span class="muted">←</span> <span class="mono">${pathText(o, c)}</span>
        <button type="button" class="link danger" data-unbind="${s.iri}" data-field="${f.iri}">Remove</button>
      </li>`)}</ul>
    </li>`; })}</ul>`;
  }

  function stepsFrom(text: string): Step[] {
    return text.split('/').map(s => s.trim()).filter(Boolean).map(s => {
      const inverse = s.startsWith('^');
      const iri = expandIri(inverse ? s.slice(1) : s, prefixes()).replace(/^<|>$/g, '');
      return { iri, inverse };
    });
  }

  el.onclick = e => {
    const t = e.target as HTMLElement;
    const nav = t.closest<HTMLAnchorElement>('a[data-nav]');
    if (nav) { e.preventDefault(); hooks.navigate(nav.getAttribute('href')!); return; }
    const btn = t.closest<HTMLElement>('button');
    if (!btn) return;
    const d = btn.dataset;
    const def = snap.def;
    if (busy && !d.view && !d.toggle && !d.step && d.problems === undefined) return;
    if (d.view) { setParams(p => { if (d.view === 'fields') p.set('view', 'fields'); else p.delete('view'); }); draw(); }
    else if (d.toggle) {
      const iri = d.toggle;
      setParams(p => { const all = p.getAll('open'); p.delete('open'); for (const x of all.includes(iri) ? all.filter(x => x !== iri) : [...all, iri]) p.append('open', x); });
      draw();
    } else if (d.step) {
      const k = d.step;
      setParams(p => { const all = p.getAll('step'); p.delete('step'); for (const x of all.includes(k) ? all.filter(x => x !== k) : [...all, k]) p.append('step', x); });
      draw();
    } else if (d.index && def && !shapeFor(def, d.index)) {
      const cls = d.index;
      void act(() => indexClass(b, def.iri, cls)).then(() => { if (!openClasses().has(cls)) { setParams(p => p.append('open', cls)); draw(); } });
    } else if (d.skip && def) {
      const s = shapeFor(def, d.skip);
      if (s && (!s.occurrences.length || confirm(`Remove ${label(d.skip)} and its ${s.occurrences.length} ${s.occurrences.length === 1 ? 'binding' : 'bindings'}?`))) void act(() => skipClass(b, s.iri));
    } else if (d.unbind && d.field) void act(() => unbind(b, d.unbind!, d.field!));
    else if (d.download !== undefined) void exportConfig(b).then(text => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/turtle' }));
      a.download = 'config.ttl';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    else if (d.editField) { editing = d.editField; draw(); }
    else if (d.cancelField !== undefined || btn.hasAttribute('data-cancel-field')) { editing = undefined; draw(); } else if (d.problems !== undefined) { showProblems = !showProblems; draw(); }
    else if (d.new !== undefined) { newOpen = true; draw(); }
    else if (d.cancelNew !== undefined) { newOpen = false; draw(); }
  };

  el.onchange = e => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    const d = t.dataset;
    const def = snap.def;
    if (d.fieldFor !== undefined) {
      const tsel = t.closest('.ib-pfield')?.querySelector<HTMLSelectElement>('select[data-type-for]');
      if (tsel) tsel.hidden = t.value !== '';
      return;
    }
    if (busy || t.closest('form[data-form="field"]')) return;
    if (d.upload !== undefined && t instanceof HTMLInputElement && t.files?.[0]) {
      const file = t.files[0];
      if (def && !confirm('Replace the current index?')) return;
      void file.text().then(text => act(() => importConfig(b, text)));
    } else if (d.bind && def) {
      const shape = shapeFor(def, d.cls!);
      if (!shape) return;
      const path: Step[] = d.bind.split(' ').map(iri => ({ iri, inverse: false }));
      if (!(t as HTMLInputElement).checked) {
        const occ = shape.occurrences.find(o => o.path.length === path.length && o.path.every((s, i) => s.iri === path[i].iri));
        if (occ) void act(() => unbind(b, shape.iri, occ.field));
        return;
      }
      const row = t.closest('.ib-prop')!;
      const fsel = row.querySelector<HTMLSelectElement>(`select[data-field-for="${CSS.escape(d.bind)}"]`);
      const tsel = row.querySelector<HTMLSelectElement>(`select[data-type-for="${CSS.escape(d.bind)}"]`);
      const existing = fsel?.value;
      const name = fsel?.selectedOptions[0]?.dataset.name ?? fieldNameFor(path.map(s => s.iri), def.fields.map(f => f.name));
      const prof = profileOf(d.cls!, path);
      const sug = prof ? suggestField(prof) : { type: 'TextField' as const, reason: '' };
      const type = tsel?.value ?? sug.type;
      const spec = type === sug.type ? specFrom(name, sug) : { name, type, multiValued: sug.multiValued, storeLiteralMetadata: type === 'TemporalField' || undefined };
      void act(() => (existing ? bind(b, shape.iri, path, existing) : bind(b, shape.iri, path, fieldIri(name), spec)));
    }
  };

  function profileOf(cls: string, path: Step[]): ValueProfile | undefined {
    const p = profiles.get(path.length > 1 ? `${cls} ${path[0].iri}` : `${cls} `);
    return p && p !== 'loading' && !('error' in p) ? p.props.find(x => x.property === path[path.length - 1].iri) : undefined;
  }

  el.onsubmit = e => {
    e.preventDefault();
    if (busy) return;
    const form = e.target as HTMLFormElement;
    const fd = new FormData(form);
    const val = (k: string) => String(fd.get(k) ?? '').trim();
    if (form.dataset.form === 'new') {
      const name = val('name');
      if (!indexSlug(name)) { form.querySelector<HTMLInputElement>('[name=name]')?.focus(); return; }
      const tdb = val('tdb');
      newOpen = false;
      dropForm = 'new|';
      void act(() => createIndex(b, { name, directory: val('directory') || undefined, tdb: tdb === 'mem' ? '' : tdb || undefined, service: val('service') || undefined }));
    } else if (form.dataset.form === 'field' && editing) {
      const f = snap.def?.fields.find(x => x.iri === editing);
      if (!f) return;
      const fe = readFieldEditor(form, prefixes());
      if (!fe.name) return;
      editing = undefined;
      void act(() => putField(b, f.iri, {
        name: fe.name, type: fe.type, ...fe.differing,
        // A temporal field needs literal metadata; the fork refuses one without it.
        storeLiteralMetadata: fe.flags.storeLiteralMetadata || fe.type === 'TemporalField' || undefined,
        analyzer: fe.analyzer, queryAnalyzer: fe.queryAnalyzer, normalizer: fe.normalizer,
      }));
    } else if (form.dataset.form === 'path') {
      const def = snap.def;
      const path = stepsFrom(val('path'));
      const name = val('field');
      if (!def || !path.length || !name) return;
      const existing = def.fields.find(f => f.name === name);
      const type = val('type');
      dropForm = `path|${form.dataset.shape}|`;
      void act(() => bind(b, form.dataset.shape!, path, existing?.iri ?? fieldIri(name), existing ? undefined : { name, type, storeLiteralMetadata: type === 'TemporalField' || undefined }));
    }
  };

  draw();
}

/** For tests: forget the builder, the profiles and the labels. */
export function resetIndexBuilder() {
  builder = undefined; builderUrl = undefined; classes = undefined; profiles.clear(); labels.clear(); breaches = undefined; status = ''; newOpen = false;
  snap = { quads: [], extras: [] }; busy = false; editing = undefined;
}


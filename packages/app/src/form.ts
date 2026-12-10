import { noteCall, scoped } from './sparql-chip.ts';
import {
  DROPDOWN_MAX, FIXED_MAX, SparqlError, XSD, anchored, checkTerm, inputAttrs, compact, designProblem, emptyForm, fieldId, formReadArgs, formReadQuery,
  formWriteArgs, formWriteQuery, literals, optionSearch, patternProblem, profileScheme, readFormDesign, readFormRecord, sameTerm, substitute, table,
  toTerm, wellKnownPrefixes, type FieldKind, type FormDesign, type FormField, type FormGroup, type FormRecord, type GraphChoice, type OptionRow,
  type OptionsQuery, type Profile, type Row, type Runner, type Term,
} from '@wrybill/core';
import { html, nothing, render, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { unsafeHTML } from 'lit-html/directives/unsafe-html.js';
import { closeDesigner, designStatus, designerOpen, markedQuery, openDesigner, redrawDesigner, type DesignMark, type DesignerSpec } from './designer.ts';
import { labelsFor } from './labels.ts';
import { siteHref } from './base.ts';
import { kindOf, runnerFor } from './runner.ts';
import { highlightQuery } from './sparql-view.ts';
import { deleteView, loadViews, saveView, type SavedView } from './views.ts';

/**
 * The Form page: one record entered or edited with a form whose save runs one SPARQL update
 * (see @wrybill/core designs/form.ts). The same page has two modes. Use is the form as people
 * fill it in. Design opens the designer drawer beside the same form: selecting a field shows its
 * settings in the drawer, the form redraws as they change, and the SPARQL pane below shows the
 * write and read queries with the lines of the field under the pointer lit. Saving the design
 * closes the drawer and the form is in use again.
 *
 * `/form` lists the forms for the current source; `/form?id=…` opens one, `&record=…` on a record.
 */

export interface FormHooks {
  /** The source key (see runner.ts). */
  source: string;
  lang: string;
  /** Classes the source has instances of, for a new form. */
  classes(): { iri: string; instances: number }[];
  classLabel(iri: string): string | undefined;
  prefixes(): Record<string, string>;
  navigate(path: string): void;
}

type Sel = { kind: 'form' } | { kind: 'field'; id: string } | { kind: 'group'; id: string };

interface Ac { text: string; rows: OptionRow[]; open: boolean; active: number; busy?: boolean }

interface State {
  id: string;
  saved?: SavedView;
  /** The design shown: the saved one, or the one being designed. */
  design: FormDesign;
  /** Whether the design differs from the saved one. */
  dirty: boolean;
  sel: Sel;
  hover?: DesignMark;
  /** The record open, when one is being edited. */
  record?: string;
  loaded?: FormRecord;
  /** What each text-like input holds, per field: one string per input. */
  raw: Record<string, string[]>;
  /** Each choice field's chosen values. */
  chosen: Record<string, Term[]>;
  errors: Record<string, string>;
  ac: Record<string, Ac>;
  graph?: string;
  status?: { text: string; error?: boolean; href?: string };
  saving?: boolean;
  /** Labels of chosen IRIs and of options, by IRI. */
  labels: Map<string, string>;
  profile?: Profile | 'loading' | { error: string };
  showSparql: boolean;
  records?: { iri: string; modified?: string }[];
  /** Fixed options being read, by field id. */
  reading: Set<string>;
}

let st: State | undefined;
let hooksNow: FormHooks | undefined;
let elNow: HTMLElement | undefined;
/** Designs being made that have not been saved yet, by form id. */
const drafts = new Map<string, FormDesign>();

const formIri = (id: string) => `urn:wrybill:form:${id}`;
const uuid = () => crypto.randomUUID();
const local = (iri: string) => iri.replace(/.*[/#:]/, '') || iri;
/** "streetAddress" → "Street address". */
const humane = (s: string) => {
  const w = s.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

export const formsFor = (source: string) => loadViews().filter(v => v.kind === 'form' && v.endpoint === source).sort((a, b) => a.name.localeCompare(b.name));

function redraw() {
  if (elNow && hooksNow) draw(elNow, hooksNow);
  if (designerOpen() && st) redrawDesigner();
}

// ---------- entry ----------

export function showForm(page: HTMLElement, h: FormHooks, params: URLSearchParams) {
  // The other pages write the page element's HTML; this one renders with lit into its own child.
  let el = page.querySelector<HTMLElement>(':scope > .form-root');
  if (!el) {
    page.innerHTML = '';
    el = Object.assign(document.createElement('div'), { className: 'form-root' });
    page.append(el);
  }
  elNow = el;
  hooksNow = h;
  const id = params.get('id');
  if (!id) { if (designerOpen()) closeDesigner(); st = undefined; drawIndex(el, h); return; }
  const record = params.get('record') ?? undefined;
  if (!st || st.id !== id) {
    const saved = loadViews().find(v => v.id === id && v.kind === 'form');
    const design = drafts.get(id) ?? (saved ? readFormDesign(saved.query) : undefined);
    if (!design) { st = undefined; render(html`<div class="doc"><p class="empty">No such form. <a href="/form" data-nav>Forms</a></p></div>`, el); return; }
    st = blank(id, saved, design, !saved || drafts.has(id));
    void loadRecords();
  }
  if (record !== st.record) openRecord(record);
  if (params.get('design') === '1' && !designerOpen()) openFormDesigner();
  draw(el, h);
}

function blank(id: string, saved: SavedView | undefined, design: FormDesign, dirty: boolean): State {
  return {
    id, saved, design, dirty, sel: { kind: 'form' }, raw: {}, chosen: {}, errors: {}, ac: {}, labels: new Map(), showSparql: false, reading: new Set(),
  };
}

/** Closes the form page's designer when leaving the page. */
export function leaveForm() {
  if (designerOpen() && st) closeDesigner();
}

// ---------- the list of forms ----------

function drawIndex(el: HTMLElement, h: FormHooks) {
  const forms = formsFor(h.source);
  const classes = h.classes();
  let cls = classes[0]?.iri ?? '';
  let other = '';
  const create = () => {
    const iri = (cls === '*' ? other : cls).trim();
    if (!iri) return;
    const id = uuid();
    const label = h.classLabel(iri) ?? humane(local(iri));
    drafts.set(id, emptyForm(iri, label));
    void seedFields(id, iri);
    h.navigate(`/form?id=${id}&design=1`);
  };
  const paint = () => render(html`<div class="doc forms">
    <header class="doc-head"><div class="eyebrow">Forms</div><h1>Forms</h1></header>
    ${forms.length ? html`<table class="table">
      <tbody>${forms.map(v => html`<tr>
        <td class="name"><a href=${`/form?id=${v.id}`} data-nav>${v.name}</a></td>
        <td title=${v.scheme}>${v.schemeLabel ?? h.classLabel(v.scheme) ?? local(v.scheme)}</td>
        <td class="num">${new Date(v.saved).toLocaleDateString()}</td>
      </tr>`)}</tbody></table>` : html`<p class="empty">No forms for this source</p>`}
    <section class="new-form">
      <h2 class="eyebrow">New form</h2>
      <div class="list-tools">
        <select aria-label="Class" @change=${(e: Event) => { cls = (e.target as HTMLSelectElement).value; paint(); }}>
          ${classes.map(c => html`<option value=${c.iri} ?selected=${c.iri === cls}>${h.classLabel(c.iri) ?? local(c.iri)} (${c.instances})</option>`)}
          <option value="*" ?selected=${cls === '*'}>Other class…</option>
        </select>
        ${cls === '*' ? html`<input type="text" aria-label="Class IRI" placeholder="Class IRI" .value=${other} @input=${(e: Event) => { other = (e.target as HTMLInputElement).value; }}>` : nothing}
        <button class="btn primary" type="button" @click=${create}>Create</button>
      </div>
    </section>
  </div>`, el);
  paint();
}

/** Fills a new form with fields for the properties at least half the class's instances use, up to twelve. */
async function seedFields(id: string, cls: string) {
  const h = hooksNow;
  if (!h) return;
  let p: Profile;
  try { p = await profileScheme(runnerFor(h.source), cls, 200, undefined, 'type'); } catch { return; }
  const d = drafts.get(id);
  if (!d || d.fields.length) return;
  const props = p.properties.filter(x => x.property !== RDF_TYPE && p.sampled && x.concepts / p.sampled >= .5).slice(0, 12);
  const seeded = props.map(x => fieldFor(x.property, x.kinds, undefined, d.fields.map(f => f.id)));
  d.fields.push(...seeded);
  if (st?.id === id) { st.design = d; st.profile = p; redraw(); }
  // Labels from the label cache replace the ones made from local names, unless the designer has changed them.
  const made = new Map(seeded.map(f => [f, f.label]));
  const labels = await labelsFor(h.source, props.map(x => x.property), h.lang);
  for (const [f, was] of made) {
    const l = labels.get(f.property);
    if (l && f.label === was) f.label = l.charAt(0).toUpperCase() + l.slice(1);
  }
  if (st?.id === id) redraw();
}

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

/** A field for a property, its kind guessed from the kinds of value the data has. */
function fieldFor(property: string, kinds: string[], label: string | undefined, taken: string[]): FormField {
  const f: FormField = { id: fieldId(property, taken), label: label ? label.charAt(0).toUpperCase() + label.slice(1) : humane(local(property)), property, kind: 'text' };
  const dt = kinds.find(k => k.startsWith(XSD));
  const lang = kinds.find(k => k.startsWith('@'));
  if (kinds.includes('IRI')) f.kind = 'iri';
  else if (dt && /#(integer|int|long|short|decimal|double|float|nonNegativeInteger|positiveInteger)$/.test(dt)) { f.kind = 'number'; if (!dt.endsWith('#integer')) f.datatype = dt; }
  else if (dt?.endsWith('#date')) f.kind = 'date';
  else if (lang) f.lang = lang.slice(1);
  else if (dt && !dt.endsWith('#string')) f.datatype = dt;
  return f;
}

// ---------- records ----------

function openRecord(record: string | undefined) {
  const s = st!;
  touched.clear();
  s.record = record;
  s.loaded = undefined;
  s.raw = {};
  s.chosen = {};
  s.errors = {};
  s.ac = {};
  s.status = undefined;
  s.graph = undefined;
  if (record) void readRecord(record);
}

async function readRecord(record: string) {
  const s = st!, h = hooksNow!;
  try {
    const rows = await scoped('form', runnerFor(h.source)).selectText(formReadQuery(s.design), formReadArgs(record));
    if (st !== s || s.record !== record) return;
    fillFrom(readFormRecord(s.design, rows));
  } catch (e) {
    s.status = { text: (e as Error).message, error: true };
  }
  redraw();
}

function fillFrom(rec: FormRecord) {
  const s = st!;
  s.loaded = rec;
  s.graph = rec.graph;
  for (const f of s.design.fields) {
    const terms = rec.values[f.id] ?? [];
    if (f.kind === 'choice') s.chosen[f.id] = terms;
    else s.raw[f.id] = terms.map(t => t.value);
  }
  const iris = Object.values(rec.values).flat().filter(t => t.type === 'uri').map(t => t.value);
  void labelsFor(hooksNow!.source, iris, hooksNow!.lang).then(m => { for (const [k, v] of m) s.labels.set(k, v); redraw(); });
}

async function loadRecords() {
  const s = st!, h = hooksNow!;
  try {
    const rows = await scoped('form', runnerFor(h.source)).select('wrybill-form-records', { tables: [table('form', [formIri(s.id)])], limits: { 1: 50 } });
    if (st !== s) return;
    s.records = rows.filter(r => r.s?.type === 'uri').map(r => ({ iri: r.s!.value, modified: r.modified?.value }));
    const m = await labelsFor(h.source, s.records.map(r => r.iri), h.lang);
    for (const [k, v] of m) s.labels.set(k, v);
  } catch { if (st === s) s.records = []; }
  redraw();
}

// ---------- values ----------

const rawOf = (f: FormField) => (st!.raw[f.id] ??= f.repeats ? [] : ['']);

/** The field's terms, and an error when one of them is refused. */
function termsOf(f: FormField): { terms: Term[]; error?: string } {
  if (f.kind === 'choice') {
    const terms = st!.chosen[f.id] ?? [];
    for (const t of terms) { const e = checkTerm(f, t); if (e) return { terms, error: e }; }
    return { terms };
  }
  const terms: Term[] = [];
  for (const r of rawOf(f)) {
    const { term, error } = toTerm(f, r);
    if (error) return { terms, error };
    if (term) { const e = checkTerm(f, term); if (e) return { terms, error: e }; terms.push(term); }
  }
  return { terms };
}

function validate(): boolean {
  const s = st!;
  s.errors = {};
  for (const f of s.design.fields) touched.add(f.id);
  for (const f of s.design.fields) {
    if (f.fixed) continue;
    const { terms, error } = termsOf(f);
    if (error) s.errors[f.id] = error;
    else if (f.required && !terms.length) s.errors[f.id] = 'Required';
  }
  return !Object.keys(s.errors).length;
}

/** Why the form cannot be saved on this source, or undefined. */
function cannotSave(): string | undefined {
  const s = st!, kind = kindOf(hooksNow!.source);
  if (kind === 'direct') return 'An endpoint opened as Direct takes no updates. Open the data in the page or through sqlib.';
  if (s.design.contributor && kind !== 'sqlib') return 'This form records who saved, which needs a sqlib server with sign-in';
  if (s.dirty) return 'Save the design first';
  return undefined;
}

function saveArgs(now: string) {
  const s = st!;
  const record = s.record ?? s.design.base + uuid();
  const nodes = Object.fromEntries(s.design.groups.map(g => [g.id, s.loaded?.nodes[g.id] ?? `${record}#${g.id}`]));
  const values = Object.fromEntries(s.design.fields.map(f => [f.id, termsOf(f).terms]));
  const graph = s.design.graph.kind === 'choose' ? s.graph ?? s.design.graph.iris[0] : undefined;
  return { record, nodes, values, form: formIri(s.id), now, graph };
}

async function save() {
  const s = st!, h = hooksNow!;
  if (!validate()) {
    s.status = { text: 'Not saved: check the marked fields', error: true };
    redraw();
    (elNow?.querySelector('.f-field.bad input, .f-field.bad select') as HTMLElement | null)?.focus();
    return;
  }
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const args = saveArgs(now);
  s.saving = true;
  s.status = undefined;
  redraw();
  const runner = scoped('form', runnerFor(h.source));
  try {
    await runner.updateText(formWriteQuery(s.design), formWriteArgs(s.design, args));
    const rec = readFormRecord(s.design, await runner.selectText(formReadQuery(s.design), formReadArgs(args.record)));
    if (rec.modified !== now) {
      s.status = { text: 'Not saved: the write query refused a value', error: true };
    } else {
      const fresh = !s.record;
      s.record = args.record;
      fillFrom(rec);
      s.status = { text: fresh ? 'Created' : 'Saved', href: `/resource?iri=${encodeURIComponent(args.record)}` };
      history.replaceState(null, '', siteHref(`/form?id=${s.id}&record=${encodeURIComponent(args.record)}`));
      void loadRecords();
    }
  } catch (e) {
    s.status = { text: e instanceof SparqlError ? e.message : String((e as Error).message ?? e), error: true };
  }
  s.saving = false;
  redraw();
}

// ---------- options ----------

const optionsRunner = (f: FormField): Runner => runnerFor(f.options?.source || hooksNow!.source);

/** Reads a choice's options once, up to FIXED_MAX + 1, and makes them fixed or live by how many there are. */
async function readOptions(f: FormField, decide = false) {
  const s = st!, h = hooksNow!, o = f.options;
  if (!o || o.query.kind === 'list') return;
  s.reading.add(f.id);
  redraw();
  const q = o.query;
  try {
    const r = optionsRunner(f);
    const limits = { 1: FIXED_MAX + 1 };
    let rows: Row[] = [];
    if (q.kind === 'scheme') rows = await r.select('wrybill-scheme-members', { tables: [table('scheme', [q.scheme])], limits });
    else if (q.kind === 'class') rows = await r.select('wrybill-form-class-options', { tables: [table('class', [q.class])], limits });
    else rows = await r.selectText(q.text, { limits });
    const opts: OptionRow[] = rows.flatMap(x => (x.value ? [{ value: x.value.type === 'uri' ? { type: 'uri', value: x.value.value } as Term : { type: 'literal', value: x.value.value } as Term, ...(x.label ? { label: x.label.value } : {}) }] : []));
    const labels = await labelsFor(o.source || h.source, opts.filter(x => !x.label && x.value.type === 'uri').map(x => x.value.value), h.lang);
    for (const x of opts) if (!x.label) x.label = labels.get(x.value.value) ?? (x.value.type === 'uri' ? local(x.value.value) : x.value.value);
    opts.sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''));
    if (decide) o.when = opts.length > FIXED_MAX ? 'live' : 'fixed';
    if (o.when === 'fixed') { o.rows = opts.slice(0, FIXED_MAX); o.read = new Date().toISOString(); }
    else { delete o.rows; delete o.read; }
    s.errors[`opt:${f.id}`] = opts.length > FIXED_MAX && o.when === 'fixed' ? `More than ${FIXED_MAX} options; the first ${FIXED_MAX} are kept` : '';
  } catch (e) {
    s.errors[`opt:${f.id}`] = (e as Error).message;
  }
  s.reading.delete(f.id);
  changed(false);
}

/** Live options for typed text. */
async function liveOptions(f: FormField, text: string): Promise<OptionRow[]> {
  const q = f.options!.query;
  const r = optionsRunner(f);
  const limits = { 1: 10 };
  if (q.kind === 'scheme') {
    const rows = await r.select('wrybill-search', { tables: [...literals({ q: text }), table('in', [q.scheme])], limits, offsets: { 2: 0 } });
    return rows.filter(x => x.c).map(x => ({ value: { type: 'uri', value: x.c!.value }, label: x.label?.value ?? x.matched?.value }));
  }
  if (q.kind === 'class') {
    const rows = await r.select('wrybill-form-class-search', { tables: [table('class', [q.class]), ...literals({ q: text })], limits });
    return rows.filter(x => x.value).map(x => ({ value: { type: 'uri', value: x.value!.value }, label: x.match?.value }));
  }
  if (q.kind === 'sparql') {
    const rows = await r.selectText(q.text, { tables: literals({ q: text }), limits });
    return rows.filter(x => x.value).map(x => ({ value: x.value!.type === 'uri' ? { type: 'uri', value: x.value!.value } : { type: 'literal', value: x.value!.value }, label: x.label?.value ?? x.match?.value }));
  }
  return [];
}

const liveTimers = new Map<string, number>();

function acInput(f: FormField, text: string) {
  const s = st!;
  const a = (s.ac[f.id] ??= { text: '', rows: [], open: false, active: 0 });
  a.text = text;
  a.open = true;
  a.active = 0;
  const o = f.options;
  if (o?.when === 'fixed' || o?.query.kind === 'list') {
    a.rows = optionSearch(o.rows ?? [])(text);
    redraw();
    return;
  }
  clearTimeout(liveTimers.get(f.id));
  if (!text.trim()) { a.rows = []; redraw(); return; }
  a.busy = true;
  redraw();
  liveTimers.set(f.id, window.setTimeout(() => {
    void liveOptions(f, text).then(rows => {
      if (st !== s || a.text !== text) return;
      a.rows = rows;
      a.busy = false;
      redraw();
    }, e => { a.busy = false; a.rows = []; s.errors[f.id] = (e as Error).message; redraw(); });
  }, kindOf(hooksNow!.source) === 'page' ? 80 : 250));
}

function pick(f: FormField, row: OptionRow) {
  const s = st!;
  if (row.label && row.value.type === 'uri') s.labels.set(row.value.value, row.label);
  const cur = s.chosen[f.id] ?? [];
  s.chosen[f.id] = f.repeats ? (cur.some(t => sameTerm(t, row.value)) ? cur : [...cur, row.value]) : [row.value];
  s.ac[f.id] = { text: '', rows: [], open: false, active: 0 };
  delete s.errors[f.id];
  redraw();
}

const termLabel = (t: Term) => (t.type === 'uri' ? st!.labels.get(t.value) ?? local(t.value) : t.value);

// ---------- drawing the form ----------

function draw(el: HTMLElement, h: FormHooks) {
  const s = st!;
  const d = s.design;
  const designing = designerOpen();
  // The write query is listed under the form's SPARQL button before anything is saved.
  try { noteCall('form', { text: formWriteQuery(d) }); } catch { /* a design the update cannot be written from */ }
  const why = cannotSave();
  const groups = [undefined, ...d.groups];
  const fieldsOf = (g?: FormGroup) => d.fields.filter(f => (f.group ?? undefined) === g?.id && (designing || !f.fixed));
  const writeText = (() => { try { return formWriteQuery(d); } catch { return ''; } })();
  const prefixes = { ...wellKnownPrefixes(), ...h.prefixes() };
  const recLabel = s.record ? s.labels.get(s.record) ?? s.loaded?.values[d.fields.find(f => f.kind === 'text')?.id ?? '']?.[0]?.value : undefined;
  render(html`<div class=${`doc form-page${designing ? ' designing-form' : ''}`}>
    <header class="doc-head f-head">
      <div class="eyebrow"><a href="/form" data-nav>Forms</a> · ${h.classLabel(d.class) ?? local(d.class)}</div>
      <div class="f-title">
        <h1>${d.title || 'Untitled form'}</h1>
        ${s.dirty && !designing ? html`<span class="tag warn" title="Changes to the design are not saved">unsaved</span>` : nothing}
        <span class="spacer"></span>
        <button class="sparql-btn" type="button" data-sparql="form" title="The SPARQL this form reads and writes with">SPARQL</button>
        ${designing ? html`<button class="btn" type="button" @click=${() => closeDesigner()}>Done</button>`
          : html`<button class="btn" type="button" @click=${() => openFormDesigner()}>Design</button>`}
      </div>
      <div class="f-record">
        ${s.record ? html`<span class="meta">Editing</span> <a href=${`/resource?iri=${encodeURIComponent(s.record)}`} data-nav title=${s.record}>${recLabel ?? s.record}</a>`
          : html`<span class="meta">New record</span>`}
        ${s.loaded?.modified ? html`<span class="meta" title=${`Created ${s.loaded.created ?? ''}${s.loaded.contributor ? ` · by ${s.loaded.contributor}` : ''}`}>· saved ${new Date(s.loaded.modified).toLocaleString()}</span>` : nothing}
        <span class="spacer"></span>
        ${s.record ? html`<button class="btn sm" type="button" @click=${() => h.navigate(`/form?id=${s.id}`)}>New record</button>` : nothing}
        ${s.records?.length ? html`<select class="sm" aria-label="Records" @change=${(e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v) h.navigate(`/form?id=${s.id}&record=${encodeURIComponent(v)}`); }}>
          <option value="">Records (${s.records.length})</option>
          ${s.records.map(r => html`<option value=${r.iri} ?selected=${r.iri === s.record}>${s.labels.get(r.iri) ?? r.iri}</option>`)}
        </select>` : nothing}
      </div>
    </header>
    <form class="f-form" novalidate @submit=${(e: Event) => { e.preventDefault(); if (!designing) void save(); }}>
      ${groups.map(g => {
        const fields = fieldsOf(g);
        const body = html`${fields.map(f => fieldView(f, designing))}
          ${designing ? html`<button class="btn sm ghost f-add" type="button" @click=${() => addField(g?.id)}>+ Field</button>` : nothing}`;
        if (!g) return html`<div class="f-fields">${body}</div>`;
        const selected = designing && s.sel.kind === 'group' && s.sel.id === g.id;
        return html`<fieldset class=${`f-group${selected ? ' sel' : ''}`} @mouseenter=${() => hover(groupMark(g))} @mouseleave=${() => hover(undefined)}>
          <legend>${designing ? html`<button class="f-pick" type="button" @click=${() => select({ kind: 'group', id: g.id })}>${g.label}</button>` : g.label}</legend>
          ${body}</fieldset>`;
      })}
      ${designing ? html`<div class="f-design-actions"><button class="btn sm ghost" type="button" @click=${addGroup}>+ Group</button></div>` : nothing}
      <div class="f-actions">
        ${d.graph.kind === 'choose' ? html`<label class="f-graph">Graph
          <select @change=${(e: Event) => { s.graph = (e.target as HTMLSelectElement).value; redraw(); }}>
            ${d.graph.iris.map(g => html`<option value=${g} ?selected=${(s.graph ?? (d.graph as { iris: string[] }).iris[0]) === g}>${compact(g, prefixes) ?? g}</option>`)}
          </select></label>` : nothing}
        <button class="btn primary" type="submit" ?disabled=${designing || !!why || s.saving} title=${designing ? 'Done designing to use the form' : why ?? ''}>${s.saving ? 'Saving…' : 'Save'}</button>
        ${s.status ? html`<span class=${s.status.error ? 'error' : 'meta'} role="status">${s.status.text}${s.status.href ? html` · <a href=${s.status.href} data-nav>Open record</a>` : nothing}</span>` : nothing}
      </div>
    </form>
    ${designing ? nothing : html`<details class="f-sparql" ?open=${s.showSparql} @toggle=${(e: Event) => { s.showSparql = (e.target as HTMLDetailsElement).open; redraw(); }}>
      <summary>SPARQL</summary>
      ${s.showSparql && writeText ? html`<pre class="sq lines">${unsafeHTML(markedQuery(String(highlightQuery(substitute(writeText.replace(/^# wrybill-design: .*\n/, ''), formWriteArgs(d, saveArgs('…'))), prefixes)), s.hover))}</pre>` : nothing}
    </details>`}
  </div>`, el);
}

function fieldView(f: FormField, designing: boolean): TemplateResult {
  const s = st!;
  const err = s.errors[f.id];
  const selected = designing && s.sel.kind === 'field' && s.sel.id === f.id;
  const inputId = `f-${f.id}`;
  const label = designing
    ? html`<button class="f-pick" type="button" @click=${() => select({ kind: 'field', id: f.id })}>${f.label}${f.required ? html`<span class="f-req" aria-hidden="true">*</span>` : nothing}</button>`
    : html`<label for=${inputId}>${f.label}${f.required ? html`<span class="f-req" title="Required">*</span>` : nothing}</label>`;
  return html`<div class=${`f-field${err ? ' bad' : ''}${selected ? ' sel' : ''}`} @mouseenter=${() => hover(fieldMark(f))} @mouseleave=${() => hover(undefined)}>
    ${label}
    <div class="f-control">${f.fixed ? html`<span class="f-fixed" title="Written on every save">${termLabel(f.fixed)} <span class="tag">fixed</span></span>` : control(f, inputId)}</div>
    ${err ? html`<div class="f-err" role="alert">${err}</div>` : nothing}
  </div>`;
}

/** Fields whose value has been checked once, by leaving them or by Save: they are checked again on every keystroke. */
const touched = new Set<string>();

/** Checks a field's value now and shows or clears its error. A date input the browser cannot read gives an empty value and `badInput`. */
function recheck(f: FormField, input?: HTMLInputElement) {
  const s = st!;
  const { terms, error } = termsOf(f);
  const e = input?.validity.badInput ? (f.kind === 'date' ? 'Not a date' : 'Not valid') : error ?? (f.required && !terms.length && touched.has(f.id) ? 'Required' : undefined);
  if (e) s.errors[f.id] = e; else delete s.errors[f.id];
}

function control(f: FormField, id: string): TemplateResult {
  const s = st!;
  if (f.kind === 'choice') return choiceControl(f, id);
  const raw = rawOf(f);
  // The HTML attributes carry the same checks as the page and the update: see inputAttrs in @wrybill/core.
  const a = inputAttrs(f);
  const one = (i: number) => html`<input id=${i === 0 ? id : `${id}-${i}`} type=${a.type} inputmode=${a.inputmode ?? nothing} pattern=${a.pattern ?? nothing}
    ?required=${a.required && i === 0} min=${a.min ?? nothing} max=${a.max ?? nothing} lang=${a.lang ?? nothing}
    .value=${live(raw[i] ?? '')} placeholder=${f.kind === 'iri' ? 'https://…' : nothing} aria-invalid=${s.errors[f.id] ? 'true' : 'false'}
    title=${f.pattern ? `Pattern: ${anchored(f.pattern)}` : f.min || f.max ? [f.min && `≥ ${f.min}`, f.max && `≤ ${f.max}`].filter(Boolean).join(', ') : ''}
    @input=${(e: Event) => { const el = e.target as HTMLInputElement; raw[i] = el.value; if (touched.has(f.id)) recheck(f, el); redraw(); }}
    @blur=${(e: Event) => { touched.add(f.id); recheck(f, e.target as HTMLInputElement); redraw(); }}>`;
  if (!f.repeats) return one(0);
  return html`<div class="f-repeat">
    ${raw.map((_, i) => html`<div class="f-row">${one(i)}<button class="btn icon ghost sm" type="button" aria-label=${`Remove ${f.label} ${i + 1}`} title="Remove"
      @click=${() => { raw.splice(i, 1); redraw(); }}><svg class="i sm" aria-hidden="true"><use href="#i-x"/></svg></button></div>`)}
    <button class="btn sm ghost" type="button" @click=${() => { raw.push(''); redraw(); requestAnimationFrame(() => (document.getElementById(`${id}-${raw.length - 1}`) ?? document.getElementById(id))?.focus()); }}>+ ${f.label}</button>
  </div>`;
}

function controlOf(f: FormField): 'dropdown' | 'radio' | 'autocomplete' {
  const o = f.options;
  const fixed = o && (o.when === 'fixed' || o.query.kind === 'list');
  if (!fixed || (o.rows?.length ?? 0) > DROPDOWN_MAX) return 'autocomplete';
  return f.control && f.control !== 'autocomplete' ? f.control : f.control ?? 'dropdown';
}

function choiceControl(f: FormField, id: string): TemplateResult {
  const s = st!;
  const o = f.options;
  if (!o) return html`<span class="meta">No options</span>`;
  if (s.reading.has(f.id)) return html`<span class="meta">Reading options…</span>`;
  const chosen = s.chosen[f.id] ?? [];
  const rows = o.rows ?? [];
  const has = (t: Term) => chosen.some(c => sameTerm(c, t));
  const set = (terms: Term[]) => { s.chosen[f.id] = terms; delete s.errors[f.id]; redraw(); };
  const c = controlOf(f);
  if (c === 'dropdown' && !f.repeats) {
    return html`<select id=${id} @change=${(e: Event) => { const i = (e.target as HTMLSelectElement).selectedIndex - 1; set(i >= 0 ? [rows[i].value] : []); }}>
      <option value="" ?selected=${!chosen.length}>—</option>
      ${rows.map(r => html`<option ?selected=${has(r.value)}>${r.label ?? r.value.value}</option>`)}
    </select>`;
  }
  if (c !== 'autocomplete') {
    const type = f.repeats ? 'checkbox' : 'radio';
    return html`<div class="f-choices" role=${f.repeats ? 'group' : 'radiogroup'} id=${id}>
      ${rows.map(r => html`<label class="f-choice"><input type=${type} name=${id} .checked=${live(has(r.value))}
        @change=${(e: Event) => { const on = (e.target as HTMLInputElement).checked; set(f.repeats ? (on ? [...chosen, r.value] : chosen.filter(t => !sameTerm(t, r.value))) : [r.value]); }}>${r.label ?? r.value.value}</label>`)}
    </div>`;
  }
  const a = s.ac[f.id] ?? { text: '', rows: [], open: false, active: 0 };
  const listId = `${id}-list`;
  const showChosen = f.repeats || !a.open;
  return html`<div class="f-ac">
    ${f.repeats && chosen.length ? html`<div class="chips">${chosen.map(t => html`<span class="chip removable" title=${t.value}>${termLabel(t)}
      <button type="button" aria-label=${`Remove ${termLabel(t)}`} @click=${() => set(chosen.filter(x => !sameTerm(x, t)))}>×</button></span>`)}</div>` : nothing}
    <input id=${id} type="text" role="combobox" autocomplete="off" aria-expanded=${String(a.open && a.rows.length > 0)} aria-controls=${listId}
      aria-activedescendant=${a.open && a.rows.length ? `${listId}-${a.active}` : nothing}
      placeholder=${o.when === 'live' && o.query.kind !== 'list' ? 'Type to search' : 'Type or pick'}
      .value=${live(!f.repeats && showChosen && chosen[0] && !a.text ? termLabel(chosen[0]) : a.text)}
      @focus=${(e: Event) => { if (!f.repeats && chosen[0]) (e.target as HTMLInputElement).select(); if (o.when === 'fixed' || o.query.kind === 'list') acInput(f, a.text); }}
      @input=${(e: Event) => { const v = (e.target as HTMLInputElement).value; if (!f.repeats && !v) s.chosen[f.id] = []; acInput(f, v); }}
      @keydown=${(e: KeyboardEvent) => {
        const cur = s.ac[f.id];
        if (!cur?.open) return;
        if (e.key === 'ArrowDown') { cur.active = Math.min(cur.rows.length - 1, cur.active + 1); e.preventDefault(); redraw(); }
        else if (e.key === 'ArrowUp') { cur.active = Math.max(0, cur.active - 1); e.preventDefault(); redraw(); }
        else if (e.key === 'Enter' && cur.rows[cur.active]) { e.preventDefault(); pick(f, cur.rows[cur.active]); }
        else if (e.key === 'Escape') { cur.open = false; redraw(); }
      }}
      @blur=${() => setTimeout(() => { const cur = s.ac[f.id]; if (cur) { cur.open = false; cur.text = ''; redraw(); } }, 150)}>
    ${a.busy ? html`<span class="meta f-busy">…</span>` : nothing}
    ${a.open && (a.rows.length || (a.text && !a.busy)) ? html`<ul class="f-list" role="listbox" id=${listId}>
      ${a.rows.length ? a.rows.map((r, i) => html`<li role="option" id=${`${listId}-${i}`} aria-selected=${String(i === a.active)} class=${i === a.active ? 'active' : ''}
        @mousedown=${(e: Event) => { e.preventDefault(); pick(f, r); }}>${r.label ?? r.value.value}${r.value.type === 'uri' ? html`<span class="meta">${local(r.value.value)}</span>` : nothing}</li>`)
        : html`<li class="meta">No match</li>`}
    </ul>` : nothing}
  </div>`;
}

// ---------- design ----------

function hover(m: DesignMark | undefined) {
  const s = st;
  if (!s || JSON.stringify(m) === JSON.stringify(s.hover)) return;
  s.hover = m;
  if (designerOpen()) redrawDesigner();
  else if (s.showSparql) redraw();
}

const fieldMark = (f: FormField): DesignMark => ({ needles: [`?${f.id}`, `?${f.id}_old`, `?${f.id}_g`] });
const groupMark = (g: FormGroup): DesignMark => ({ needles: [`?${g.id}`, `?${g.id}_old`, `?${g.id}_new`, `?${g.id}_g`, `?${g.id}_type_g`] });

function select(sel: Sel) {
  st!.sel = sel;
  redraw();
}

/** Marks the design changed: redraws, and makes the design a draft that the drawer's Save keeps. */
function changed(dirty = true) {
  const s = st!;
  if (dirty) { s.dirty = true; drafts.set(s.id, s.design); }
  redraw();
}

function addField(group?: string) {
  const s = st!;
  const f: FormField = { id: fieldId('field', s.design.fields.map(x => x.id)), label: 'New field', property: '', kind: 'text', ...(group ? { group } : {}) };
  s.design.fields.push(f);
  s.sel = { kind: 'field', id: f.id };
  changed();
  requestAnimationFrame(() => (document.querySelector('.designer [data-focus]') as HTMLElement | null)?.focus());
}

function addGroup() {
  const s = st!;
  const g: FormGroup = { id: fieldId('group', [...s.design.groups.map(x => x.id), ...s.design.fields.map(x => x.id)]), label: 'New group', property: '' };
  s.design.groups.push(g);
  s.sel = { kind: 'group', id: g.id };
  changed();
}

function openFormDesigner() {
  const s = st!, h = hooksNow!;
  if (!s.profile) {
    s.profile = 'loading';
    void profileScheme(runnerFor(h.source), s.design.class, 200, undefined, 'type').then(p => { if (st === s) { s.profile = p; void labelProps(p); redraw(); } },
      e => { if (st === s) { s.profile = { error: (e as Error).message }; redraw(); } });
  }
  const spec: DesignerSpec = {
    title: 'Form',
    subject: s.design.title,
    controls: () => designControls(),
    queries: () => [
      { label: 'Write', text: formWriteQuery(st!.design), title: 'The update a save runs' },
      { label: 'Read', text: formReadQuery(st!.design), title: 'Reads one record into the form' },
    ],
    prefixes: () => h.prefixes(),
    saved: () => formsFor(h.source).map(v => ({ id: v.id, name: v.name })),
    current: () => st?.id,
    defaultLabel: 'All forms',
    name: () => st!.design.title,
    setName: n => { st!.design.title = n; changed(); },
    choose: id => { if (!confirmLeave()) { redrawDesigner(); return; } closeDesigner(); h.navigate(id ? `/form?id=${id}` : '/form'); },
    save: () => saveDesign(),
    remove: id => { deleteView(id); drafts.delete(id); closeDesigner(); h.navigate('/form'); },
    closed: () => {
      const cur = st;
      if (!cur) return;
      if (cur.dirty && cur.saved && confirm('Discard the changes to this form?')) {
        drafts.delete(cur.id);
        st = blank(cur.id, cur.saved, readFormDesign(cur.saved.query)!, false);
        void loadRecords();
      }
      if (location.search.includes('design=1')) history.replaceState(null, '', location.pathname + location.search.replace(/&design=1/, ''));
      if (elNow && hooksNow) draw(elNow, hooksNow);
    },
    mark: () => st?.hover,
  };
  openDesigner(spec);
  redraw();
}

const confirmLeave = () => !st?.dirty || confirm('Discard the changes to this form?');

function saveDesign(): string {
  const s = st!, h = hooksNow!;
  const problem = designProblem(s.design);
  if (problem) return problem;
  if (!s.design.class) return 'Class required';
  const empty = s.design.fields.find(f => !f.property) ?? s.design.groups.find(g => !g.property);
  if (empty) return `${empty.label}: property required`;
  if (!s.design.title.trim()) return 'Name required';
  const v = saveView({ id: s.id, name: s.design.title.trim(), kind: 'form', endpoint: h.source, scheme: s.design.class, schemeLabel: h.classLabel(s.design.class), query: formWriteQuery(s.design), sqlibQuery: s.saved?.sqlibQuery, createdIn: 'form' });
  if (!v) return 'Storage unavailable';
  s.saved = v;
  s.dirty = false;
  drafts.delete(s.id);
  setTimeout(() => { closeDesigner(); designStatus(''); }, 0);
  return 'Saved';
}

async function labelProps(p: Profile) {
  const h = hooksNow!, s = st!;
  const m = await labelsFor(h.source, p.properties.map(x => x.property), h.lang);
  for (const [k, v] of m) s.labels.set(k, v);
  redraw();
}

const GRAPH_KINDS: { kind: GraphChoice['kind']; label: string; tip: string }[] = [
  { kind: 'default', label: 'Default', tip: 'The default graph' },
  { kind: 'named', label: 'Named', tip: 'One named graph' },
  { kind: 'record', label: 'Own', tip: "A graph per record, named by the record's IRI" },
  { kind: 'choose', label: 'On save', tip: 'Chosen from a list by the person saving' },
];

function graphControls(g: GraphChoice | undefined, set: (g: GraphChoice | undefined) => void, inherit = false) {
  const kind = g?.kind ?? 'inherit';
  const opts = inherit ? [{ kind: 'inherit' as const, label: 'Form', tip: "The form's graph" }, ...GRAPH_KINDS] : GRAPH_KINDS;
  return html`<div class="seg" role="group" aria-label="Graph">${opts.map(o => html`<button type="button" aria-pressed=${String(kind === o.kind)} title=${o.tip}
      @click=${() => set(o.kind === 'inherit' ? undefined : o.kind === 'named' ? { kind: 'named', iri: g?.kind === 'named' ? g.iri : '' } : o.kind === 'choose' ? { kind: 'choose', iris: g?.kind === 'choose' ? g.iris : [] } : { kind: o.kind } as GraphChoice)}>${o.label}</button>`)}</div>
    ${g?.kind === 'named' ? html`<input type="text" aria-label="Graph IRI" placeholder="Graph IRI" .value=${g.iri} @change=${(e: Event) => set({ kind: 'named', iri: (e.target as HTMLInputElement).value.trim() })}>` : nothing}
    ${g?.kind === 'choose' ? html`<textarea rows="3" aria-label="Graphs to choose from" placeholder="One graph IRI per line" .value=${g.iris.join('\n')}
      @change=${(e: Event) => set({ kind: 'choose', iris: (e.target as HTMLTextAreaElement).value.split(/\s+/).filter(Boolean) })}></textarea>` : nothing}`;
}

function designControls(): TemplateResult {
  const s = st!;
  const problem = designProblem(s.design);
  const head = problem ? html`<p class="error">${problem}</p>` : nothing;
  if (s.sel.kind === 'field') { const id = s.sel.id; const f = s.design.fields.find(x => x.id === id); if (f) return html`${head}${fieldControls(f)}`; }
  if (s.sel.kind === 'group') { const id = s.sel.id; const g = s.design.groups.find(x => x.id === id); if (g) return html`${head}${groupControls(g)}`; }
  return html`${head}${formControls()}`;
}

function formControls(): TemplateResult {
  const s = st!, h = hooksNow!, d = s.design;
  const set = (fn: () => void) => { fn(); changed(); };
  const mark = (needles: string[]): DesignMark => ({ needles });
  return html`
    <label class="dz-field" @mouseenter=${() => hover(mark(['?s', 'a']))} @mouseleave=${() => hover(undefined)}><span class="eyebrow">Class</span>
      <input type="text" list="f-classes" .value=${d.class} title=${d.class} @change=${(e: Event) => set(() => { d.class = (e.target as HTMLInputElement).value.trim(); })}>
      <datalist id="f-classes">${h.classes().map(c => html`<option value=${c.iri}>${h.classLabel(c.iri) ?? local(c.iri)}</option>`)}</datalist></label>
    <label class="dz-field" title="New records are this followed by a UUID"><span class="eyebrow">Record IRIs</span>
      <input type="text" .value=${d.base} @change=${(e: Event) => set(() => { d.base = (e.target as HTMLInputElement).value.trim() || 'urn:uuid:'; })}></label>
    <div class="dz-field" @mouseenter=${() => hover(mark(['GRAPH', '?g']))} @mouseleave=${() => hover(undefined)}><span class="eyebrow">Graph</span>
      ${graphControls(d.graph, g => set(() => { d.graph = g ?? { kind: 'default' }; }))}</div>
    <label class="dz-row" title="Writes dcterms:contributor from the sqlib sign-in. Saving then needs a sqlib server." @mouseenter=${() => hover(mark(['?authUser']))} @mouseleave=${() => hover(undefined)}>
      <span>Record who saved</span><input type="checkbox" .checked=${d.contributor} @change=${(e: Event) => set(() => { d.contributor = (e.target as HTMLInputElement).checked; })}></label>
    <section class="dz-field"><span class="eyebrow">Fields</span>
      <ol class="f-outline">${[undefined, ...d.groups].map(g => html`
        ${g ? html`<li class="f-outline-group"><button class="link" type="button" @click=${() => select({ kind: 'group', id: g.id })}>${g.label}</button></li>` : nothing}
        ${d.fields.filter(f => f.group === g?.id).map(f => html`<li class=${g ? 'f-outline-in' : ''} @mouseenter=${() => hover(fieldMark(f))} @mouseleave=${() => hover(undefined)}>
          <button class="link" type="button" @click=${() => select({ kind: 'field', id: f.id })}>${f.label}</button>
          <span class="meta">${f.kind}${f.fixed ? ' · fixed' : ''}${f.required ? ' · required' : ''}${f.repeats ? ' · repeats' : ''}</span></li>`)}`)}
      </ol>
      <div class="list-tools"><button class="btn sm" type="button" @click=${() => addField()}>+ Field</button><button class="btn sm" type="button" @click=${addGroup}>+ Group</button></div>
    </section>`;
}

function back() {
  return html`<button class="link" type="button" @click=${() => select({ kind: 'form' })}>← Form</button>`;
}

function propertyInput(value: string, onPick: (iri: string) => void, focus = false) {
  const s = st!, h = hooksNow!;
  const prefixes = { ...wellKnownPrefixes(), ...h.prefixes() };
  const p = s.profile;
  const props = p && typeof p === 'object' && 'properties' in p ? p.properties.filter(x => x.property !== RDF_TYPE) : [];
  const expand = (v: string) => {
    const m = v.match(/^([\w-]*):(.*)$/);
    return m && prefixes[m[1]] !== undefined && !v.includes('//') ? prefixes[m[1]] + m[2] : v;
  };
  return html`<input type="text" list="f-props" ?data-focus=${focus} placeholder="IRI or prefixed name" .value=${value ? compact(value, prefixes) ?? value : ''} title=${value}
      @change=${(e: Event) => onPick(expand((e.target as HTMLInputElement).value.trim()))}>
    <datalist id="f-props">${props.map(x => html`<option value=${compact(x.property, prefixes) ?? x.property}>${s.labels.get(x.property) ?? ''} · ${x.concepts} of ${(p as Profile).sampled}</option>`)}</datalist>
    ${p === 'loading' ? html`<span class="meta">Reading properties…</span>` : nothing}`;
}

const KINDS: { kind: FieldKind; label: string; tip: string }[] = [
  { kind: 'text', label: 'Text', tip: 'A string, or text in a language' },
  { kind: 'number', label: 'Number', tip: 'xsd:integer, or another numeric datatype' },
  { kind: 'date', label: 'Date', tip: 'xsd:date' },
  { kind: 'iri', label: 'IRI', tip: 'A link to another resource' },
  { kind: 'choice', label: 'Choice', tip: 'One of a list of options' },
];

function fieldControls(f: FormField): TemplateResult {
  const s = st!, d = s.design;
  const set = (fn: () => void) => { fn(); changed(); };
  const i = d.fields.indexOf(f);
  const move = (by: number) => set(() => { d.fields.splice(i, 1); d.fields.splice(i + by, 0, f); });
  const pat = f.pattern ? patternProblem(f.pattern) : undefined;
  return html`
    <div class="f-dz-nav">${back()}<span class="spacer"></span>
      <button class="btn icon ghost sm" type="button" title="Move up" aria-label="Move up" ?disabled=${i === 0} @click=${() => move(-1)}>↑</button>
      <button class="btn icon ghost sm" type="button" title="Move down" aria-label="Move down" ?disabled=${i === d.fields.length - 1} @click=${() => move(1)}>↓</button>
      <button class="link danger" type="button" @click=${() => set(() => { d.fields.splice(i, 1); s.sel = { kind: 'form' }; })}>Delete</button></div>
    <label class="dz-field"><span class="eyebrow">Label</span>
      <input type="text" .value=${live(f.label)} @input=${(e: Event) => { f.label = (e.target as HTMLInputElement).value; changed(); }}></label>
    <div class="dz-field" @mouseenter=${() => hover(fieldMark(f))} @mouseleave=${() => hover(undefined)}><span class="eyebrow">Property</span>
      ${propertyInput(f.property, iri => set(() => {
        const was = f.property;
        // A property the form already writes on this node: go to that field rather than make a second.
        const same = d.fields.find(x => x !== f && x.property === iri && x.group === f.group && !x.inverse === !f.inverse);
        if (same && !was) { d.fields.splice(d.fields.indexOf(f), 1); s.sel = { kind: 'field', id: same.id }; return; }
        f.property = iri;
        if (!iri || iri === was) return;
        const p = s.profile && typeof s.profile === 'object' && 'properties' in s.profile ? s.profile.properties.find(x => x.property === iri) : undefined;
        const fresh = fieldFor(iri, p?.kinds ?? [], s.labels.get(iri), d.fields.filter(x => x !== f).map(x => x.id));
        if (f.label === 'New field' || !was) { f.label = fresh.label; f.id = fresh.id; f.kind = fresh.kind; f.datatype = fresh.datatype; f.lang = fresh.lang; s.sel = { kind: 'field', id: f.id }; }
      }), !f.property)}
      <label class="dz-row"><span>Inverse</span><input type="checkbox" .checked=${!!f.inverse} title="Write ?value property ?record" @change=${(e: Event) => set(() => { f.inverse = (e.target as HTMLInputElement).checked || undefined; })}></label></div>
    <div class="dz-field"><span class="eyebrow">Kind</span>
      <div class="seg" role="group" aria-label="Kind">${KINDS.map(k => html`<button type="button" title=${k.tip} aria-pressed=${String(f.kind === k.kind)}
        @click=${() => set(() => { f.kind = k.kind; if (k.kind === 'choice' && !f.options) f.options = { query: { kind: 'list' }, when: 'fixed', rows: [] }; })}>${k.label}</button>`)}</div></div>
    ${f.kind === 'text' ? html`<div class="dz-two">
      <label class="dz-field"><span class="eyebrow">Language</span><input type="text" placeholder="none" .value=${f.lang ?? ''} @change=${(e: Event) => set(() => { f.lang = (e.target as HTMLInputElement).value.trim() || undefined; })}></label>
      <label class="dz-field"><span class="eyebrow">Datatype</span><input type="text" ?disabled=${!!f.lang} placeholder="xsd:string" .value=${f.datatype ? compact(f.datatype, wellKnownPrefixes()) ?? f.datatype : ''}
        @change=${(e: Event) => set(() => { const v = (e.target as HTMLInputElement).value.trim(); f.datatype = v ? v.replace(/^xsd:/, XSD) : undefined; })}></label></div>` : nothing}
    ${f.kind === 'number' ? html`<label class="dz-field"><span class="eyebrow">Datatype</span>
      <select @change=${(e: Event) => set(() => { const v = (e.target as HTMLSelectElement).value; f.datatype = v === 'integer' ? undefined : XSD + v; })}>
        ${['integer', 'decimal', 'double'].map(t => html`<option value=${t} ?selected=${(f.datatype ?? XSD + 'integer') === XSD + t}>xsd:${t}</option>`)}</select></label>` : nothing}
    <label class="dz-field" title="A value every save writes; the form does not show the field"><span class="eyebrow">Fixed value</span>
      <input type="text" placeholder="None" .value=${f.fixed?.value ?? ''} @change=${(e: Event) => set(() => {
        const v = (e.target as HTMLInputElement).value.trim();
        if (!v) { delete f.fixed; return; }
        const t = f.kind === 'choice' ? (/^[a-z][a-z0-9+.-]*:\S+$/i.test(v) ? { term: { type: 'uri', value: v } as Term } : { term: { type: 'literal', value: v } as Term }) : toTerm(f, v);
        if (t.term) f.fixed = t.term;
      })}></label>
    <div class="dz-checks">
      <label class="dz-row"><span>Required</span><input type="checkbox" .checked=${!!f.required} @change=${(e: Event) => set(() => { f.required = (e.target as HTMLInputElement).checked || undefined; })}></label>
      <label class="dz-row"><span>Repeats</span><input type="checkbox" .checked=${!!f.repeats} @change=${(e: Event) => set(() => { f.repeats = (e.target as HTMLInputElement).checked || undefined; })}></label>
    </div>
    ${f.kind === 'text' ? html`<label class="dz-field" @mouseenter=${() => hover({ needles: ['REGEX'] })} @mouseleave=${() => hover(undefined)}><span class="eyebrow">Pattern</span>
      <input type="text" class="mono" placeholder="Regular expression" .value=${live(f.pattern ?? '')} aria-invalid=${pat ? 'true' : 'false'}
        @input=${(e: Event) => { f.pattern = (e.target as HTMLInputElement).value || undefined; changed(); }}>
      ${pat ? html`<span class="error">${pat}</span>` : f.pattern ? patternTry(f) : nothing}</label>` : nothing}
    ${f.kind === 'number' || f.kind === 'date' ? html`<div class="dz-two">
      <label class="dz-field"><span class="eyebrow">Min</span><input type=${f.kind === 'date' ? 'date' : 'text'} .value=${f.min ?? ''} @change=${(e: Event) => set(() => { f.min = (e.target as HTMLInputElement).value || undefined; })}></label>
      <label class="dz-field"><span class="eyebrow">Max</span><input type=${f.kind === 'date' ? 'date' : 'text'} .value=${f.max ?? ''} @change=${(e: Event) => set(() => { f.max = (e.target as HTMLInputElement).value || undefined; })}></label></div>` : nothing}
    ${f.kind === 'choice' ? optionControls(f) : nothing}
    <label class="dz-field"><span class="eyebrow">Group</span>
      <select @change=${(e: Event) => set(() => { const v = (e.target as HTMLSelectElement).value; f.group = v || undefined; })}>
        <option value="" ?selected=${!f.group}>None</option>
        ${d.groups.map(g => html`<option value=${g.id} ?selected=${f.group === g.id}>${g.label}</option>`)}</select></label>
    <label class="dz-field" title="The field's variable in the queries"><span class="eyebrow">Name</span>
      <input type="text" class="mono" .value=${f.id} @change=${(e: Event) => set(() => { const old = f.id; f.id = (e.target as HTMLInputElement).value.trim(); s.sel = { kind: 'field', id: f.id }; s.raw[f.id] = s.raw[old]; s.chosen[f.id] = s.chosen[old]; })}></label>
`;
}

/** A box to try the pattern against, in the drawer. */
let tryText = '';
function patternTry(f: FormField) {
  const ok = tryText ? new RegExp(anchored(f.pattern!), 'u').test(tryText) : undefined;
  return html`<span class="f-try"><input type="text" placeholder="Try a value" aria-label="Try a value" .value=${live(tryText)} @input=${(e: Event) => { tryText = (e.target as HTMLInputElement).value; redrawDesigner(); }}>
    ${ok === undefined ? nothing : html`<span class=${ok ? 'tag' : 'tag warn'}>${ok ? 'matches' : 'no match'}</span>`}</span>`;
}

const QUERY_KINDS: { kind: OptionsQuery['kind']; label: string; tip: string }[] = [
  { kind: 'list', label: 'List', tip: 'Values typed here' },
  { kind: 'scheme', label: 'Scheme', tip: "A concept scheme's concepts" },
  { kind: 'class', label: 'Class', tip: "A class's instances" },
  { kind: 'sparql', label: 'SPARQL', tip: 'A SELECT returning ?value and optionally ?label' },
];

function optionControls(f: FormField): TemplateResult {
  const s = st!, h = hooksNow!;
  const o = (f.options ??= { query: { kind: 'list' }, when: 'fixed', rows: [] });
  const q = o.query;
  const set = (fn: () => void, reread = false) => { fn(); changed(); if (reread) void readOptions(f, true); };
  const err = s.errors[`opt:${f.id}`];
  const listText = (o.rows ?? []).map(r => (r.label && r.label !== r.value.value ? `${r.value.value} | ${r.label}` : r.value.value)).join('\n');
  const parseList = (text: string): OptionRow[] => text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const [v, ...rest] = l.split('|');
    const value = v.trim(), label = rest.join('|').trim();
    const term: Term = /^[a-z][a-z0-9+.-]*:\S+$/i.test(value) && !/\s/.test(value) ? { type: 'uri', value } : { type: 'literal', value };
    return { value: term, ...(label ? { label } : {}) };
  });
  return html`<section class="dz-field f-opts" @mouseenter=${() => hover({ needles: [`?${f.id}`] })} @mouseleave=${() => hover(undefined)}><span class="eyebrow">Options</span>
    <div class="seg" role="group" aria-label="Options from">${QUERY_KINDS.map(k => html`<button type="button" title=${k.tip} aria-pressed=${String(q.kind === k.kind)}
      @click=${() => set(() => {
        if (q.kind === k.kind) return;
        o.query = k.kind === 'list' ? { kind: 'list' } : k.kind === 'scheme' ? { kind: 'scheme', scheme: '' } : k.kind === 'class' ? { kind: 'class', class: '' }
          : { kind: 'sparql', text: 'PREFIX skos: <http://www.w3.org/2004/02/skos/core#>\nSELECT ?value ?label WHERE {\n  ?value skos:prefLabel ?label .\n} LIMIT 0001' };
        o.when = 'fixed';
        o.rows = [];
      })}>${k.label}</button>`)}</div>
    ${q.kind === 'list' ? html`<textarea rows="6" aria-label="Values" placeholder=${'value | label\nWA | Western Australia'} .value=${listText}
      @change=${(e: Event) => set(() => { o.rows = parseList((e.target as HTMLTextAreaElement).value); })}></textarea>` : nothing}
    ${q.kind === 'scheme' ? html`<input type="text" aria-label="Scheme IRI" placeholder="Concept scheme IRI" .value=${q.scheme} @change=${(e: Event) => set(() => { q.scheme = (e.target as HTMLInputElement).value.trim(); }, true)}>` : nothing}
    ${q.kind === 'class' ? html`<input type="text" list="f-classes2" aria-label="Class IRI" placeholder="Class IRI" .value=${q.class} @change=${(e: Event) => set(() => { q.class = (e.target as HTMLInputElement).value.trim(); }, true)}>
      <datalist id="f-classes2">${h.classes().map(c => html`<option value=${c.iri}>${h.classLabel(c.iri) ?? local(c.iri)} (${c.instances})</option>`)}</datalist>` : nothing}
    ${q.kind === 'sparql' ? html`<textarea class="mono" rows="6" aria-label="Options query" spellcheck="false" .value=${q.text} title="For live options, the typed text is VALUES ?q { UNDEF }"
      @change=${(e: Event) => set(() => { q.text = (e.target as HTMLTextAreaElement).value; }, true)}></textarea>` : nothing}
    ${q.kind !== 'list' ? html`
      <input type="text" aria-label="Options source" placeholder="This source" title="An endpoint URL to read the options from; this source when empty" .value=${o.source ?? ''}
        @change=${(e: Event) => set(() => { o.source = (e.target as HTMLInputElement).value.trim() || undefined; }, true)}>
      <div class="seg" role="group" aria-label="When">
        <button type="button" aria-pressed=${String(o.when === 'fixed')} title=${`Read when the form is saved and kept in it; up to ${FIXED_MAX}`} @click=${() => set(() => { o.when = 'fixed'; }, true)}>Fixed</button>
        <button type="button" aria-pressed=${String(o.when === 'live')} title="Read as the person types" @click=${() => set(() => { o.when = 'live'; delete o.rows; delete o.read; })}>Live</button>
      </div>
      ${o.when === 'fixed' ? html`<div class="dz-row"><span class="meta">${s.reading.has(f.id) ? 'Reading…' : `${o.rows?.length ?? 0} options${o.read ? ` · ${new Date(o.read).toLocaleString()}` : ''}`}</span>
        <button class="btn sm" type="button" @click=${() => void readOptions(f)}>Read again</button></div>` : nothing}` : nothing}
    ${err ? html`<span class="error">${err}</span>` : nothing}
    ${o.when === 'fixed' || q.kind === 'list' ? html`<label class="dz-field"><span class="eyebrow">Control</span>
      <select @change=${(e: Event) => set(() => { const v = (e.target as HTMLSelectElement).value; f.control = v ? v as FormField['control'] : undefined; })}>
        <option value="" ?selected=${!f.control}>Automatic</option>
        ${(['dropdown', 'radio', 'autocomplete'] as const).map(c => html`<option value=${c} ?selected=${f.control === c}>${c === 'radio' ? 'Buttons' : c.charAt(0).toUpperCase() + c.slice(1)}</option>`)}
      </select></label>` : nothing}
  </section>`;
}

function groupControls(g: FormGroup): TemplateResult {
  const s = st!, d = s.design;
  const set = (fn: () => void) => { fn(); changed(); };
  return html`
    <div class="f-dz-nav">${back()}<span class="spacer"></span>
      <button class="link danger" type="button" title="Delete the group; its fields move to the record" @click=${() => set(() => {
        d.groups = d.groups.filter(x => x !== g);
        for (const f of d.fields) if (f.group === g.id) delete f.group;
        s.sel = { kind: 'form' };
      })}>Delete</button></div>
    <label class="dz-field"><span class="eyebrow">Label</span>
      <input type="text" .value=${live(g.label)} @input=${(e: Event) => { g.label = (e.target as HTMLInputElement).value; changed(); }}></label>
    <div class="dz-field" @mouseenter=${() => hover(groupMark(g))} @mouseleave=${() => hover(undefined)}><span class="eyebrow">Property</span>
      ${propertyInput(g.property, iri => set(() => {
        const fresh = !g.property;
        g.property = iri;
        if (fresh && iri) { const label = s.labels.get(iri); g.label = label ? label.charAt(0).toUpperCase() + label.slice(1) : humane(local(iri)); g.id = fieldId(iri, [...d.groups.filter(x => x !== g).map(x => x.id), ...d.fields.map(x => x.id)]); for (const f of d.fields) if (f.group && !d.groups.some(x => x.id === f.group)) f.group = g.id; s.sel = { kind: 'group', id: g.id }; }
      }), !g.property)}</div>
    <label class="dz-field"><span class="eyebrow">Class</span>
      <input type="text" placeholder="None" .value=${g.class ?? ''} @change=${(e: Event) => set(() => { g.class = (e.target as HTMLInputElement).value.trim() || undefined; })}></label>
    <div class="dz-field"><span class="eyebrow">Graph</span>${graphControls(g.graph, x => set(() => { g.graph = x; }), true)}</div>`;
}

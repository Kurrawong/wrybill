import {
  QUERIES, SKOS_ROLES, SparqlError, STRUCTURE, buildViewQuery, compact, defaultPart, fieldRole, focusProblem, isPristineView, partOf, pathCoverage, pathField,
  pathKey, pathText, profileScheme, readViewSettings, suggestSteps, surfacesOf, tracePath, wellKnownPrefixes,
  type Field, type PathStep, type Part, type Profile, type StepSuggestion, type Surface, type TraceStep, type ViewSettings,
} from '@wrybill/core';
import { html, nothing } from 'lit-html';
import { closeDesigner, designStatus, designerOpen, openDesigner, redrawDesigner, type DesignMark, type DesignerSpec } from './designer.ts';
import { kindOf, runnerFor } from './runner.ts';
import { deleteView, saveView, viewsFor } from './views.ts';

/**
 * The view designer: which properties of a scheme's concepts, or of a class's instances, to
 * fetch; the part each plays (label, notation, parent and so on); and where each is shown (the
 * canvas byline, the Browse byline, a List column, the details panel, the filter). Every change
 * rewrites the view query and reloads the item with it as the unsaved view, so the page beside
 * the designer shows what the query gives.
 */

/** What the designer needs from the app: the item, the view in use, and ways to change it. */
export interface SchemeHost {
  /** The source key (see runner.ts). */
  source: string;
  /** The IRI of the scheme or class the view is for. */
  scheme: string;
  schemeLabel: string;
  /** A scheme's members, or a class's instances. */
  members: 'scheme' | 'type';
  /** The page the designer is open beside, recorded on a view saved from it. */
  page(): 'canvas' | 'browse' | 'list';
  prefixes(): Record<string, string>;
  /** The view in use: '' for all properties, 'unsaved', or a saved view's id; its query and name. */
  inUse(): { id: string; query?: string; name?: string };
  /** Loads the item with this query as the unsaved view. Resolves when shown, with an error message if it failed. */
  preview(query: string): Promise<string | undefined>;
  /** Loads the item with a saved view, or '' for all properties. */
  use(id: string): void;
  /** Marks a saved view as in use without loading again: its query is what is shown. */
  adopt(id: string, name: string): void;
  closed(): void;
  /** Some of the focus nodes shown now, in order, with their labels: the path builder traces and samples these. */
  focusSample(): { iri: string; label: string }[];
}

const SURFACE_COLS: { s: Surface; label: string; tip: string }[] = [
  { s: 'canvas', label: 'Canvas', tip: "Byline under each card's label on the canvas" },
  { s: 'browse', label: 'Stepped', tip: 'Byline under each row in Stepped' },
  { s: 'list', label: 'List', tip: 'A column in List' },
  { s: 'details', label: 'Details', tip: 'A row in the details panel' },
  { s: 'search', label: 'Search', tip: 'Searched by the filter, not shown' },
];
const PART_OPTIONS: { part: Part; label: string; tip: string }[] = [
  { part: 'label', label: 'Label', tip: "Gives the card's label, tried in table order" },
  { part: 'alt', label: 'Alt label', tip: 'Searched and shown as also called' },
  { part: 'hidden', label: 'Hidden label', tip: 'Searched, never shown' },
  { part: 'notation', label: 'Notation', tip: 'Second line of a card and sibling order' },
  { part: 'definition', label: 'Definition', tip: 'First line of text under the label' },
  { part: 'parent', label: 'Parent', tip: 'Points to the resource above this one, as skos:broader' },
  { part: 'child', label: 'Child', tip: 'Points to the resources below, as skos:narrower' },
  { part: 'link', label: 'Link', tip: 'A link drawn between cards, read both ways' },
];
const PART_TIP = 'The part the property plays in cards and rows';

interface Prop { part?: Part; show: Set<Surface>; required: boolean }

let host: SchemeHost | undefined;
let spec: DesignerSpec | undefined;
let profile: Profile | undefined;
let error = '';
let ctl: AbortController | undefined;
let props = new Map<string, Prop>();
let nested: Field[] = [];

/** A path field being designed. `id` is the row's own, kept while its steps change. */
interface PathRow { id: number; steps: PathStep[]; name: string; part?: Part; show: Set<Surface>; required: boolean; mark?: () => DesignMark | undefined }
let paths: PathRow[] = [];
let pathSeq = 0;
/** The path row whose builder is open. */
let editing: number | undefined;
/** The focus node the trace starts from. */
let traceFrom = '';
/** 'members': the scheme's members or the class's instances; 'pattern': a SPARQL pattern that binds ?focus. */
let focusMode: 'members' | 'pattern' = 'members';
let focusText = '';
/** What the pointer is over, lit in the query pane: a mark, or for a path row a mark that follows its steps. */
let hover: DesignMark | (() => DesignMark | undefined) | undefined;
/** Results of the path builder's queries, by query; each is run once per design session. */
const asked = new Map<string, unknown>();
/** True when the design started from a view, so properties it does not list start off; false: from the default. */
let fromView = false;
/** The view in use had a query the designer did not write. */
let edited = false;
/** Whether a control has changed since the design in use was loaded; until then the pane shows what the page runs. */
let touched = false;
let name = '';
/** The saved view the design started from, and its name: saving under that name replaces it. */
let base: { id: string; name: string } | undefined;
let timer = 0;
let seq = 0;

/** The settings a view query carries, when the designer wrote it: pristine, or written by the builder before the settings line. */
function designed(query: string): ViewSettings | undefined {
  if (isPristineView(query)) return readViewSettings(query);
  const s = readViewSettings(query);
  return s && buildViewQuery(s).replace(/^# wrybill-design: .*\n/, '') === query ? s : undefined;
}

/**
 * What a property starts as in a design from the default: its SKOS part, if it has one; the
 * notation, the definition and the parent property in List; the definition and alternative
 * labels in Details; alternative and hidden labels searched; any other property without a part
 * of its own in Details.
 */
function defaultProp(p: string): Prop {
  const part = defaultPart(p);
  const show: Surface[] = part === 'notation' || part === 'parent' ? ['list']
    : part === 'definition' ? ['list', 'details']
    : part === 'alt' ? ['details', 'search']
    : part === 'hidden' ? ['search']
    : part === 'label' || part === 'child' || part === 'link' ? []
    : ['details'];
  return { part, show: new Set(show), required: false };
}

/** What a property the view does not list starts as: not fetched. */
const offProp = (): Prop => ({ show: new Set(), required: false });

function ensure(p: string): Prop {
  let v = props.get(p);
  if (!v) props.set(p, (v = fromView ? offProp() : defaultProp(p)));
  return v;
}

/** Properties listed in the designer: all but rdf:type and a scheme's structure properties, which every view fetches. */
const listable = (p: string) => !STRUCTURE.includes(p);

/**
 * In a design from the default, the label properties in the SKOS order (skos:prefLabel,
 * rdfs:label, schema:name, dcterms:title), in the rows the label properties hold, since labels
 * are tried in table order.
 */
function orderLabels() {
  if (fromView) return;
  const entries = [...props];
  const at = entries.map(([, v], i) => (v.part === 'label' ? i : -1)).filter(i => i >= 0);
  const rank = (p: string) => { const i = SKOS_ROLES.label.indexOf(p); return i < 0 ? SKOS_ROLES.label.length : i; };
  const sorted = at.map(i => entries[i]).sort((a, b) => rank(a[0]) - rank(b[0]));
  at.forEach((i, k) => { entries[i] = sorted[k]; });
  props = new Map(entries);
}

/** Starts the design from the view in use, or from the default when there is none or it was edited elsewhere. */
function start() {
  touched = false;
  const use = host!.inUse();
  const s = use.query ? designed(use.query) : undefined;
  edited = !!use.query && !s;
  fromView = !!s;
  base = s && use.id && use.id !== 'unsaved' ? { id: use.id, name: use.name ?? '' } : undefined;
  name = base?.name ?? '';
  props = new Map();
  nested = [];
  paths = [];
  editing = undefined;
  focusMode = s?.focus !== undefined ? 'pattern' : 'members';
  focusText = s?.focus ?? defaultFocus();
  for (const f of s?.fields ?? []) {
    if (f.steps) {
      paths.push({ id: ++pathSeq, steps: f.steps.map(x => ({ ...x })), name: f.name ?? '', part: partOf(f), show: new Set(surfacesOf(f)), required: !!f.required });
      continue;
    }
    if (f.path.length === 2) { nested.push(f); continue; }
    const p = f.path[0];
    if (f.role === 'structure' || props.has(p)) continue;
    props.set(p, { part: partOf(f), show: new Set(surfacesOf(f)), required: !!f.required });
  }
  for (const p of profile?.properties ?? []) if (listable(p.property)) ensure(p.property);
  orderLabels();
}

const fetched = (v: Prop) => !!v.part || v.show.size > 0 || v.required;

function settings(): ViewSettings {
  const one: Field[] = [];
  for (const [p, v] of props) {
    if (!fetched(v)) continue;
    const show = SURFACE_COLS.map(c => c.s).filter(s => v.show.has(s));
    // `as` is written only where it differs from the SKOS default, so a SKOS view reads as before.
    const as = v.part ?? 'none';
    const field: Field = { path: [p], role: fieldRole(v.part, show), ...(v.required ? { required: true } : {}), show };
    if (as !== (defaultPart(p) ?? 'none')) field.as = as;
    one.push(field);
  }
  const routes: Field[] = [];
  for (const r of paths) {
    if (!r.steps.length) continue;
    const show = SURFACE_COLS.map(c => c.s).filter(x => r.show.has(x));
    routes.push(pathField(r.steps, r.name.trim() || pathText(r.steps, shortOf()), show, { required: r.required, ...(r.part ? { as: r.part } : {}) }));
  }
  return {
    fields: [...one, ...routes, ...nested],
    ...(host?.members === 'type' ? { members: 'type' as const } : {}),
    ...(focusMode === 'pattern' ? { focus: focusText, ...patternPrefixes(focusText) } : {}),
  };
}

/** The prefixes a focus pattern uses, from the well-known ones and the data's, to declare in the query. */
function patternPrefixes(text: string): { prefixes?: Record<string, string> } {
  const known: Record<string, string> = { ...wellKnownPrefixes(), ...(host?.prefixes() ?? {}) };
  const bare = text.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|<[^>\s]*>|#[^\n]*/g, '');
  const used = new Set([...bare.matchAll(/(?<![\w?$:])([A-Za-z][\w-]*|):[\w.-]*/g)].map(m => m[1]));
  const out = Object.fromEntries([...used].filter(k => k !== 'skos' && known[k]).sort().map(k => [k, known[k]]));
  return Object.keys(out).length ? { prefixes: out } : {};
}

/** The focus pattern a design starts from: what the plain view selects, as a pattern to change. */
const defaultFocus = () => host?.members === 'type' ? '?focus a ?class .' : '?focus skos:inScheme ?scheme .';

const shortOf = () => {
  const prefixes = { ...wellKnownPrefixes(), ...(host?.prefixes() ?? {}) };
  return (p: string) => compact(p, prefixes) ?? `<${p}>`;
};

const query = () => buildViewQuery(settings());

function changed() {
  touched = true;
  designStatus('');
  clearTimeout(timer);
  let q: string;
  try { q = query(); } catch { return; }
  const h = host!;
  timer = window.setTimeout(() => { timer = 0; void preview(h, q); }, kindOf(h.source) === 'page' ? 150 : 700);
}

async function preview(h: SchemeHost, q: string) {
  const my = ++seq;
  designStatus('Loading…');
  const err = await h.preview(q);
  if (my === seq && host === h && spec) designStatus(err ?? '');
}

function controls() {
  const prefixes = { ...wellKnownPrefixes(), ...(host?.prefixes() ?? {}) };
  const short = (p: string) => compact(p, prefixes) ?? p;
  const sampled = profile?.sampled ?? 0;
  const noun = host?.members === 'type' ? 'instances' : 'concepts';
  const counts = new Map(profile?.properties.map(p => [p.property, p.concepts]) ?? []);
  const set = (p: string, f: (v: Prop) => void) => { f(ensure(p)); changed(); };
  const row = (p: string) => {
    const v = ensure(p);
    const n = counts.get(p);
    const pct = n !== undefined && sampled ? Math.round((n / sampled) * 100) : undefined;
    const tip = PART_OPTIONS.find(o => o.part === v.part)?.tip ?? PART_TIP;
    return html`<tr class=${fetched(v) ? '' : 'off'} @mouseenter=${() => setHover({ needles: [`<${p}>`, short(p)] })} @mouseleave=${() => setHover(undefined)}>
      <td title=${p}>${short(p)}${pct !== undefined ? html`<span class="cov" title=${`${n} of ${sampled} ${noun}`}><i style=${`width:${pct}%`}></i></span>` : nothing}</td>
      <td class="part"><select aria-label=${`Part: ${short(p)}`} title=${tip} @change=${(e: Event) => set(p, x => {
          const value = (e.target as HTMLSelectElement).value;
          x.part = value ? value as Part : undefined;
        })}>
        <option value="" ?selected=${!v.part} title="No part">—</option>
        ${PART_OPTIONS.map(o => html`<option value=${o.part} ?selected=${o.part === v.part} title=${o.tip}>${o.label}</option>`)}
      </select></td>
      ${SURFACE_COLS.map(c => html`<td><input type="checkbox" aria-label=${`${c.label}: ${short(p)}`} title=${c.tip} .checked=${v.show.has(c.s)}
          @change=${(e: Event) => set(p, x => { if ((e.target as HTMLInputElement).checked) x.show.add(c.s); else x.show.delete(c.s); })}></td>`)}
      <td><input type="checkbox" aria-label=${`Required: ${short(p)}`} .checked=${v.required}
        title=${n !== undefined && sampled ? `${sampled - n} of ${sampled} ${noun} lack it` : `Mark ${noun} that lack it`}
        @change=${(e: Event) => set(p, x => { x.required = (e.target as HTMLInputElement).checked; })}></td>
    </tr>`;
  };
  const listed = [...props.keys()];
  return html`
    ${edited ? html`<div><span class="tag" title="The query of the view in use was changed outside wrybill. The designer starts from the default and does not change that view.">edited outside wrybill</span></div>` : nothing}
    ${focusControls()}
    <h3 class="dz-h">Properties</h3>
    ${error ? html`<p class="error">${error}</p>` : !profile ? html`<p class="meta">Profiling…</p>` : nothing}
    <table class="dz-props">
      <thead><tr><th>Property</th><th title=${PART_TIP}>Part</th>${SURFACE_COLS.map(c => html`<th title=${c.tip}>${c.label}</th>`)}<th title=${`Mark ${noun} that lack it`}>Req.</th></tr></thead>
      <tbody>${listed.map(row)}</tbody>
    </table>
    ${profile ? html`<p class="meta" title=${`${noun.charAt(0).toUpperCase()}${noun.slice(1)} profiled, in IRI order`}>${profile.sampled >= profile.sampleSize ? `First ${profile.sampled}` : profile.sampled} ${noun}</p>` : nothing}
    ${nested.length ? html`<p class="meta" title="Fields reaching through an intermediate node, kept as the view has them">${nested.length} two-step ${nested.length === 1 ? 'field' : 'fields'}</p>` : nothing}
    ${pathControls()}`;
}

function setHover(m: typeof hover) {
  if (typeof m !== 'function' && typeof hover !== 'function' && JSON.stringify(m) === JSON.stringify(hover)) return;
  if (m === hover) return;
  hover = m;
  redrawDesigner();
}

/** Runs a path builder query once per key and redraws when it answers; undefined until then. */
function ask<T>(key: string, run: (signal: AbortSignal) => Promise<T>): T | undefined {
  if (asked.has(key)) {
    const v = asked.get(key);
    return v instanceof Promise ? undefined : v as T;
  }
  const c = ctl;
  const p = run(c?.signal ?? new AbortController().signal).then(v => {
    if (asked.get(key) === p) { asked.set(key, v); redrawDesigner(); }
  }, e => {
    if (asked.get(key) !== p) return;
    if ((e as Error).name === 'AbortError') asked.delete(key);
    else { asked.set(key, { error: e instanceof SparqlError ? e.message : String((e as Error).message ?? e) }); redrawDesigner(); }
  });
  asked.set(key, p);
  return undefined;
}

const failed = (v: unknown): string | undefined => (v && typeof v === 'object' && 'error' in v ? (v as { error: string }).error : undefined);

const FOCUS_TIP = 'A SPARQL graph pattern that binds ?focus. It can use ?scheme or ?class, the item the view is for.';

/** The focus nodes: the scheme's members or the class's instances, or a SPARQL pattern. */
function focusControls() {
  const h = host!;
  const what = h.members === 'type' ? `Every instance of ${h.schemeLabel}` : `Every concept in ${h.schemeLabel}`;
  const problem = focusMode === 'pattern' ? focusProblem(focusText) : undefined;
  const sample = h.focusSample();
  const n = sample.length;
  const mark: DesignMark = { needles: ['SELECT DISTINCT ?focus'], until: /ORDER BY \?focus/ };
  return html`<section class="dz-focus" @mouseenter=${() => setHover(mark)} @mouseleave=${() => setHover(undefined)}>
    <h3 class="dz-h">Focus nodes <span class="meta">${n ? `${n >= 1000 ? `${n}+` : n} shown` : ''}</span></h3>
    <div class="seg" role="group" aria-label="Focus nodes">
      <button type="button" aria-pressed=${String(focusMode === 'members')} title=${what}
        @click=${() => { if (focusMode !== 'members') { focusMode = 'members'; changed(); } }}>${h.members === 'type' ? 'Instances' : 'Members'}</button>
      <button type="button" aria-pressed=${String(focusMode === 'pattern')} title=${FOCUS_TIP}
        @click=${() => { if (focusMode !== 'pattern') { focusMode = 'pattern'; changed(); } }}>SPARQL pattern</button>
    </div>
    ${focusMode === 'members'
      ? html`<p class="dz-sentence">${what}</p>`
      : html`<textarea class="dz-pattern" rows="3" spellcheck="false" aria-label="Focus pattern" title=${FOCUS_TIP} .value=${focusText}
          @input=${(e: Event) => { focusText = (e.target as HTMLTextAreaElement).value; changed(); }}></textarea>
        ${problem ? html`<p class="error">${problem}</p>` : html`<p class="meta">Binds <code>?focus</code>. Can use <code>?${h.members === 'type' ? 'class' : 'scheme'}</code>.</p>`}`}
  </section>`;
}

const MODS: { mod?: PathStep['mod']; label: string; tip: string }[] = [
  { label: 'once', tip: 'Take the step once' },
  { mod: '+', label: '1 or more', tip: 'Repeat the step: one or more times (+)' },
  { mod: '*', label: '0 or more', tip: 'Repeat the step: zero or more times (*)' },
  { mod: '?', label: 'optional', tip: 'Take the step or not (?)' },
];

/** The value a trace shows for a node: its label when it is a focus node, else a prefixed name or the literal. */
function nodeText(b: { type: string; value: string }, short: (p: string) => string): string {
  if (b.type !== 'uri') return b.value;
  return host?.focusSample().find(f => f.iri === b.value)?.label ?? short(b.value);
}

/** Path fields: a name, a path built step by step, and where its values are shown. */
function pathControls() {
  const h = host!;
  const short = shortOf();
  const sample = h.focusSample();
  const focus = sample.map(f => f.iri);
  const runner = runnerFor(h.source);
  const sampleKey = focus.slice(0, 50).join(' ');
  if (!traceFrom || !focus.includes(traceFrom)) traceFrom = focus[0] ?? '';
  const card = (r: PathRow) => {
    const open = editing === r.id;
    const text = r.steps.length ? pathText(r.steps, short) : '';
    const cov = r.steps.length ? ask(`cov ${text}\n${sampleKey}`, sig => pathCoverage(runner, focus, r.steps, sig)) : undefined;
    const covErr = failed(cov);
    const c = !covErr ? cov as { reached: number; sampled: number } | undefined : undefined;
    const pct = c && c.sampled ? Math.round((c.reached / c.sampled) * 100) : undefined;
    const mark = r.mark ??= () => (r.steps.length ? { needles: [`<${pathKey(r.steps)}>`], before: 1, after: 2 } : undefined);
    const set = (f: () => void) => { f(); changed(); };
    return html`<li class=${open ? 'dz-path open' : 'dz-path'} @mouseenter=${() => setHover(mark)} @mouseleave=${() => setHover(undefined)}>
      <div class="dz-path-head">
        <input type="text" class="dz-path-name" aria-label="Field name" placeholder=${text || 'Name'} .value=${r.name}
          @input=${(e: Event) => set(() => { r.name = (e.target as HTMLInputElement).value; })}>
        ${pct !== undefined ? html`<span class="cov" title=${`${c!.reached} of ${c!.sampled} focus nodes reach a value`}><i style=${`width:${pct}%`}></i></span><span class="meta">${c!.reached}/${c!.sampled}</span>` : nothing}
        <button class="btn sm ghost" type="button" aria-expanded=${String(open)} @click=${() => { editing = open ? undefined : r.id; redrawDesigner(); }}>${open ? 'Done' : 'Edit path'}</button>
        <button class="btn icon ghost sm" type="button" title="Remove this field" aria-label="Remove field"
          @click=${() => set(() => { paths = paths.filter(x => x !== r); if (editing === r.id) editing = undefined; })}><svg class="i sm" aria-hidden="true"><use href="#i-x"/></svg></button>
      </div>
      <div class="dz-path-text mono" title=${r.steps.length ? pathText(r.steps) : ''}>${text || html`<span class="meta">No steps yet</span>`}</div>
      ${covErr ? html`<p class="error">${covErr}</p>` : nothing}
      <div class="dz-path-show">
        ${SURFACE_COLS.map(col => html`<label class="tog" title=${col.tip}><input type="checkbox" .checked=${r.show.has(col.s)}
          @change=${(e: Event) => set(() => { if ((e.target as HTMLInputElement).checked) r.show.add(col.s); else r.show.delete(col.s); })}> ${col.label}</label>`)}
        <label class="tog" title="Mark focus nodes the path reaches nothing from"><input type="checkbox" .checked=${r.required}
          @change=${(e: Event) => set(() => { r.required = (e.target as HTMLInputElement).checked; })}> Req.</label>
        <select aria-label="Part" title=${PART_TIP} @change=${(e: Event) => set(() => { const v = (e.target as HTMLSelectElement).value; r.part = v ? v as Part : undefined; })}>
          <option value="" ?selected=${!r.part}>No part</option>
          ${PART_OPTIONS.map(o => html`<option value=${o.part} ?selected=${o.part === r.part} title=${o.tip}>${o.label}</option>`)}
        </select>
      </div>
      ${open ? builder(r, short, focus, sample, sampleKey) : nothing}
    </li>`;
  };
  return html`<section class="dz-paths">
    <h3 class="dz-h">Paths <span class="meta">values reached through other nodes</span></h3>
    ${paths.length ? html`<ul class="dz-path-list">${paths.map(card)}</ul>` : html`<p class="meta">A path reaches values through other nodes, forwards or backwards, once or repeated.</p>`}
    <button class="btn sm" type="button" ?disabled=${!focus.length} title=${focus.length ? 'Add a field whose values are reached by a path' : 'Nothing is shown to build a path from'}
      @click=${() => { const r: PathRow = { id: ++pathSeq, steps: [], name: '', show: new Set(['list', 'details']), required: false }; paths.push(r); editing = r.id; redrawDesigner(); }}>+ Add path</button>
  </section>`;
}

/** The path builder for one row: its steps, a trace from one focus node, and the next steps the data offers. */
function builder(r: PathRow, short: (p: string) => string, focus: string[], sample: { iri: string; label: string }[], sampleKey: string) {
  const runner = runnerFor(host!.source);
  const text = r.steps.length ? pathText(r.steps) : '';
  const next = ask(`next ${text}\n${sampleKey}`, sig => suggestSteps(runner, focus, r.steps, sig));
  const trace = r.steps.length && traceFrom ? ask(`trace ${text}\n${traceFrom}`, sig => tracePath(runner, traceFrom, r.steps, sig)) : undefined;
  const set = (f: () => void) => { f(); changed(); redrawDesigner(); };
  const add = (x: StepSuggestion | PathStep) => set(() => { r.steps.push({ p: x.p, ...(x.inverse ? { inverse: true } : {}) }); });
  const traceSteps = !failed(trace) ? trace as TraceStep[] | undefined : undefined;
  const suggestions = !failed(next) ? (next as StepSuggestion[] | undefined) : undefined;
  const fromLabel = sample.find(f => f.iri === traceFrom)?.label ?? short(traceFrom);
  return html`<div class="dz-builder">
    <ol class="dz-steps">
      ${r.steps.map((st, i) => html`<li class="dz-step">
        <button class=${st.inverse ? 'btn sm inv on' : 'btn sm inv'} type="button" aria-pressed=${String(!!st.inverse)}
          title="Inverse: follow the property from object to subject (^)" @click=${() => set(() => { st.inverse = !st.inverse || undefined; })}>⇄</button>
        <span class="mono" title=${st.p}>${st.inverse ? '^' : ''}${short(st.p)}</span>
        <select aria-label="Repeat" @change=${(e: Event) => set(() => { const v = (e.target as HTMLSelectElement).value; st.mod = v ? v as PathStep['mod'] : undefined; })}>
          ${MODS.map(m => html`<option value=${m.mod ?? ''} ?selected=${(m.mod ?? '') === (st.mod ?? '')} title=${m.tip}>${m.label}</option>`)}
        </select>
        ${traceSteps?.[i] ? html`<span class="meta" title=${`From ${fromLabel}`}>→ ${traceSteps[i].count > 8 ? '8+' : traceSteps[i].count}</span>` : nothing}
        <button class="btn icon ghost sm" type="button" title="Remove this step and those after it" aria-label="Remove step"
          @click=${() => set(() => { r.steps.splice(i); })}><svg class="i sm" aria-hidden="true"><use href="#i-x"/></svg></button>
      </li>`)}
    </ol>
    ${r.steps.length ? html`<div class="dz-trace">
      <label class="meta">Trace from <select aria-label="Trace from" @change=${(e: Event) => { traceFrom = (e.target as HTMLSelectElement).value; redrawDesigner(); }}>
        ${sample.slice(0, 50).map(f => html`<option value=${f.iri} ?selected=${f.iri === traceFrom}>${f.label}</option>`)}
      </select></label>
      ${failed(trace) ? html`<p class="error">${failed(trace)}</p>` : !traceSteps ? html`<p class="meta">Tracing…</p>` : html`<ol class="dz-trace-steps">
        ${traceSteps.map((t, i) => html`<li><span class="mono step">${r.steps[i].inverse ? '^' : ''}${short(r.steps[i].p)}${r.steps[i].mod ?? ''}</span>
          ${t.count ? html`<span class="vals">${t.nodes.slice(0, 4).map(n => html`<span class="chip">${nodeText(n, short)}</span>`)}${t.count > 4 ? html`<span class="meta">+${t.count > 8 ? '5 or more' : t.count - 4}</span>` : nothing}</span>`
            : html`<span class="meta">nothing</span>`}</li>`)}
      </ol>`}
    </div>` : nothing}
    <div class="dz-next">
      <span class="eyebrow">${r.steps.length ? 'Next step' : 'First step'}</span>
      ${failed(next) ? html`<p class="error">${failed(next)}</p>` : !suggestions ? html`<p class="meta">Reading the data…</p>`
        : suggestions.length ? html`<div class="dz-suggest">${suggestions.slice(0, 16).map(x => html`<button class="chip" type="button"
            title=${`${x.inverse ? 'Inverse: nodes that link here with' : 'Follow'} ${x.p} · ${x.nodes} ${x.nodes === 1 ? 'node' : 'nodes'}`} @click=${() => add(x)}>${x.inverse ? '^' : ''}${short(x.p)} <span class="meta">${x.nodes}</span></button>`)}</div>`
        : html`<p class="meta">${r.steps.length ? 'The path reaches only values, so there is nothing more to follow.' : 'The focus nodes have no properties.'}</p>`}
      <form class="dz-add" @submit=${(e: Event) => {
        e.preventDefault();
        const input = (e.target as HTMLFormElement).querySelector('input')!;
        const p = expand(input.value.trim());
        if (!p) return;
        input.value = '';
        add({ p });
      }}><input type="text" aria-label="Property IRI or prefixed name" placeholder="Property IRI or prefixed name" spellcheck="false"><button class="btn sm" type="submit">Add</button></form>
    </div>
  </div>`;
}

/** A property typed into the builder: an IRI, with or without angle brackets, or a prefixed name. */
function expand(t: string): string | undefined {
  const s = t.replace(/^<|>$/g, '');
  if (/^[a-z][\w+.-]*:\/\//i.test(s) || s.startsWith('urn:')) return /[\s<>"{}|^`\\]/.test(s) ? undefined : s;
  const m = /^([\w-]*):([\w.-]*)$/.exec(s);
  if (!m) return undefined;
  const ns = ({ ...wellKnownPrefixes(), ...(host?.prefixes() ?? {}) } as Record<string, string>)[m[1]];
  return ns ? ns + m[2] : undefined;
}

/** Whether the designer open is the scheme designer. */
export const schemeDesignerOpen = () => !!spec && designerOpen();

/** The scheme the open designer is for. */
export const designedScheme = (): { source: string; scheme: string } | undefined =>
  schemeDesignerOpen() && host ? { source: host.source, scheme: host.scheme } : undefined;

export function closeSchemeDesigner() {
  if (schemeDesignerOpen()) closeDesigner();
}

export function openSchemeDesigner(h: SchemeHost) {
  host = h;
  asked.clear();
  hover = undefined;
  profile = undefined;
  error = '';
  start();
  const s: DesignerSpec = spec = {
    title: 'View',
    subject: h.schemeLabel,
    controls,
    // What the page runs: the in-use view's text, or for "All properties" the named closure
    // queries, until a control changes; then the query the controls generate.
    queries: () => {
      const type = h.members === 'type';
      // A class has no scheme triples or collections to read.
      const scheme = type ? [] : [{ label: 'Scheme', text: QUERIES['wrybill-scheme'], title: "The scheme's own triples. Parameter: ?scheme" }];
      const viewTitle = type
        ? "The class's instances and the chosen properties. Parameters: ?class, LIMIT 0001 (page size), OFFSET 0002 (page start)"
        : "The scheme's concepts and the chosen properties. Parameters: ?scheme, LIMIT 0001 (page size), OFFSET 0002 (page start)";
      if (touched) return [{ label: 'View', text: query(), title: viewTitle }, ...scheme];
      const use = h.inUse();
      if (use.query) return [{ label: 'View', text: use.query, title: use.name ?? '' }, ...scheme];
      if (type) return [{ label: 'Instances', text: QUERIES['wrybill-class-members'], title: 'The named query wrybill-class-members. Parameters: ?class, LIMIT 0001, OFFSET 0002' }];
      return [
        { label: 'Concepts', text: QUERIES['wrybill-scheme-concepts'], title: 'The named query wrybill-scheme-concepts. Parameters: ?scheme, LIMIT 0001, OFFSET 0002' },
        { label: 'Collections', text: QUERIES['wrybill-scheme-collections'], title: 'The named query wrybill-scheme-collections. Parameter: ?scheme' },
        ...scheme,
      ];
    },
    prefixes: () => h.prefixes(),
    saved: () => viewsFor({ kind: h.members === 'type' ? 'class' : 'scheme', iri: h.scheme }).map(v => ({ id: v.id, name: v.name })),
    current: () => h.inUse().id,
    name: () => name,
    setName(n) { name = n; },
    choose(id) {
      if (id === 'unsaved') return;
      clearTimeout(timer);
      seq++;
      h.use(id);
      start();
      redrawDesigner();
    },
    save() {
      const n = name.trim();
      if (!n) return 'Name required';
      let q: string;
      try { q = query(); } catch (e) { return (e as Error).message; }
      const v = saveView({ id: base && base.name === n ? base.id : undefined, name: n, kind: 'scheme', endpoint: h.source, scheme: h.scheme, schemeLabel: h.schemeLabel, query: q, createdIn: h.page() });
      if (!v) return 'Storage unavailable';
      base = { id: v.id, name: n };
      edited = false;
      // A change still waiting to load is loaded with the saved view; otherwise the page already shows it.
      const waiting = !!timer;
      clearTimeout(timer);
      timer = 0;
      seq++;
      if (waiting) h.use(v.id); else h.adopt(v.id, n);
      return 'Saved';
    },
    remove(id) {
      deleteView(id);
      if (base?.id === id) base = undefined;
      if (h.inUse().id === id) { h.use(''); start(); }
    },
    mark: () => (typeof hover === 'function' ? hover() : hover),
    closed() {
      hover = undefined;
      asked.clear();
      clearTimeout(timer);
      timer = 0;
      ctl?.abort();
      if (spec === s) { spec = undefined; host = undefined; }
      h.closed();
    },
  };
  openDesigner(s);
  ctl?.abort();
  const c = ctl = new AbortController();
  void profileScheme(runnerFor(h.source), h.scheme, 1000, c.signal, h.members).then(p => {
    if (c !== ctl || spec !== s) return;
    profile = p;
    // The view's own properties keep their order, so its query is unchanged until a control changes.
    for (const x of p.properties) if (listable(x.property)) ensure(x.property);
    if (!touched) orderLabels();
    redrawDesigner();
  }, e => {
    if ((e as Error).name === 'AbortError' || c !== ctl || spec !== s) return;
    error = e instanceof SparqlError ? e.message : String((e as Error).message ?? e);
    redrawDesigner();
  });
}

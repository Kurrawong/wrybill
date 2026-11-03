import {
  QUERIES, SKOS_ROLES, SparqlError, STRUCTURE, buildViewQuery, compact, defaultPart, fieldRole, isPristineView, partOf, profileScheme, readViewSettings, surfacesOf,
  wellKnownPrefixes, type Field, type Part, type Profile, type Surface, type ViewSettings,
} from '@wrybill/core';
import { html, nothing } from 'lit-html';
import { closeDesigner, designStatus, designerOpen, openDesigner, redrawDesigner, type DesignerSpec } from './designer.ts';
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
}

const SURFACE_COLS: { s: Surface; label: string; tip: string }[] = [
  { s: 'canvas', label: 'Canvas', tip: "Byline under each card's label on the canvas" },
  { s: 'browse', label: 'Browse', tip: 'Byline under each row in Browse' },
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
  for (const f of s?.fields ?? []) {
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
  return { fields: [...one, ...nested], ...(host?.members === 'type' ? { members: 'type' as const } : {}) };
}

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
    return html`<tr class=${fetched(v) ? '' : 'off'}>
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
    ${error ? html`<p class="error">${error}</p>` : !profile ? html`<p class="meta">Profiling…</p>` : nothing}
    <table class="dz-props">
      <thead><tr><th>Property</th><th title=${PART_TIP}>Part</th>${SURFACE_COLS.map(c => html`<th title=${c.tip}>${c.label}</th>`)}<th title=${`Mark ${noun} that lack it`}>Req.</th></tr></thead>
      <tbody>${listed.map(row)}</tbody>
    </table>
    ${profile ? html`<p class="meta" title=${`${noun.charAt(0).toUpperCase()}${noun.slice(1)} profiled, in IRI order`}>${profile.sampled >= profile.sampleSize ? `First ${profile.sampled}` : profile.sampled} ${noun}</p>` : nothing}
    ${nested.length ? html`<p class="meta" title="Fields reaching through an intermediate node, kept as the view has them">${nested.length} two-step ${nested.length === 1 ? 'field' : 'fields'}</p>` : nothing}`;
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
    saved: () => viewsFor(h.source, h.scheme).map(v => ({ id: v.id, name: v.name })),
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
      const v = saveView({ id: base && base.name === n ? base.id : undefined, name: n, kind: 'scheme', endpoint: h.source, scheme: h.scheme, schemeLabel: h.schemeLabel, query: q });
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
    closed() {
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

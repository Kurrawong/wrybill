import {
  DEFAULT_SEARCH_DESIGN, QUERIES, compact, iriText, isPristineSearch, readDesign, searchQueries, wellKnownPrefixes,
  type MatchKind, type SearchDesign,
} from '@wrybill/core';
import { html, nothing } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import { closeDesigner, designerOpen, openDesigner, redrawDesigner, type DesignQuery, type DesignerSpec } from './designer.ts';
import { deleteView, designsFor, saveView } from './views.ts';

/**
 * The search designer: the controls that write the SPARQL scope's search queries
 * (@wrybill/core designs/search.ts), in the designer drawer beside the Search page.
 *
 * Each change puts the design in use as an unsaved design and runs the search again, so the hits
 * beside the drawer are the ones the design gives. The default in use is the named
 * 'wrybill-search' queries; the controls start from DEFAULT_SEARCH_DESIGN, and the first change
 * makes that an unsaved design. A saved design changed outside wrybill still runs as saved; the
 * controls start from the default and saving them makes a new design.
 */

/** The search design in use for the source, as main.ts keeps it. */
export interface SearchDesignHooks {
  /** The design in use: 'unsaved' or a saved design's id, with its hits text; undefined for the default. */
  active(): { id: string; query: string } | undefined;
  /** Puts a design in use: a saved id, 'unsaved' with its hits text, or '' for the default. */
  use(id: string, query?: string): void;
}

export interface SearchDesignerEnv {
  /** The source's key (see runner.ts), which saved designs are kept under. */
  source: string;
  hooks: SearchDesignHooks;
  /** Runs the search again with the design in use. */
  rerun(): void;
  /** Called when the designer opens or closes, for the button that toggles it. */
  pressed(open: boolean): void;
}

/** The texts a design in use runs. Count and schemes come from the settings line; a query with none has only hits. */
export function designTexts(query: string): { hits: string; count?: string; schemes?: string } {
  const s = readDesign<SearchDesign>(query, 'search');
  if (!s) return { hits: query };
  try { const q = searchQueries(s); return { hits: query, count: q.count, schemes: q.schemes }; } catch { return { hits: query }; }
}

/** The name of the design in use, for the results header. */
export function designName(source: string, id: string): string {
  return id === 'unsaved' ? 'Unsaved' : designsFor(source, 'search').find(v => v.id === id)?.name ?? id;
}

const KINDS: [MatchKind, string, string][] = [
  ['exact', 'Exact', '=: the value is the text'],
  ['prefix', 'Starts with', 'STRSTARTS: the value starts with the text'],
  ['word', 'Word starts with', 'CONTAINS after a space: a word in the value starts with the text'],
  ['contains', 'Contains', 'CONTAINS: the text is anywhere in the value'],
];

const DEFAULT_PROPS = new Set(DEFAULT_SEARCH_DESIGN.fields.map(f => f.p));
const clone = (d: SearchDesign): SearchDesign => JSON.parse(JSON.stringify(d)) as SearchDesign;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

let env: SearchDesignerEnv | undefined;
let spec: DesignerSpec | undefined;
let design = clone(DEFAULT_SEARCH_DESIGN);
let name = '';
/** The saved design in use was changed outside wrybill, so the controls do not show it. */
let outside = false;
let adding = '';
let addError = '';
/** Changes when the controls must start again from the design, such as on choosing another. */
let generation = 0;
let timer = 0;

/** Reads the design in use into the controls. */
function load() {
  const a = env!.hooks.active();
  outside = false;
  name = '';
  adding = addError = '';
  generation++;
  const settings = a && readDesign<SearchDesign>(a.query, 'search');
  if (a && a.id !== 'unsaved' && !isPristineSearch(a.query)) outside = true;
  design = !a || outside || !settings ? clone(DEFAULT_SEARCH_DESIGN) : clone({ ...DEFAULT_SEARCH_DESIGN, ...settings });
  if (a && a.id !== 'unsaved' && !outside) name = designName(env!.source, a.id);
}

const delay = () => (/^(page|url):/.test(env!.source) ? 150 : 700);

function rerunSoon(ms = delay()) {
  clearTimeout(timer);
  timer = window.setTimeout(() => env?.rerun(), ms);
}

/** Applies a change to the design, puts it in use unsaved and runs the search again. */
function change(apply: (d: SearchDesign) => void) {
  apply(design);
  outside = false;
  let hits: string;
  // A design that cannot be generated is not put in use; the pane shows why.
  try { hits = searchQueries(design).hits; } catch { redrawDesigner(); return; }
  env!.hooks.use('unsaved', hits);
  // After the design is in use, so the select and the pane show it.
  redrawDesigner();
  rerunSoon();
}

const num = (e: Event) => Number((e.target as HTMLInputElement).value);
const curie = (iri: string) => compact(iri, wellKnownPrefixes()) ?? iri;

/** An IRI typed into Add: a full IRI, or a prefixed name with a well-known prefix. */
function readIri(text: string): string | undefined {
  const t = text.trim().replace(/^<(.*)>$/, '$1');
  const m = /^([\w-]*):([\w.-]+)$/.exec(t);
  const ns = m && wellKnownPrefixes()[m[1]];
  const iri = ns ? ns + m![2] : t;
  if (!/^[a-z][\w+.-]*:\S+$/i.test(iri)) return undefined;
  try { iriText(iri); } catch { return undefined; }
  return iri;
}

function add() {
  const iri = readIri(adding);
  if (!iri) { addError = 'Not an IRI'; redrawDesigner(); return; }
  if (design.fields.some(f => f.p === iri)) { addError = 'Already listed'; redrawDesigner(); return; }
  adding = addError = '';
  generation++;
  change(d => { d.fields.push({ p: iri, weight: 1 }); });
}

function controls() {
  const d = design;
  const fieldsOn = d.fields.some(f => f.weight > 0), matchesOn = d.matches.some(m => m.score > 0);
  return html`${keyed(generation, html`
    ${outside ? html`<div><span class="tag" title="The saved query's text is not what its settings make. It runs as saved; these controls start from the default.">edited outside wrybill</span></div>` : nothing}
    ${!fieldsOn ? html`<div><span class="pill warn">No property</span></div>` : nothing}
    ${!matchesOn ? html`<div><span class="pill warn">No match kind</span></div>` : nothing}
    <fieldset class="dz-group">
      <legend class="eyebrow" title="Properties whose literal values are matched, and how much a match in each counts. 0 leaves a property out.">Properties</legend>
      <table class="dz-props">
        <thead><tr><th>Property</th><th title="0 to 5. 0 leaves the property out.">Weight</th><th></th></tr></thead>
        <tbody>${d.fields.map((f, i) => html`<tr class=${f.weight > 0 ? '' : 'off'}>
          <td title=${f.p}>${curie(f.p)}</td>
          <td><input type="number" min="0" max="5" step="0.5" value=${String(f.weight)} aria-label=${`Weight of ${curie(f.p)}`}
            @input=${(e: Event) => { const n = num(e); if (Number.isFinite(n)) change(x => { x.fields[i].weight = clamp(n, 0, 5); }); }}></td>
          <td>${DEFAULT_PROPS.has(f.p) ? nothing : html`<button class="btn icon ghost sm" type="button" title="Remove" aria-label=${`Remove ${curie(f.p)}`}
            @click=${() => { generation++; change(x => { x.fields.splice(i, 1); }); }}><svg class="i sm" aria-hidden="true"><use href="#i-x"/></svg></button>`}</td>
        </tr>`)}</tbody>
      </table>
      <div class="dz-row">
        <input type="text" placeholder="Property IRI" aria-label="Property IRI" value=${adding} aria-invalid=${addError ? 'true' : 'false'}
          title="A full IRI, or a prefixed name such as skos:scopeNote"
          @input=${(e: Event) => { adding = (e.target as HTMLInputElement).value; if (addError) { addError = ''; redrawDesigner(); } }}
          @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}>
        <button class="btn sm" type="button" @click=${add}>Add</button>
        ${addError ? html`<span class="pill warn">${addError}</span>` : nothing}
      </div>
    </fieldset>
    <fieldset class="dz-group">
      <legend class="eyebrow" title="Each test a value passes adds its score; a value's score is their sum, times its property's weight. 0 leaves a test out.">Match</legend>
      ${KINDS.map(([kind, label, title]) => {
        const i = d.matches.findIndex(m => m.kind === kind);
        const score = i < 0 ? 0 : d.matches[i].score;
        return html`<label class="dz-row" title=${title}><span>${label}</span>
          <input type="number" min="0" max="2" step="0.1" value=${String(score)} aria-label=${`${label} score`}
            @input=${(e: Event) => {
              const n = num(e);
              if (!Number.isFinite(n)) return;
              change(x => { const m = x.matches.find(y => y.kind === kind); if (m) m.score = clamp(n, 0, 2); else x.matches.push({ kind, score: clamp(n, 0, 2) }); });
            }}></label>`;
      })}
      <label class="dz-row" title="LCASE on both sides"><span>Ignore case</span>
        <input type="checkbox" .checked=${d.ignoreCase} @change=${(e: Event) => change(x => { x.ignoreCase = (e.target as HTMLInputElement).checked; })}></label>
    </fieldset>
    <fieldset class="dz-group">
      <legend class="eyebrow">Concept score</legend>
      <div class="seg" role="group" aria-label="Concept score">
        <button type="button" aria-pressed=${String(d.aggregate === 'sum')} title="Sum of the matched values' scores" @click=${() => change(x => { x.aggregate = 'sum'; })}>Sum</button>
        <button type="button" aria-pressed=${String(d.aggregate === 'max')} title="The best matched value" @click=${() => change(x => { x.aggregate = 'max'; })}>Best</button>
      </div>
    </fieldset>
    <fieldset class="dz-group" title="Shorter matched values score higher: BM25's length normalisation, without term frequency">
      <legend class="eyebrow">Length</legend>
      <label class="dz-row" title="BM25's b: 0 leaves length out, 1 divides by length over typical length"><span>Strength</span>
        <input type="range" min="0" max="1" step="0.05" .value=${String(d.lengthWeight)}
          @input=${(e: Event) => change(x => { x.lengthWeight = clamp(num(e), 0, 1); })}>
        <output class="meta">${d.lengthWeight.toFixed(2)}</output></label>
      <label class="dz-row" title="BM25's average length, in characters"><span>Typical length</span>
        <input type="number" min="1" max="500" step="1" value=${String(d.typicalLength)} ?disabled=${!d.lengthWeight}
          @input=${(e: Event) => { const n = num(e); if (Number.isFinite(n) && n >= 1) change(x => { x.typicalLength = clamp(n, 1, 500); }); }}></label>
    </fieldset>
    <label class="dz-row" title="?c a skos:Concept"><span>Concepts only</span>
      <input type="checkbox" .checked=${d.conceptsOnly} @change=${(e: Event) => change(x => { x.conceptsOnly = (e.target as HTMLInputElement).checked; })}></label>`)}`;
}

function queries(): DesignQuery[] {
  const a = env!.hooks.active();
  if (!a) {
    return [
      { label: 'Hits', text: QUERIES['wrybill-search'], title: 'wrybill-search: one page of hits' },
      { label: 'Count', text: QUERIES['wrybill-search-count'], title: 'wrybill-search-count: how many concepts match' },
      { label: 'Schemes', text: QUERIES['wrybill-search-schemes'], title: 'wrybill-search-schemes: matches per scheme' },
    ];
  }
  // A design that cannot be generated shows its error, from searchQueries.
  const q = outside ? designTexts(a.query) : searchQueries(design);
  return [
    { label: 'Hits', text: q.hits, title: 'One page of hits. Parameters: ?q, ?in, LIMIT 0001, OFFSET 0002' },
    ...(q.count ? [{ label: 'Count', text: q.count, title: 'How many concepts match. Parameters: ?q, ?in' }] : []),
    ...(q.schemes ? [{ label: 'Schemes', text: q.schemes, title: 'Matches per scheme. Parameter: ?q' }] : []),
  ];
}

function makeSpec(): DesignerSpec {
  return {
    title: 'SPARQL search',
    controls,
    queries,
    saved: () => designsFor(env!.source, 'search').map(v => ({ id: v.id, name: v.name })),
    current: () => env!.hooks.active()?.id,
    name: () => name,
    setName: n => { name = n; },
    choose(id) {
      if (id === 'unsaved') return;
      env!.hooks.use(id);
      load();
      redrawDesigner();
      rerunSoon(0);
    },
    save() {
      const n = name.trim();
      if (!n) return 'Name required';
      let hits: string;
      try { hits = searchQueries(design).hits; } catch (e) { return (e as Error).message; }
      const a = env!.hooks.active();
      // Saving under the name of the design in use replaces it; a design changed outside wrybill is never replaced.
      const same = a && a.id !== 'unsaved' && !outside ? designsFor(env!.source, 'search').find(v => v.id === a.id && v.name === n) : undefined;
      const v = saveView({ ...(same ? { id: same.id } : {}), name: n, kind: 'search', scheme: '', endpoint: env!.source, query: hits });
      if (!v) return 'Not saved';
      env!.hooks.use(v.id);
      outside = false;
      rerunSoon(0);
      return 'Saved';
    },
    remove(id) {
      const wasInUse = env!.hooks.active()?.id === id;
      deleteView(id);
      if (wasInUse) env!.hooks.use('');
      load();
      redrawDesigner();
      rerunSoon(0);
    },
    closed() {
      clearTimeout(timer);
      spec = undefined;
      env?.pressed(false);
    },
  };
}

export const searchDesignerOpen = () => !!spec && designerOpen();

/** Opens the search designer, or closes it when it is open. */
export function toggleSearchDesigner(e: SearchDesignerEnv) {
  if (searchDesignerOpen()) { closeDesigner(); return; }
  env = e;
  load();
  spec = makeSpec();
  openDesigner(spec);
  e.pressed(true);
}

/** Points an open search designer at a redrawn Search page, reading the design again when the source changed. */
export function attachSearchDesigner(e: SearchDesignerEnv) {
  if (!searchDesignerOpen()) return;
  const changed = env?.source !== e.source;
  env = e;
  if (changed) { load(); redrawDesigner(); }
  e.pressed(true);
}

export function closeSearchDesigner() {
  if (searchDesignerOpen()) closeDesigner();
}

import { html, unsafe } from '@wrybill/render';
import {
  CONFIG_BASE, DefinitionClient, EDGE_NGRAM, SKOLEM, SUGGESTION_RULES, configTurtle, fieldNameFor, notEditable, readProfile, suggestField,
  type Breach, type ExportBundle, type FieldSuggestion, type NotEditable, type Quad, type ValueProfile, type Row, type Runner,
} from '@wrybill/core';
import { fieldEditor, readFieldEditor } from './index-editors.ts';
import { highlightTurtleLines, occurrenceLines } from './turtle-view.ts';
import { analyzerClasses, definitionsFromRows, readDefinitionRows, readDefinitions, readService, type ServiceSettings } from './definition-rows.ts';
import { setTourHandler, startTour, type TourAction, type Tutorial } from './tour.ts';
import { labelsFor } from './labels.ts';
import { docUrl } from './docs-links.ts';
import { compact, iriLink, prefixes as registryPrefixes, registerFrom, showPrefixes } from './prefix-registry.ts';
import {
  DEFINITION_PREFIXES, FIELD_FLAGS, FIELD_TYPES, generatedDirectories, indexSlug,
  type Field, type Hierarchy, type IndexDefinition, type Nested, type Occurrence, type Shape, type Step,
} from './index-definition.ts';
import {
  SKOS_CONCEPT, TERM_LABELS, addNested, fieldOfSameKind, bind, bindNested, createIndex, ensureReferenceIndex, fieldIri, importConfig, indexClass, indexesOf, newBuilder, putField,
  putHierarchy, rebind, removeHierarchy, removeNested, skipClass, specFrom, unbind, unbindNested,
  type Builder, type FieldSpec,
} from './index-builder-model.ts';
import { siteKey } from './base.ts';

/**
 * The index builder (`/index-builder`): a text:shapes index definition built from the data, in two
 * panels with a colour each. The instance index panel lists the source's classes as cards; expanding
 * a card profiles its properties over a sample of its instances, and on an indexed class each
 * property, or a path walked from it through the data, can feed a field, with a field suggested by
 * a rule. The reference index, for looking up controlled terms, is shown and edited the same way:
 * its classes, such as skos:Concept, with the instance fields whose values are its terms. Beside
 * them, config.ttl as it is built. The fields are a second column; picking a class or a field draws
 * lines between its paths and fields.
 *
 * The definition, with the Fuseki configuration around it, is held in this browser and edited by
 * the index-config library's updates (index-builder-model.ts), run in a Web Worker. Each redraw
 * reads one snapshot of the store, taken after each change. docs/index-builder.md in
 * jena-lucene-demo is the design.
 */

/** The data the builder profiles: the site's example, files from this computer, or a SPARQL endpoint. */
export type DataChoice = { kind: 'example' } | { kind: 'files'; files: File[] } | { kind: 'endpoint'; url: string };

export interface BuilderHooks {
  /** With the site's own example data (wrybill.json `indexBuilder.data`): which data is shown, and how to choose another. */
  data?: { shown: 'example' | 'files' | 'endpoint'; name: string; choose: (c: DataChoice) => void };
  /** The current source's key, for its runner and labels; undefined with no source. */
  source: string | undefined;
  sourceName: string;
  runner: Runner | undefined;
  lang: string;
  /** The index-config library as an export bundle with updates (wrybill.json `indexBuilder.bundle`). */
  bundleUrl: string | undefined;
  /** The site's config.ttl (wrybill.json `indexBuilder.config`): the definition a browser with none of its own starts from, and the one Reset returns to. */
  configUrl?: string;
  /** Start a browser with no definition of its own from nothing (wrybill.json `indexBuilder.start`), else from `configUrl`. */
  startEmpty?: boolean;
  /** Tutorials the page offers as buttons (wrybill.json `tutorials`). */
  tutorials?: Tutorial[];
  /** Prefixes the source declares; they join the prefix registry. */
  prefixes: () => Record<string, string>;
  navigate: (path: string) => void;
}

const STORAGE_KEY = siteKey('wrybill.index-builder');
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
export const SAMPLE_SIZE = 1000;
const CLASS_LIMIT = 200;
/** A field name the field-name box accepts for a new field. */
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Mounts of the page so far; only the latest draws. */
let mounts = 0;

/** The focusout handler each page element has, so a second mount replaces it. */
const focusOutBound = new WeakMap<HTMLElement, (e: FocusEvent) => void>();

/** A step list longer than this gets a filter box. */
const FILTER_FROM = 8;

interface ClassRow { iri: string; instances: number; example?: string }
interface Profile { sampled: number; props: ValueProfile[] }

/** For one class and property: the schemes of its terms, how many, and how many the reference index covers. */
interface SchemeUse { scheme: string; terms: number; covered: number }
/** A term-valued instance field whose terms are not all covered by a reference index: a warning, not a check. */
interface Warning { field: string; cls: string; scheme: string; missing: number }

let builder: Promise<Builder> | undefined;
let builderUrl: string | undefined;
let classes: { source: string; rows?: ClassRow[]; error?: string } | undefined;
const profiles = new Map<string, Profile | 'loading' | { error: string }>();
const labels = new Map<string, string>();
let breaches: Breach[] | undefined;
let newOpen = false;
let status = '';
const schemeUses = new Map<string, SchemeUse[] | 'loading'>();
/** A form whose typed values the next redraw drops, after it was submitted: `form|key|`. */
let dropForm: string | undefined;
/** The store as last read, and what is drawn from it; replaced after each change. */
/**
 * The definitions come from the index-config library's definition-* queries. The triples are kept
 * for what is about the file itself: the config.ttl text, and what in it the builder cannot edit.
 */
interface Snapshot { quads: Quad[]; def?: IndexDefinition; ref?: IndexDefinition; extras: NotEditable[]; ttl: string; analyzers: Map<string, string>; service: ServiceSettings }
let snap: Snapshot = { quads: [], extras: [], ttl: '', analyzers: new Map(), service: {} };
/** A change is running: the page shows Working… and takes no other edit until it ends. */
let busy = false;
/** The field whose editor is open in the fields column. */
let editing: string | undefined;
/** The row whose field editor is open before binding: `class|path`. */
/** The class row whose field-name box takes focus at the next draw: the row just ticked. */
let nameFocus: string | undefined;
/** The shape or nested block whose Add hierarchy form is open. */
let hierForm: string | undefined;
/** The class or field the reader picked: the other column shows what it links to, and lines join them. */
/**
 * What the reader has selected, one thing at a time. `focus` is a class: the fields column narrows
 * to its fields. `pick` is a field, or one path into a field (`shape` is the shape the path is on):
 * the classes column narrows to the classes and rows that feed it. Either draws lines between the
 * two columns and marks its lines in config.ttl.
 */
let focus: string | undefined;
/** Whether the page has been shown in this page load. */
let openedOnce = false;
let pick: { kind: 'field' | 'path'; iri: string; shape?: string } | undefined;
const unselect = () => { focus = undefined; pick = undefined; };
/** The class whose card is open for editing: every property, to tick, follow or nest. */
let editClass: string | undefined;
/** The index toggle's tooltip: why there are two indexes. */
const INDEX_TIP = [
  '• Two Lucene indexes, each with its own configuration.',
  '• A SPARQL query names the index it searches.',
  '• Instance index: the things people search for.',
  '• Reference index: vocabulary terms, for look-ups and type-ahead in search forms.',
  '• Kept apart, a search over instances does not match term labels, and term look-ups stay small and fast.',
].join('\n');
/** The class list's filter: classes whose label or IRI contains any of its words. */
let classFilter = '';
/** Hierarchies named in the form are IRIs in this namespace, as fields are under field:. */
const DIMENSION_NS = 'urn:jena:lucene:dimension#';
/** Namespaces of the classes that describe data rather than hold it: OWL, RDF, RDFS, SHACL, DCAT and VoID. */
const META_NS = ['http://www.w3.org/2002/07/owl#', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'http://www.w3.org/2000/01/rdf-schema#', 'http://www.w3.org/ns/shacl#', 'http://www.w3.org/ns/dcat#', 'http://rdfs.org/ns/void#'];
let prefixListener = false;
/** The current page's line drawing, for window resizes. */
let linkRedraw: (() => void) | undefined;
/** The current page's redraw, for the registry's change event. */
let redraw: (() => void) | undefined;

/**
 * Where the definition came from: the site's config.ttl as shipped, which the search page's index
 * was built from; a tutorial; the reader's own edits; or nothing yet.
 */
type Origin = 'shipped' | 'tutorial' | 'edited' | 'empty';
interface Saved { nt: string; prefixes: Record<string, string>; origin?: Origin }
let origin: Origin = 'empty';

/**
 * A reload of the page (F5 or a hard reload; browsers do not tell them apart) starts the builder
 * again from the site's configuration, dropping the definition this browser saved. Moving between
 * the site's pages keeps it. Read once per page load.
 */
let reloaded = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';

function load(): Saved | undefined {
  if (reloaded) {
    reloaded = false;
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* storage unavailable: nothing was saved */ }
    return undefined;
  }
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    return v && typeof v.nt === 'string' ? v : undefined;
  } catch { return undefined; }
}

async function save(b: Builder) {
  const nt = await b.store.dump();
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ nt, prefixes: b.prefixes, origin } satisfies Saved)); } catch { /* storage full or blocked: the definition stays in this page */ }
}

async function refresh(b: Builder) {
  const [rows, service, quads] = await Promise.all([readDefinitionRows(b.store), readService(b.store), b.store.quads()]);
  const { instance, reference } = indexesOf(definitionsFromRows(rows));
  snap = {
    quads, def: instance, ref: reference, extras: instance || reference ? notEditable(quads) : [],
    ttl: instance || reference ? configTurtle(quads, { ...DEFINITION_PREFIXES, ...registryPrefixes(), ...b.prefixes }) : '',
    analyzers: analyzerClasses(rows), service,
  };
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

/** Replaces the definition with the site's config.ttl. */
async function importShipped(b: Builder, url: string) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  await importConfig(b, await r.text());
  registerFrom(b.prefixes, url.split('/').pop() || 'config.ttl');
}

/** The count of the current source's classes, while it runs and after. */
let classesLoading: Promise<void> | undefined;

/** Counts a source's classes, for the class cards; profiles and scheme uses from another source go. */
function loadClasses(source: string, runner: Runner) {
  classes = { source };
  profiles.clear();
  schemeUses.clear();
  classesLoading = runner.select('wrybill-profile-classes', { limits: { 1: CLASS_LIMIT } }).then(rows => {
    if (classes?.source !== source) return;
    classes.rows = rows.map(r => ({ iri: r.class!.value, instances: Number(r.instances?.value ?? 0), example: r.example?.type === 'uri' ? r.example.value : undefined }));
  }, e => { if (classes?.source === source) classes.error = (e as Error).message; });
}

/** Counts a source's classes before the page opens, so its class cards are ready (see preloadBuilder). */
export const preloadClasses = (source: string, runner: Runner) => { if (classes?.source !== source) loadClasses(source, runner); };

/** Starts loading the builder's index library and definition, so the page is ready when opened. */
export const preloadBuilder = (url: string, configUrl?: string, startEmpty = false) => { void getBuilder(url, configUrl, startEmpty).catch(() => undefined); };

async function getBuilder(url: string, configUrl?: string, startEmpty = false): Promise<Builder> {
  if (!builder || builderUrl !== url) {
    builderUrl = url;
    const fresh = !load();
    origin = load()?.origin ?? (fresh ? 'empty' : 'edited');
    builder = fetch(url, { cache: 'no-cache' }).then(r => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.json() as Promise<ExportBundle>;
    }).then(makeBuilder).then(async b => {
      // A browser with no definition of its own starts from the site's, and keeps it once edited.
      if (fresh && configUrl && !startEmpty) { await importShipped(b, configUrl); origin = 'shipped'; await save(b); }
      registerFrom(b.prefixes, 'config.ttl');
      await refresh(b);
      return b;
    });
    builder.catch(() => { builder = undefined; });
  }
  return builder;
}

const params = () => new URLSearchParams(location.search);
const flag = (k: string) => params().get(k) === '1';
const listed = (k: string) => new Set(params().getAll(k));

function setParams(f: (p: URLSearchParams) => void) {
  const u = new URL(location.href);
  f(u.searchParams);
  history.replaceState(null, '', u);
}

/** Adds `v` to the address's list `k`, or takes it out. */
const toggleListed = (k: string, v: string) => setParams(p => {
  const all = p.getAll(k);
  p.delete(k);
  for (const x of all.includes(v) ? all.filter(x => x !== v) : [...all, v]) p.append(k, x);
});

/** A path as an address key: each step's IRI, an inverse one after `^`, separated by spaces. */
const pathKey = (path: Step[]) => path.map(s => `${s.inverse ? '^' : ''}${s.iri}`).join(' ');
const parsePath = (key: string): Step[] => key.split(' ').filter(Boolean).map(s => (s.startsWith('^') ? { iri: s.slice(1), inverse: true } : { iri: s, inverse: false }));
const samePath = (a: Step[], b: Step[]) => a.length === b.length && a.every((s, i) => s.iri === b[i].iri && s.inverse === b[i].inverse);

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : '–');
const TYPE_LABEL = Object.fromEntries(FIELD_TYPES);
const typeLabel = (t: string) => TYPE_LABEL[t] ?? t;
const XSD = 'http://www.w3.org/2001/XMLSchema#';

/** What a property's values are, in one word. */
function kindOf(x: ValueProfile): string {
  if (x.terms * 2 >= x.values && x.terms > 0) return 'term';
  if (x.blanks > x.iris + x.literals) return 'blank node';
  if (x.iris + x.blanks > x.literals) return 'IRI';
  const dt = x.datatypes.map(d => d.replace(XSD, ''));
  if (dt.some(d => /wktLiteral$/.test(d))) return 'geometry';
  if (dt.length && dt.every(d => /^(date|dateTime|gYear|gYearMonth|dateTimeStamp)$/.test(d))) return 'date';
  if (dt.length && dt.every(d => /^(integer|int|long|short|byte|decimal|double|float|nonNegativeInteger|positiveInteger|negativeInteger|nonPositiveInteger|unsignedInt|unsignedLong|unsignedShort|unsignedByte)$/.test(d))) return 'number';
  if (dt.length === 1 && dt[0] === 'boolean') return 'true/false';
  return 'text';
}

/** A suggestion as the chip says it: the type and its flags. */
const suggestionText = (s: FieldSuggestion) =>
  [typeLabel(s.type) + (s.analyzer ? ' n-gram' : ''), s.facetable && 'facet', s.sortable && 'sort', s.multiValued && 'multi', s.defaultSearch && 'search'].filter(Boolean).join(', ');

export async function showIndexBuilder(el: HTMLElement, hooks: BuilderHooks): Promise<void> {
  // A later mount, such as one for other data, takes the page: this one's pending work stops drawing.
  const mount = ++mounts;
  const alive = () => mount === mounts && el.isConnected && location.pathname.replace(/\/+$/, '').endsWith('/index-builder');
  const shell = (body: string) => { el.innerHTML = String(html`<div class="doc ib"><header class="doc-head"><h1>Index configuration</h1></header><p class="empty">${body}</p></div>`); };
  if (!hooks.bundleUrl) { shell('No index library'); return; }
  shell('Loading…');
  let b: Builder;
  try { b = await getBuilder(hooks.bundleUrl, hooks.configUrl, hooks.startEmpty); } catch (e) { shell((e as Error).message); return; }
  if (!alive()) return;
  registerFrom(hooks.prefixes(), hooks.sourceName || 'source');

  // An IRI relative to the configuration file, such as <#index>, is shown as the file writes it.
  const c = (iri: string) => (iri.startsWith(CONFIG_BASE) ? `<${iri.slice(CONFIG_BASE.length)}>` : iri.startsWith(SKOLEM) ? '[ ]' : compact(iri));
  const link = (iri: string, text?: string) => (iri.startsWith(SKOLEM) || iri.startsWith(CONFIG_BASE) ? html`<span title="${iri}">${text ?? c(iri)}</span>` : iriLink(iri, text ?? c(iri)));
  /** The class of an analyzer node, such as text:EdgeNGramAnalyzer. */
  const analyzerClass = (node: string) => snap.analyzers.get(node);
  // This page names classes, properties and terms by their IRIs, prefixed where a prefix fits; a label from the data shows on hover.
  const label = (iri: string) => c(iri);
  const tip = (iri: string) => (labels.get(iri) ? `${labels.get(iri)}\n${iri}` : iri);
  /** A path as linked steps: each step's label, linked to its IRI; ‹ before an inverse step. */
  const pathLinks = (o: { path: Step[]; self: boolean; alternatives?: string[] }) => (o.self
    ? html`the entity itself`
    : o.alternatives
      ? html`${o.alternatives.map((a, i) => html`${i > 0 && html` <span class="muted" title="sh:alternativePath">|</span> `}${link(a, label(a))}`)}`
      : html`${o.path.map((s, i) => html`${i > 0 && ' › '}${s.inverse ? '‹ ' : ''}${link(s.iri, label(s.iri))}`)}`);

  // Classes, once per source: counted here, or already by preloadClasses.
  if (hooks.source && hooks.runner && classes?.source !== hooks.source) loadClasses(hooks.source, hooks.runner);
  if (hooks.source && classes?.source === hooks.source) {
    const src = hooks.source;
    void classesLoading?.then(() => {
      if (classes?.source !== src || !alive()) return;
      if (classes.rows) void fetchLabels(classes.rows.flatMap(r => [r.iri, ...(r.example ? [r.example] : [])]));
      drawSoon();
    });
  }

  async function fetchLabels(iris: string[]) {
    const want = iris.filter(i => !labels.has(i));
    if (!want.length) return;
    const found = await labelsFor(hooks.source, want, hooks.lang).catch(() => new Map<string, string>());
    for (const [k, v] of found) labels.set(k, v);
    if (found.size && alive()) drawSoon();
  }

  /**
   * A redraw for data that arrived on its own, such as class counts, a profile or labels: they
   * come in a burst, and each would rebuild the whole page. They share one redraw, a frame later;
   * a reader's action still redraws at once (draw), which takes the pending one with it.
   */
  let drawTimer = 0;
  function drawSoon() {
    if (!drawTimer) drawTimer = window.setTimeout(() => { drawTimer = 0; draw(); }, 16);
  }

  const instances = (cls: string) => classes?.rows?.find(r => r.iri === cls)?.instances ?? 0;

  /**
   * The properties after a path from a class: the class's own for no path, the next step's after
   * one or two forward steps, those of the resources that point at the instances for `inv`, and the
   * next step's after one inverse step. Each list is profiled once per source.
   */
  function profile(cls: string, list: string) {
    const k = `${cls}|${list}`;
    if (profiles.has(k) || !hooks.runner) return;
    profiles.set(k, 'loading');
    const u = (v: string) => ({ type: 'uri' as const, value: v });
    const t = (name: string, v: string) => ({ vars: [name], rows: [{ [name]: u(v) }] });
    const path = list === 'inv' ? [] : parsePath(list);
    let name: Parameters<Runner['select']>[0];
    const tables = [t('class', cls)];
    if (list === 'inv') name = 'wrybill-profile-inverse';
    else if (!path.length) name = 'wrybill-profile-properties';
    else if (path[0].inverse) { name = 'wrybill-profile-inverse-next'; tables.push(t('property', path[0].iri)); }
    else if (path.length === 1) { name = 'wrybill-profile-next'; tables.push(t('property', path[0].iri)); }
    else { name = 'wrybill-profile-next2'; tables.push(t('property1', path[0].iri), t('property2', path[1].iri)); }
    const src = hooks.source;
    hooks.runner.select(name, { tables, limits: { 1: SAMPLE_SIZE } }).then((rows: Row[]) => {
      if (src !== hooks.source) return;
      const props = rows.map(readProfile);
      // The share of the class's own properties is of the instances sampled; of a step's, of the resources reached, the most any property was found on.
      // A card opened from the address can profile before the class counts arrive; rdf:type, on every instance, then gives the count.
      const most = Math.max(0, ...props.map(p => p.subjects));
      const sampled = !path.length && instances(cls) ? Math.min(instances(cls), SAMPLE_SIZE) : most;
      profiles.set(k, { sampled, props });
      void fetchLabels([...props.map(p => p.property), ...props.flatMap(p => p.samples.filter(s => /^https?:/.test(s)))]);
      drawSoon();
    }, e => { profiles.set(k, { error: (e as Error).message }); drawSoon(); });
  }
  const profiled = (cls: string, list: string) => { const p = profiles.get(`${cls}|${list}`); return p && p !== 'loading' && !('error' in p) ? p : undefined; };

  /** The classes the reference index's shapes target; a class no resource has when there is no reference index, so nothing counts as covered. */
  const targets = () => [...new Set(snap.ref?.shapes.flatMap(s => s.targetClasses) ?? [])].sort();

  /** The schemes of the terms a class's property reaches, with how many the reference index covers; loaded once per reference index. */
  function schemesOf(cls: string, path: string[]): SchemeUse[] | undefined {
    const tg = targets();
    if (!path.length || path.length > 3) return [];
    const k = `${cls}|${path.join(' ')}|${tg.join(' ')}`;
    const have = schemeUses.get(k);
    if (have) return have === 'loading' ? undefined : have;
    if (!hooks.runner) return undefined;
    schemeUses.set(k, 'loading');
    const u = (v: string) => ({ type: 'uri' as const, value: v });
    const name = path.length === 1 ? 'wrybill-profile-schemes' : path.length === 2 ? 'wrybill-profile-schemes2' : 'wrybill-profile-schemes3';
    const steps = path.length === 1
      ? { vars: ['property'], rows: [{ property: u(path[0]) }] }
      : { vars: path.map((_, i) => `property${i + 1}`), rows: [Object.fromEntries(path.map((p, i) => [`property${i + 1}`, u(p)]))] };
    hooks.runner.select(name, {
      tables: [
        { vars: ['class'], rows: [{ class: u(cls) }] }, steps,
        { vars: ['target'], rows: (tg.length ? tg : ['urn:wrybill:none']).map(x => ({ target: u(x) })) },
      ],
      limits: { 1: SAMPLE_SIZE },
    }).then(rows => {
      schemeUses.set(k, rows.map(r => ({ scheme: r.scheme!.value, terms: Number(r.terms?.value ?? 0), covered: Number(r.coveredTerms?.value ?? 0) })));
      void fetchLabels(rows.map(r => r.scheme!.value));
      drawSoon();
    }, () => { schemeUses.set(k, []); });
    return undefined;
  }

  const isTerms = (x: ValueProfile) => x.terms * 2 >= x.values && x.terms > 0;

  /** The bound instance fields whose values are terms, by class and property, with the schemes they use when known. */
  function termFields(): { cls: string; prop: string; field: string; uses?: SchemeUse[] }[] {
    const out: { cls: string; prop: string; field: string; uses?: SchemeUse[] }[] = [];
    for (const s of snap.def?.shapes ?? []) for (const cls of s.targetClasses) {
      profile(cls, '');
      for (const o of s.occurrences) {
        // A forward path of up to three steps whose last step's values are mostly terms.
        if (o.self || o.alternatives || !o.path.length || o.path.length > 3 || o.path.some(st => st.inverse)) continue;
        const list = o.path.length === 1 ? '' : pathKey(o.path.slice(0, -1));
        profile(cls, list);
        const x = profiled(cls, list)?.props.find(p => p.property === o.path[o.path.length - 1].iri);
        if (x && isTerms(x)) out.push({ cls, prop: pathKey(o.path), field: o.field, uses: schemesOf(cls, o.path.map(st => st.iri)) });
      }
    }
    return out;
  }

  /** Term-valued fields whose schemes' terms no reference index covers. */
  function warnings(): Warning[] {
    return termFields().flatMap(f => (f.uses ?? []).filter(u => u.covered < u.terms).map(u => ({ field: f.field, cls: f.cls, scheme: u.scheme, missing: u.terms - u.covered })));
  }

  /** Which index the page shows: the instance index, or the reference index with ?idx=ref. */
  const refMode = () => params().get('idx') === 'ref';
  /** The index the page shows and edits. */
  const cur = () => (refMode() ? snap.ref : snap.def);

  /** Clears the definition, and what the page has open or selected in it. */
  async function emptyIndex(from: Origin) {
    setParams(p => { for (const k of ['open', 'step', 'inv', 'idx', 'ttl']) p.delete(k); });
    unselect();
    classFilter = '';
    editClass = undefined;
    editing = undefined;
    newOpen = false;
    await act(() => b.store.replace([]), from);
  }

  /**
   * Another data source for the builder. Leaving the example, the index starts empty, since the
   * example's classes and fields are not in the reader's data; coming back, the example's full index
   * returns. Between two sources of the reader's own, the index stays.
   */
  async function chooseData(c: DataChoice) {
    const was = hooks.data?.shown;
    if (c.kind !== 'example' && was === 'example' && (snap.def || snap.ref)) await emptyIndex('empty');
    else if (c.kind === 'example' && was !== 'example' && hooks.configUrl) { const u = hooks.configUrl; await act(() => importShipped(b, u), 'shipped'); }
    hooks.data?.choose(c);
  }

  /** Runs one change: Working… while it runs, then a new snapshot, saved, drawn and checked. */
  async function act(f: () => Promise<unknown>, from: Origin = 'edited') {
    if (busy) return;
    busy = true;
    draw();
    try {
      await f();
      status = '';
      origin = from;
    } catch (e) { status = (e as Error).message; }
    try { await refresh(b); await save(b); } catch (e) { status = (e as Error).message; }
    breaches = undefined;
    busy = false;
    draw();
  }

  let checking = false;
  /** The check queries, run in the worker; the bar says Checking… until they answer. */
  async function check() {
    if (breaches || checking || !(snap.def || snap.ref)) return;
    checking = true;
    const quads = snap.quads;
    const found = await b.store.check().catch(e => [{ check: 'check', rule: 'error', focus: '', detail: (e as Error).message }]);
    checking = false;
    if (snap.quads !== quads) { void check(); return; }
    breaches = found;
    if (alive()) draw();
  }

  /** What the reader has typed or opened that a redraw would lose: inputs by form and name, open details, and focus. */
  function keep(): () => void {
    const id = (x: Element) => {
      const f = x.closest<HTMLElement>('form,[data-path]');
      return `${f?.dataset.form ?? ''}|${x.closest<HTMLElement>('[data-class]')?.dataset.class ?? ''}|${f?.closest<HTMLElement>('[data-key]')?.dataset.key ?? f?.dataset.path ?? ''}|${x.getAttribute('name') ?? (x.hasAttribute('data-filter') ? 'filter' : '')}`;
    };
    const sel = 'form input:not([type=checkbox]):not([type=file]), form select, input[data-filter], input[data-cfilter]';
    const values = new Map<string, string>();
    for (const x of el.querySelectorAll<HTMLInputElement | HTMLSelectElement>(sel)) if (!dropForm || !id(x).startsWith(dropForm)) values.set(id(x), x.value);
    dropForm = undefined;
    const open = new Set([...el.querySelectorAll('details[open]')].map(id));
    const active = document.activeElement && el.contains(document.activeElement) ? document.activeElement : undefined;
    const focused = active ? id(active) : undefined;
    const typing = active instanceof HTMLInputElement && active.dataset.fname !== undefined ? { row: active.dataset.fname, value: active.value } : undefined;
    const caret = active instanceof HTMLInputElement && active.type !== 'checkbox' && active.type !== 'file' ? [active.selectionStart, active.selectionEnd] : undefined;
    return () => {
      for (const x of el.querySelectorAll<HTMLInputElement | HTMLSelectElement>(sel)) {
        const v = values.get(id(x));
        if (v !== undefined && (!(x instanceof HTMLSelectElement) || [...x.options].some(o => o.value === v))) x.value = v;
        if (x instanceof HTMLInputElement && x.dataset.filter !== undefined) applyFilter(x);
        if (focused && id(x) === focused) x.focus();
      }
      for (const d of el.querySelectorAll<HTMLDetailsElement>('details')) if (open.has(id(d))) d.open = true;
      // The class filter's value is the page's own, which a tutorial can set.
      const cf = el.querySelector<HTMLInputElement>('input[data-cfilter]');
      if (cf) cf.value = classFilter;
      if (typing) {
        const x = el.querySelector<HTMLInputElement>(`input[data-fname="${CSS.escape(typing.row)}"]`);
        if (x) { x.value = typing.value; x.focus(); showAdd(x); }
      }
      // A redrawn input starts with its caret at 0, so typing into it would write backwards.
      const now = document.activeElement;
      if (caret && now instanceof HTMLInputElement && focused && id(now) === focused) {
        try { now.setSelectionRange(caret[0], caret[1]); } catch { /* the input type has no selection */ }
      }
    };
  }

  /** Hides the rows of a step list whose name does not contain the filter's text. */
  function applyFilter(input: HTMLInputElement) {
    const q = input.value.trim().toLowerCase();
    const list = input.closest('.ib-filter')?.nextElementSibling;
    for (const li of list?.querySelectorAll<HTMLElement>(':scope > .ib-prop') ?? []) li.hidden = !!q && !(li.dataset.name ?? '').toLowerCase().includes(q);
  }

  function draw() {
    if (drawTimer) { clearTimeout(drawTimer); drawTimer = 0; }
    if (!alive()) return;
    const { extras } = snap;
    const ref = refMode();
    const def = cur();
    const ttlOn = params().get('ttl') === '1';
    const restore = keep();
    el.innerHTML = String(html`<div class="doc ib q-room-right${busy ? ' busy' : ''}" aria-busy="${busy}">
      <header class="doc-head ib-head">
        <h1>Index configuration</h1>
        <div class="seg ib-which" role="group" aria-label="Index" title="${INDEX_TIP}">
          <button type="button" data-idx="inst" aria-pressed="${!ref}">Instance index</button>
          <button type="button" data-idx="ref" aria-pressed="${ref}">Reference index</button>
        </div>
      </header>
      ${intro()}
      ${tutorialRow()}
      ${indexPanel(snap.def)}
      ${status && html`<p class="ib-status bad" role="status">${status}</p>`}
      ${columns(def, extras, ref)}
      ${ttlPanel(ttlOn)}
      <button type="button" class="btn sm ib-prefix-fab" data-prefixes title="The prefixes this page uses to write IRIs">Prefixes</button>
    </div>`);
    orderFields();
    restore();
    if (nameFocus && !busy) {
      const x = el.querySelector<HTMLInputElement>(`input[data-fname="${CSS.escape(nameFocus)}"]`);
      nameFocus = undefined;
      if (x) { x.focus(); x.select(); }
    }
    drawLinks();
    void check();
  }

  /** The checks' state for the config.ttl tab: ✓, the number of problems, or … while they run. */
  function checkMark(): { text: string; title: string; bad: boolean } {
    const any = !!(snap.def || snap.ref);
    if (!any) return { text: '', title: '', bad: false };
    if (busy || breaches === undefined) return { text: '…', title: busy ? 'Working' : 'Checking', bad: false };
    const n = breaches.length;
    return n === 0 ? { text: '✓', title: `Checks pass (${b.store.checks.length} check queries)`, bad: false } : { text: `● ${n}`, title: `${n} ${n === 1 ? 'problem' : 'problems'}`, bad: true };
  }

  /** The problems the checks found and the warnings, at the top of the config.ttl drawer. */
  function issues() {
    const warnList = warnings();
    return html`${breaches?.length ? html`<ul class="ib-problems">${breaches.map(x => html`<li title="${`${x.rule}${x.focus ? ` · ${x.focus}` : ''}`}">${x.detail || x.rule}</li>`)}</ul>` : ''}
    ${warnList.length ? html`<ul class="ib-problems ib-warnings">${warnList.map(w => html`<li><span class="ib-chip inst">${fieldOf(w.field)?.name ?? c(w.field)} · ${label(w.cls)}</span> ${link(w.scheme, label(w.scheme))} <span class="muted">${w.missing} ${w.missing === 1 ? 'term' : 'terms'} not in a reference index</span></li>`)}</ul>` : ''}`;
  }

  /** The tutorials, the site's full configuration, and whether the search page's index matches what is here. */
  /** What the page is for, in a few points: the builder is half a teaching tool, so they always show. */
  function intro() {
    const docs = docUrl('index.overview');
    // A page of this site opens in place; anywhere else, in a new tab.
    const here = docs ? new URL(docs, location.href) : undefined;
    const local = here?.origin === location.origin ? here.pathname + here.search + here.hash : undefined;
    return html`<ul class="ib-intro">
      <li>This page is a form for configuring a Jena SHACL Lucene index.</li>
      <li>Choose the classes to index. Each instance of a class becomes one Lucene document.</li>
      <li>Choose the Lucene fields each document holds. A SHACL property path leads from the instance to each field's values. Ticking a property suggests a field by <button type="button" class="link ib-rules" data-rules title="How a ticked property's values give its field's name and type">these rules</button>.</li>
      <li>Fields can be text, keyword, integer, long, double, date and time, or latitude and longitude. Text fields take an analyzer.</li>
      ${docs && html`<li>${local ? html`<a href="${local}" data-nav>Full documentation</a>` : html`<a href="${docs}" target="_blank" rel="noopener">Full documentation</a>`}</li>`}
    </ul>`;
  }

  function tutorialRow() {
    const tuts = hooks.tutorials ?? [];
    return html`<div class="ib-tutorials">
      ${tuts.length > 0 && html`<details class="menu ib-tutmenu"><summary class="btn sm">Tutorials <svg class="i sm" aria-hidden="true"><use href="#i-chev"/></svg></summary>
        <div class="menu-pop" role="menu">${tuts.map((t, i) => html`<button type="button" class="menu-row" role="menuitem" data-tutorial="${i}">${t.title}</button>`)}</div>
      </details>`}
      ${hooks.data && dataMenu(hooks.data)}
      ${classes?.error && html`<span class="ib-dataerr" role="alert">${classes.error}</span>`}
      <span class="spacer"></span>
      ${!!hooks.configUrl && origin !== 'shipped' && !!(snap.def || snap.ref) && html`<span class="tag ib-unserved" title="Edited here. The search page uses the full example, indexed offline; edits change config.ttl only.">Edited</span>`}
      ${!!(snap.def || snap.ref) && html`<button type="button" class="link" data-empty-config title="Start from an index with no classes or fields">Empty</button>`}
      ${!!hooks.configUrl && (hooks.data?.shown ?? 'example') === 'example' && html`<button type="button" class="link" data-reset-config title="Back to the index the search page was built from">Reset</button>`}
      <label class="link ib-upload" title="Import a configuration from your computer and edit it: its text:TextIndexShacl indexes (text:shapes). It replaces the current index. Download the result from config.ttl.">Import config.ttl<input type="file" accept=".ttl,text/turtle" data-upload hidden></label>
    </div>`;
  }

  /** The data menu: the example, files from this computer, or a SPARQL endpoint. */
  function dataMenu(data: NonNullable<BuilderHooks['data']>) {
    const shown = data.shown === 'example' ? 'Birds example' : data.name;
    return html`<details class="menu ib-datamenu"><summary class="btn sm" title="${`The data the classes and properties are read from: ${data.shown === 'example' ? 'the birds example' : data.name}`}">${`Data: ${shown}`} <svg class="i sm" aria-hidden="true"><use href="#i-chev"/></svg></summary>
      <div class="menu-pop ib-datapop" role="menu">
        <button type="button" class="menu-row" role="menuitemradio" aria-checked="${String(data.shown === 'example')}" data-data-example>Birds example</button>
        <label class="menu-row" role="menuitemradio" aria-checked="${String(data.shown === 'files')}" title="One or more files of your instance data: Turtle (.ttl), N-Triples (.nt), RDF/XML (.rdf, .owl, .xml) or JSON-LD (.jsonld, .json). Read in this browser.">Sample data files…<input type="file" multiple accept=".ttl,.nt,.rdf,.owl,.xml,.jsonld,.json" data-data-files hidden></label>
        <form class="ib-endpoint" data-form="endpoint"><input type="url" name="endpoint" placeholder="Your SPARQL endpoint" aria-label="Your SPARQL endpoint" title="An endpoint holding your instance data. It must allow requests from this page (CORS)." value="${data.shown === 'endpoint' ? data.name : ''}" required><button type="submit" class="btn sm">Use</button></form>
      </div>
    </details>`;
  }

  /** The form for a new index, after New index. */
  function indexPanel(def: IndexDefinition | undefined) {
    return newOpen ? newIndexForm(def) : '';
  }

  /** The instance index's settings, which matter only for the downloaded file: shown in the config.ttl panel. */
  function indexSettings(def: IndexDefinition) {
    const { name: service, location: tdb } = snap.service;
    return html`<section class="ib-new ib-index-panel" aria-label="Index">
      <dl class="ib-settings">
        <div><dt>Name</dt><dd>${def.indexId ?? ''}</dd></div>
        <div><dt>IRI</dt><dd class="mono">${link(def.iri)}</dd></div>
        <div><dt title="text:directory">Lucene index</dt><dd class="mono">${def.directory === 'mem' ? 'In memory' : def.directory ?? ''}</dd></div>
        <div><dt title="tdb2:location">TDB2</dt><dd class="mono">${tdb ?? 'In memory'}</dd></div>
        <div><dt title="fuseki:name">Service</dt><dd class="mono">${service ? `/${service}` : ''}</dd></div>
      </dl>
      <div class="ix-actions"><button type="button" class="link" data-new>New index</button></div>
    </section>`;
  }

  function newIndexForm(def: IndexDefinition | undefined) {
    const gen = (k: 'lucene' | 'tdb') => generatedDirectories('name')[k].replace('/name/', '/<name>/');
    return html`<form class="ib-new ix-form" data-form="new" novalidate>
      <div class="ix-row">
        <label class="ix-f"><span title="text:indexId; the IRI is urn:index: and the name">Name</span><input name="name" required autocomplete="off" spellcheck="false"></label>
      </div>
      <details class="ix-more"><summary>More</summary>
        <label class="ix-f"><span title="text:directory. mem: in memory">Lucene index</span><input class="mono" name="directory" autocomplete="off" spellcheck="false"><span class="ib-sug">Suggested: ${gen('lucene')}</span></label>
        <label class="ix-f"><span title="tdb2:location. mem: an in-memory dataset">TDB2</span><input class="mono" name="tdb" autocomplete="off" spellcheck="false"><span class="ib-sug">Suggested: ${gen('tdb')}</span></label>
        <label class="ix-f"><span title="fuseki:name">Service</span><input class="mono" name="service" autocomplete="off" spellcheck="false"><span class="ib-sug">Suggested: the name</span></label>
      </details>
      <div class="ix-actions"><button class="btn" type="submit">Create</button>${def && html`<button type="button" class="link" data-cancel-new>Cancel</button>`}</div>
    </form>`;
  }

  /** The page's two columns: the classes of the index shown on the left, its fields on the right, and the lines between them. */
  function columns(def: IndexDefinition | undefined, extras: NotEditable[], ref: boolean) {
    const shownAs = focus ? label(focus) : pick ? (fieldOf(pick.iri)?.name ?? c(pick.iri)) : '';
    const which = ref ? 'ib-ref' : 'ib-inst';
    return html`${(focus || pick) && html`<div class="ib-selbar" role="status">
        <span>Showing only <strong class="mono">${shownAs}</strong></span>
        <button type="button" class="btn sm" data-clear-sel>Show all</button>
      </div>`}
      <div class="ib-cols ${ref ? 'ref-mode' : 'inst-mode'}">
      <section class="${`ib-panel ${which} ib-left`}" aria-labelledby="ib-h-left">
        <header class="ib-panel-head"><span class="ib-dot" aria-hidden="true"></span><h2 id="ib-h-left" title="The classes in the data. Each instance of an indexed class becomes one Lucene document.">Classes</h2>
          <span class="ib-key">
            <button type="button" class="link ib-ex" data-examples aria-pressed="${flag('ex')}" title="Sample values from the data under each property">${flag('ex') ? 'Hide sample values' : 'Sample values'}</button>
          </span></header>
        ${classView(def, extras)}
      </section>
      <section class="${`ib-panel ib-fieldcol ${which}`}" aria-labelledby="ib-h-fields">
        <header class="ib-panel-head"><span class="ib-dot" aria-hidden="true"></span><h2 id="ib-h-fields" title="The index's Lucene fields: each has a type and flags, and is fed by one or more paths from the classes">Fields</h2></header>
        ${fieldList(def, ref, extras)}
      </section>
      <datalist id="ib-field-names">${(def?.fields ?? []).map(f => html`<option value="${f.name}">${typeLabel(f.type)}</option>`)}</datalist>
      <svg class="ib-links" aria-hidden="true"></svg>
    </div>`;
  }

  /** The fields of `d`, each with its definition and the classes and paths that feed it: only the focused class's, when there is one. */
  function fieldList(d: IndexDefinition | undefined, ref: boolean, extras: NotEditable[]) {
    let fields = [...(d?.fields ?? [])];
    if (!fields.length) return html`<p class="ib-none">None</p>`;
    const fed = (f: Field) => (d?.shapes ?? []).flatMap(s => [
      ...s.occurrences.filter(o => o.field === f.iri).map(o => ({ s, o, n: undefined as Nested | undefined })),
      ...s.nested.flatMap(n => n.occurrences.filter(o => o.field === f.iri).map(o => ({ s, o, n }))),
    ]);
    const selField = pick?.iri;
    const ofClass = (f: Field) => !!focus && fed(f).some(x => x.s.targetClasses.includes(focus!));
    // An instance field whose values are terms the reference index holds names their term sets: the link between the two indexes is in the data.
    const termUses = ref ? [] : termFields();
    const termSets = (f: Field) => [...new Set(termUses.filter(t => t.field === f.iri).flatMap(t => (t.uses ?? []).filter(u => u.covered > 0).map(u => u.scheme)))];
    if (focus) fields = fields.filter(ofClass);
    if (pick) fields = fields.filter(f => f.iri === pick!.iri);
    if (!fields.length) return html`<p class="ib-none">None</p>`;
    return html`<ul class="ib-fields">${fields.map(f => {
      const locked = extras.some(x => x.owner === f.iri);
      const flags = FIELD_FLAGS.filter(([k, , dflt]) => (f.flags[k] ?? dflt) !== dflt || (k === 'facetable' && f.flags[k]));
      const dim = selField && selField !== f.iri;
      return html`<li class="${`ib-field ${ref ? 'ref' : 'inst'}${selField === f.iri ? ' sel' : ''}${dim ? ' dim' : ''}`}" data-field-iri="${f.iri}" data-field-name="${f.name}">
      <div class="ib-fhead">
        <button type="button" class="link ib-fname" data-select-field="${f.iri}" title="${f.iri}" aria-pressed="${selField === f.iri}">${f.name}</button>
        <span class="muted">${typeLabel(f.type)}</span>
        ${flags.map(([k, l, dflt]) => html`<span class="tag" title="${`idx:${k}`}">${(f.flags[k] ?? dflt) ? l.toLowerCase() : `not ${l.toLowerCase()}`}</span>`)}
        ${f.analyzer && html`<span class="tag" title="idx:analyzer">${c(analyzerClass(f.analyzer) ?? f.analyzer)}</span>`}
        ${termSets(f).map(sc => html`<button type="button" class="ib-chip ref ib-termchip" data-idx="ref" title="${`Suggested from sample values: they are terms of ${label(sc)}, which the reference index holds. Nothing in the configuration links the two; a search page's design can look terms up there by label and filter this field by their IRIs.`}">Terms from ${label(sc)}</button>`)}
        ${notEditableTag(f.iri, extras)}
        ${!locked && editing !== f.iri && html`<button type="button" class="link ib-edit" data-edit-field="${f.iri}">Edit</button>`}
      </div>
      ${editing === f.iri && html`<div class="ib-feditor">${fieldEditor(f, { compact: c, analyzerClass })}</div>`}
      <ul class="ib-fed">${fed(f).filter(x => !focus || x.s.targetClasses.includes(focus)).map(({ s, o, n }) => html`<li>
        <span>${s.targetClasses.map(t => label(t)).join(', ')}</span> <span class="muted">←</span> <span>${n && html`${pathLinks({ path: n.joinPath, self: false })} <span class="muted" title="Nested records">{ }</span> `}${pathLinks(o)}</span>
        ${n ? html`<button type="button" class="link danger" data-nunbind="${n.iri}" data-field="${f.iri}">Remove</button>`
          : html`<button type="button" class="link danger" data-unbind="${s.iri}" data-field="${f.iri}">Remove</button>`}
      </li>`)}</ul>
    </li>`; })}</ul>`;
  }

  /** Puts the selected class's fields in the order of the rows that feed them, so the lines do not cross. draw() calls it before the browser paints, so the cards never show in another order first. */
  function orderFields() {
    const list = el.querySelector<HTMLElement>('.ib-cols .ib-fieldcol .ib-fields');
    const card = focus ? el.querySelector<HTMLElement>(`.ib-cols .ib-left .ib-card[data-class="${CSS.escape(focus)}"]`) : undefined;
    if (!card || !list) return;
    const firstRow = new Map<string, number>();
    card.querySelectorAll<HTMLElement>('[data-link]').forEach((r, i) => { if (!firstRow.has(r.dataset.link!)) firstRow.set(r.dataset.link!, i); });
    const items = [...list.children] as HTMLElement[];
    items.sort((a, z) => (firstRow.get(a.dataset.fieldIri!) ?? 1e9) - (firstRow.get(z.dataset.fieldIri!) ?? 1e9));
    list.append(...items);
  }

  /** Lines from each path that feeds a field to the field: for the picked field or path, else for the focused class's paths. */
  function drawLinks() {
    const cols = el.querySelector<HTMLElement>('.ib-cols');
    const svg = cols?.querySelector<SVGSVGElement>('svg.ib-links');
    if (!cols || !svg) return;
    svg.innerHTML = '';
    const list = cols.querySelector<HTMLElement>('.ib-fieldcol .ib-fields');
    if ((!focus && !pick) || matchMedia('(max-width: 760px)').matches) return;
    const left = cols.querySelector<HTMLElement>('.ib-left');
    const card = focus ? left?.querySelector<HTMLElement>(`.ib-card[data-class="${CSS.escape(focus)}"]`) : undefined;
    const box = cols.getBoundingClientRect();
    svg.setAttribute('width', String(box.width));
    svg.setAttribute('height', String(box.height));
    let rows: HTMLElement[];
    if (pick?.kind === 'path') rows = [...cols.querySelectorAll<HTMLElement>(`[data-link="${CSS.escape(pick.iri)}"]`)].filter(r => r.querySelector(`[data-shape="${CSS.escape(pick!.shape ?? '')}"]`));
    else if (pick) {
      // Each class that feeds the field: from its rows when shown, else from its header.
      const f = pick.iri;
      rows = [...(left?.querySelectorAll<HTMLElement>('.ib-card.indexed:not(.dim):not([hidden])') ?? [])].flatMap(c2 => {
        const own = [...c2.querySelectorAll<HTMLElement>(`[data-link="${CSS.escape(f)}"]`)];
        if (own.length) return own;
        const head = c2.querySelector<HTMLElement>('.ib-card-head');
        if (head) head.dataset.link = f;
        return head ? [head] : [];
      });
    } else rows = card ? [...card.querySelectorAll<HTMLElement>('[data-link]')] : [];
    const lr = left?.getBoundingClientRect();
    const out: string[] = [];
    for (const row of rows) {
      const f = row.dataset.link;
      const target = f && cols.querySelector<HTMLElement>(`.ib-fieldcol [data-field-iri="${CSS.escape(f)}"]`);
      const a = row.getBoundingClientRect();
      if (!target || !lr || a.height === 0 || row.closest('[hidden]')) continue;
      const t = target.getBoundingClientRect();
      const x1 = lr.right - box.left, y1 = a.top - box.top + Math.min(a.height / 2, 14);
      const x2 = t.left - box.left, y2 = t.top - box.top + 18;
      const dx = Math.max(24, (x2 - x1) / 2);
      out.push(`<path d="M${x1} ${y1} C${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}"/><circle cx="${x1}" cy="${y1}" r="3"/><circle cx="${x2}" cy="${y2}" r="3"/>`);
    }
    svg.innerHTML = out.join('');
  }

  function shapeFor(def: IndexDefinition | undefined, cls: string): Shape | undefined {
    return def?.shapes.find(s => s.targetClasses.includes(cls));
  }

  function notEditableTag(owner: string, extras: NotEditable[]) {
    const mine = extras.filter(x => x.owner === owner);
    return mine.length > 0 && html`<span class="tag ib-ne" title="${mine.map(x => c(x.predicate)).join(', ')}">not editable here</span>`;
  }

  function classView(def: IndexDefinition | undefined, extras: NotEditable[]) {
    if (!hooks.source) return html`<p class="empty"><a href="/open" data-nav>Open data</a></p>`;
    // The error is shown beside the data menu, where the data was chosen.
    if (classes?.error) return html`<p class="empty">No classes</p>`;
    if (!classes?.rows) return html`<p class="empty">Loading…</p>`;
    // Classes that describe the data, such as owl:Class or sh:NodeShape, are left out unless indexed.
    const rows: ClassRow[] = classes.rows.filter(r => !META_NS.some(ns => r.iri.startsWith(ns)) || shapeFor(def, r.iri));
    // Shapes for classes the source does not have stay visible, so they can be skipped.
    for (const s of def?.shapes ?? []) for (const t of s.targetClasses) if (!rows.some(r => r.iri === t)) rows.push({ iri: t, instances: 0 });
    if (!rows.length) return html`<p class="empty">No classes</p>`;
    // Indexed classes first, each group by instance count as the source lists them.
    rows.sort((a, z) => Number(!!shapeFor(def, z.iri)) - Number(!!shapeFor(def, a.iri)));
    return html`<label class="ib-filter ib-cfilter"><span>Filter classes</span><input type="search" name="cfilter" data-cfilter value="${classFilter}" autocomplete="off" spellcheck="false" aria-label="Filter classes"></label>
      <div class="ib-cards">${rows.map(r => card(r, def, editClass === r.iri, extras))}</div>`;
  }

  /** Whether the class list's filter shows a class: its label or IRI contains one of the filter's words. */
  function classShown(iri: string, name = `${label(iri)} ${labels.get(iri) ?? ''}`): boolean {
    const words = classFilter.toLowerCase().split(/\s+/).filter(Boolean);
    return !words.length || words.some(w => name.toLowerCase().includes(w) || iri.toLowerCase().includes(w));
  }

  function card(r: ClassRow, def: IndexDefinition | undefined, expanded: boolean, extras: NotEditable[]) {
    // A class the reference index's shapes target, such as skos:Concept, is indexed there.
    // Indexed classes always show: the list then reads as the index, with the filter narrowing the rest.
    const hide = !classShown(r.iri) && !shapeFor(def, r.iri);
    if (!refMode() && targets().includes(r.iri) && !shapeFor(def, r.iri)) return html`<article class="ib-card ib-covered" data-class="${r.iri}" data-name="${label(r.iri)}"${(hide || !!pick || !!focus) && html` hidden`}>
      <header class="ib-card-head">
        <div class="ib-title"><span class="ib-label">${link(r.iri, label(r.iri))}</span></div>
        <span class="ib-count" title="Instances">${r.instances.toLocaleString()}</span>
        <span class="ib-chip ref">In the reference index</span>
      </header>
    </article>`;
    const shape = shapeFor(def, r.iri);
    if (expanded) profile(r.iri, '');
    const bound = shape?.occurrences.length ?? 0;
    const selField = pick?.iri;
    const feeds = !!shape && (shape.occurrences.some(o => o.field === selField) || shape.nested.some(n => n.occurrences.some(o => o.field === selField)));
    // A picked field narrows the list to the classes that feed it.
    const narrowed = (!!selField && !feeds) || (!!focus && focus !== r.iri);
    const cardCls = `ib-card${shape ? ' indexed' : ''}${focus === r.iri ? ' sel' : ''}${expanded ? ' editing' : ''}`;
    return html`<article class="${cardCls}" data-class="${r.iri}" data-name="${label(r.iri)}"${(hide || narrowed) && html` hidden`}>
      <header class="ib-card-head">
        <div class="ib-title"><button type="button" class="link ib-label" data-select-class="${r.iri}" title="${tip(r.iri)}" aria-pressed="${focus === r.iri}">${label(r.iri)}</button></div>
        <span class="ib-count" title="Instances">${r.instances.toLocaleString()}</span>
        <button type="button" class="link ib-cedit" data-edit-class="${r.iri}" aria-expanded="${expanded}" title="${expanded ? 'Close the property list' : 'Every property of the class, to index, follow or nest'}">${expanded ? 'Done' : 'Edit'}</button>
        ${html`<div class="seg ib-choice" role="group" aria-label="${`Index ${label(r.iri)}`}">
          <button type="button" data-index="${r.iri}" aria-pressed="${!!shape}">Index</button>
          <button type="button" data-skip="${r.iri}" aria-pressed="${!shape}">Skip</button>
        </div>`}
      </header>
      <div class="ib-meta">
        ${expanded && r.example && html`<span class="ib-eg"><span class="muted">e.g.</span> <a href="${`/resource?iri=${encodeURIComponent(r.example)}`}" data-nav title="${r.example}">${label(r.example)}</a></span>`}
        ${expanded && shape && bound > 0 && html`<span class="tag">${bound} ${bound === 1 ? 'field' : 'fields'}</span>`}
        ${shape && notEditableTag(shape.iri, extras)}
      </div>
      ${refMode() && shape && r.iri === SKOS_CONCEPT && usedBy()}
      ${expanded ? cardBody(r, def, shape) : shape && compactBody(shape)}
    </article>`;
  }

  /** An indexed class not open for editing: each field it feeds and the path, one line each; only the picked field's, when there is one. */
  function compactBody(shape: Shape) {
    const rows = [
      ...shape.occurrences.map(o => ({ o, n: undefined as Nested | undefined })),
      ...shape.nested.flatMap(n => n.occurrences.map(o => ({ o, n }))),
    ];
    if (!rows.length) return '';
    const selField = pick?.iri;
    return html`<ul class="ib-compact">${rows.map(({ o, n }) => {
      const on = pick?.kind === 'path' ? pick.shape === shape.iri && pick.iri === o.field : selField === o.field;
      const samples = flag('ex') && !n ? samplesOf(shape.targetClasses[0], o) : [];
      return html`<li class="${`ib-crow${on ? ' on' : ''}`}" data-link="${o.field}"${selField && !on && html` hidden`}>
        <button type="button" class="link ib-fieldname" data-select-field="${o.field}" title="${o.field}">${fieldOf(o.field)?.name ?? c(o.field)}</button>
        ${samples.length > 0 && sampleValue(samples[0], 'ib-csamples')}
        <button type="button" class="link ib-cpath" data-select-path="${o.field}" data-shape="${shape.iri}" title="Show in config.ttl">${n && html`${pathLinks({ path: n.joinPath, self: false })} { } `}${o.self ? 'the entity itself' : o.alternatives ? o.alternatives.map(a => label(a)).join(' | ') : o.path.map(st => `${st.inverse ? '‹ ' : ''}${label(st.iri)}`).join(' › ')}</button>
      </li>`;
    })}</ul>`;
  }

  /** Sample values of a forward path from a class, from the profile of the list its last step is in; loaded on request. */
  function samplesOf(cls: string | undefined, o: Occurrence): string[] {
    if (!cls || o.self || o.alternatives || !o.path.length || o.path.some(st => st.inverse)) return [];
    const list = o.path.length === 1 ? '' : pathKey(o.path.slice(0, -1));
    profile(cls, list);
    const x = profiled(cls, list)?.props.find(pp => pp.property === o.path[o.path.length - 1].iri);
    return x?.samples ?? [];
  }

  /** One sample value: an IRI as a prefixed name, linked; a literal cut to one line by the stylesheet. The full value is on hover. */
  function sampleValue(v: string, cls = '') {
    return html`<span class="${`ib-samples muted ${cls}`}" title="${v}">${/^https?:/.test(v) ? link(v) : v}</span>`;
  }

  function cardBody(r: ClassRow, def: IndexDefinition | undefined, shape: Shape | undefined) {
    const p = profiles.get(`${r.iri}|`);
    if (!p || p === 'loading') return html`<p class="empty ib-body">Profiling…</p>`;
    if ('error' in p) return html`<p class="empty ib-body">${p.error}</p>`;
    const invOpen = listed('inv').has(r.iri);
    if (invOpen) profile(r.iri, 'inv');
    // Bindings the rows do not show, such as paths from an uploaded file.
    const shown = (o: { path: Step[] }) => o.path.length === 1 && !o.path[0].inverse && p.props.some(x => x.property === o.path[0].iri);
    const others = (shape?.occurrences ?? []).filter(o => !shown(o) && !o.self && (o.alternatives || (o.path.length > 0 && !rowShown(r.iri, o.path))));
    return html`<div class="ib-body">
      <div class="ib-sub muted"><span title="${`The first ${SAMPLE_SIZE.toLocaleString()} instances at most`}">${p.sampled.toLocaleString()} sampled</span>
        <button type="button" class="link" data-inv="${r.iri}" aria-expanded="${invOpen}" title="Properties of other resources that point at these instances">Linked from ‹</button></div>
      <div class="ib-props-head ib-cols-head muted"><span></span><span>Field</span><span>Property path <span class="muted" title="Share of instances that have it · kind of value · distinct values">· share · kind · distinct</span></span></div>
      ${stepList(r.iri, [], p, def, shape)}
      ${invOpen && html`<div class="ib-next ib-inverse">${listOf(r.iri, 'inv', [], def, shape, true)}</div>`}
      ${others.length > 0 && html`<ul class="ib-props ib-others">${others.map(o => html`<li class="ib-prop ib-path-row" data-link="${o.field}">
        ${fieldChip(o.field)}<span>${pathLinks(o)}</span>
        <button type="button" class="link danger" data-unbind="${shape!.iri}" data-field="${o.field}">Remove</button>
      </li>`)}</ul>`}
      ${shape && structures(r.iri, shape, def)}
    </div>`;
  }

  /** A shape's hierarchies and nested blocks. */
  function structures(cls: string, shape: Shape, def: IndexDefinition | undefined) {
    const own = [...new Set(shape.occurrences.map(o => o.field))];
    return html`<div class="ib-props-head muted"><span>Hierarchies</span><span></span>
        <button type="button" class="link" data-hadd="${shape.iri}" title="A facet whose values nest, such as order › family › genus">Add</button></div>
      ${shape.hierarchies.map(h => hierRow(shape.iri, h))}
      ${hierForm === shape.iri && hierEditor(shape.iri, own)}
      ${shape.nested.length > 0 && html`<div class="ib-props-head muted"><span>Nested records</span>
        <span title="Records reached from each instance by a path. A filter's clauses on one block's fields must hold on the same record"></span></div>`}
      ${shape.nested.map(n => nestedBlock(cls, n, def))}`;
  }

  function hierRow(owner: string, h: Hierarchy) {
    return html`<div class="ib-hier">
      <span class="muted" title="${h.dimension ?? 'Unnamed: luc:facet names it by its levels'}">${h.dimension ? label(h.dimension) : 'unnamed'}</span>
      <span>${h.levels.map((l, i) => html`${i > 0 && html` <span class="muted">›</span> `}${fieldChip(l)}`)}</span>
      <button type="button" class="link danger" data-hrm="${owner}" data-dim="${h.dimension ?? ''}">Remove</button>
    </div>`;
  }

  function hierEditor(owner: string, fields: string[]) {
    const opts = (req: boolean) => html`<select name="level"${req && html` required`}><option value="">${req ? '' : '—'}</option>${fields.map(f => html`<option value="${f}">${fieldOf(f)?.name ?? c(f)}</option>`)}</select>`;
    return html`<form class="ix-form ib-hier-form" data-form="hierarchy" data-owner="${owner}" novalidate>
      <label class="ix-f"><span title="Names the hierarchy in luc:facet; empty leaves it unnamed">Name</span><input name="name" autocomplete="off" spellcheck="false"></label>
      <div class="ix-row"><span class="muted" title="Broadest first">Levels</span>${opts(true)}${opts(true)}${opts(false)}${opts(false)}${opts(false)}</div>
      <div class="ix-actions"><button class="btn" type="submit">Add</button><button class="link" type="button" data-hcancel>Cancel</button></div>
    </form>`;
  }

  /** A nested block: its join path, its fields with their paths from the record, its hierarchies, and the record's properties to tick. */
  function nestedBlock(cls: string, n: Nested, def: IndexDefinition | undefined) {
    const jkey = pathKey(n.joinPath);
    profile(cls, jkey);
    const p = profiles.get(`${cls}|${jkey}`);
    const one = (prop: string) => n.occurrences.find(o => o.path.length === 1 && !o.path[0].inverse && o.path[0].iri === prop);
    const deeper = n.occurrences.filter(o => !(o.path.length === 1 && !o.path[0].inverse));
    return html`<div class="ib-nested">
      <div class="ib-hier"><span class="muted">Linked by</span> <span>${pathLinks({ path: n.joinPath, self: false })}</span>
        <button type="button" class="link" data-hadd="${n.iri}">Add hierarchy</button>
        <button type="button" class="link danger" data-nrm="${n.iri}">Remove</button></div>
      ${deeper.length > 0 && html`<ul class="ib-props ib-others">${deeper.map(o => html`<li class="ib-prop ib-path-row" data-link="${o.field}">
        ${fieldChip(o.field)}<span>${pathLinks(o)}</span>
        <button type="button" class="link danger" data-nunbind="${n.iri}" data-field="${o.field}">Remove</button></li>`)}</ul>`}
      ${n.hierarchies.map(h => hierRow(n.iri, h))}
      ${hierForm === n.iri && hierEditor(n.iri, [...new Set(n.occurrences.map(o => o.field))])}
      ${!p || p === 'loading' ? html`<p class="empty">Profiling…</p>` : 'error' in p ? html`<p class="empty">${p.error}</p>` : html`<ul class="ib-props">${p.props.map(x => {
        const occ = one(x.property);
        return html`<li class="ib-prop${occ ? ' bound' : ''}"${occ && html` data-link="${occ.field}"`}>
          <label class="ib-tick"><input type="checkbox" aria-label="${`Index ${label(x.property)} of each record`}" data-nbind="${n.iri}" data-prop="${x.property}" data-cls="${cls}" data-jkey="${jkey}"${occ && html` checked`}></label>
          <div class="ib-pfield">${occ && html`<button type="button" class="link ib-fieldname" data-select-field="${occ.field}">${fieldOf(occ.field)?.name ?? c(occ.field)}</button>`}</div>
          <div class="ib-pmain"><div class="ib-pname"><span title="${x.property}">${label(x.property)}</span></div>
            <div class="ib-pstats muted"><span>${pct(x.subjects, p.sampled)} · ${kindOf(x)} · ${x.distinct.toLocaleString()}</span></div></div>
        </li>`;
      })}</ul>`}
    </div>`;
  }

  /** Whether a path's row is on screen: its step list is open, so its own row shows the binding. */
  function rowShown(cls: string, path: Step[]): boolean {
    if (path.length === 1) return path[0].inverse ? listed('inv').has(cls) && !!profiled(cls, 'inv') : !!profiled(cls, '');
    const before = path.slice(0, -1);
    return !!profiled(cls, pathKey(before)) && (listed('step').has(`${cls}|${pathKey(before)}`) || before.length > 0) && rowShown(cls, before);
  }

  /** The rows of a profiled list, with a filter box when it is long. */
  function stepList(cls: string, path: Step[], p: Profile, def: IndexDefinition | undefined, shape: Shape | undefined, inverse = false) {
    return html`${p.props.length > FILTER_FROM && html`<label class="ib-filter"><span>Filter</span><input type="search" data-filter autocomplete="off" spellcheck="false"></label>`}<ul class="ib-props">${p.props.map(x => propRow(cls, [...path, { iri: x.property, inverse }], x, p.sampled, def, shape))}</ul>`;
  }

  /** The list after a path: Profiling…, an error, None, or its rows. */
  function listOf(cls: string, list: string, path: Step[], def: IndexDefinition | undefined, shape: Shape | undefined, inverse = false) {
    const p = profiles.get(`${cls}|${list}`);
    if (!p || p === 'loading') return html`<p class="empty">Profiling…</p>`;
    if ('error' in p) return html`<p class="empty">${p.error}</p>`;
    if (!p.props.length) return html`<p class="empty">None</p>`;
    return stepList(cls, path, p, def, shape, inverse);
  }

  function fieldOf(iri: string): Field | undefined {
    return snap.def?.fields.find(f => f.iri === iri) ?? snap.ref?.fields.find(f => f.iri === iri);
  }

  /** A field as a chip, in the colour of the index that holds it. */
  function fieldChip(iri: string) {
    const f = fieldOf(iri);
    const ref = !!snap.ref?.fields.some(x => x.iri === iri) && !snap.def?.fields.some(x => x.iri === iri);
    return html`<span class="ib-chip ${ref ? 'ref' : 'inst'}" title="${iri}">${f?.name || c(iri)}${f && html` · ${typeLabel(f.type)}`}</span>`;
  }

  function propRow(cls: string, path: Step[], x: ValueProfile, sampled: number, def: IndexDefinition | undefined, shape: Shape | undefined): ReturnType<typeof html> {
    const key = pathKey(path);
    const occ = shape?.occurrences.find(o => !o.self && samePath(o.path, path));
    const kind = kindOf(x);
    const last = path[path.length - 1];
    // A blank node has nothing to show but its properties, so they are listed at once.
    const blank = kind === 'blank node';
    // A path can continue through any resource value, terms included, except a class.
    const canStep = last.iri !== RDF_TYPE && x.iris + x.blanks > 0 && path.length < 3 && !(path[0].inverse && path.length >= 2);
    // A class's instances that all carry the same types: a type field filters by class only across shapes.
    const sameTypes = path.length === 1 && last.iri === RDF_TYPE && x.subjects === sampled && x.values === x.distinct * x.subjects;
    const field = occ ? fieldOf(occ.field) : undefined;
    const rowKey = `${cls}|${key}`;
    const stepOpen = canStep && (blank || listed('step').has(`${cls}|${key}`));
    if (stepOpen) profile(cls, key);
    const examples = flag('ex') && x.samples.length > 0;
    const stepName = (s: Step) => `${s.inverse ? '‹ ' : ''}${label(s.iri)}`;
    const name = path.map(stepName).join(' › ');
    // A row reads tick, field, path: the field is named only once the path feeds it, and the path sits beside the fields column, where a line joins it to the field.
    const selField = pick?.iri;
    return html`<li class="${`ib-prop${occ ? ' bound' : ''}${selField && occ?.field !== selField ? ' dim' : ''}`}" data-path="${key}" data-name="${name}"${occ && html` data-link="${occ.field}"`}>
      <label class="ib-tick" title="${shape ? (occ ? 'Unbind' : 'Bind') : 'Index the class first'}"><input type="checkbox" aria-label="${`Index ${name}`}" data-bind="${key}" data-cls="${cls}"${occ && html` checked`}${!shape && html` disabled`}></label>
      <div class="ib-pfield">
        ${occ && html`<input class="ib-fname-input" name="fname" data-fname="${rowKey}" list="ib-field-names" value="${field?.name ?? c(occ.field)}" title="${occ.field}" aria-label="${`Field for ${name}`}" autocomplete="off" spellcheck="false"><button type="button" class="btn sm ib-addfield" data-addfield="${rowKey}" hidden>Add field</button>`}
      </div>
      <div class="ib-pmain">
        <div class="ib-pname">${path.length > 1 && html`<span class="muted">${path.slice(0, -1).map(stepName).join(' › ')} › </span>`}${last.inverse ? '‹ ' : ''}${occ && shape ? html`<button type="button" class="link ib-cpath" data-select-path="${occ.field}" data-shape="${shape.iri}" title="${`${tip(last.iri)}\nShow in config.ttl`}">${label(last.iri)}</button>` : html`<span title="${tip(last.iri)}">${label(last.iri)}</span>`}${sameTypes && html` <span class="tag" title="Every instance has the same classes. Index rdf:type to filter or count by class across several classes.">same on all</span>`}</div>
        <div class="ib-pstats" title="${`${x.subjects} of ${sampled} have it · ${x.values} values · ${x.distinct} distinct${x.literals ? ` · about ${Math.round(x.meanLength)} characters` : ''}`}">
          <span>${pct(x.subjects, sampled)} · ${kind} · ${x.distinct.toLocaleString()}</span>
          ${canStep && !blank && html`<button type="button" class="link ib-step" data-step="${rowKey}" aria-expanded="${stepOpen}" title="Index a property of the values: a path of several steps">${stepOpen ? 'Hide' : 'Follow'} ›</button>`}
          ${canStep && shape && path.length === 1 && !shape.nested.some(nb => samePath(nb.joinPath, path)) && html`<button type="button" class="link" data-nest="${rowKey}" title="Index the linked resources as nested records, so a filter's clauses hold on the same record">Nest</button>`}
          ${occ && termOffer(cls, key, x, occ.field)}
        </div>
        ${examples && sampleValue(x.samples[0])}
      </div>
      ${stepOpen && html`<div class="ib-next">${listOf(cls, key, path, def, shape, false)}</div>`}
    </li>`;
  }

  /**
   * The suggested field for a row: a field another class already feeds from the same path; else a
   * field of the same kind another class feeds by another path, so labels share one text field and
   * geometries one geometry field; else the rule's.
   */
  function suggested(cls: string, key: string, x: ValueProfile, def: IndexDefinition | undefined): { existing?: Field; why?: string; spec: FieldSpec; sug?: FieldSuggestion } {
    const same = def?.shapes.flatMap(s => s.occurrences).find(o => !o.self && pathKey(o.path) === key)?.field;
    const existing = same ? fieldOf(same) : undefined;
    if (existing) return { existing, why: `same path on another class → ${existing.name}`, spec: { name: existing.name, type: existing.type } };
    const path = parsePath(key);
    let sug = suggestField(x);
    const kin = fieldOfSameKind(def, path, sug.type);
    if (kin) return { existing: kin, why: `${sug.reason}, as ${kin.name} on another class → ${kin.name}`, spec: { name: kin.name, type: kin.type } };
    // A step before the last with more values than resources gives each focus several values.
    if (!sug.multiValued && path.slice(0, -1).some((_, i) => {
      const list = i === 0 ? (path[0].inverse ? 'inv' : '') : pathKey(path.slice(0, i));
      const step = profiled(cls, list)?.props.find(p => p.property === path[i].iri);
      return !!step && step.values > step.subjects;
    })) sug = { ...sug, multiValued: true };
    return { spec: specFrom(fieldNameFor(path.map(s => s.iri), def?.fields.map(f => f.name) ?? []), sug), sug };
  }

  /** An unbound row's suggested field, greyed: the name, with the type and the rule on hover. A click opens the field editor to bind it. */

  /** The field editor's starting values for a row: the suggestion's. */
  function exampleOf(cls: string, key: string, x: ValueProfile, def: IndexDefinition | undefined): Record<string, string[]> {
    const { spec } = suggested(cls, key, x, def);
    const out: Record<string, string[]> = { fieldName: [spec.name], fieldType: [spec.type] };
    for (const [k, , d] of FIELD_FLAGS) {
      const v = (spec as unknown as Record<string, boolean | undefined>)[k];
      if (v !== undefined && v !== d) out[k] = [String(v)];
    }
    return out;
  }

  /** On a bound row whose values are controlled terms: the term sets they are in, or the offer to index them for lookup. */
  function termOffer(cls: string, key: string, x: ValueProfile, field: string) {
    const path = parsePath(key);
    if (refMode() || !isTerms(x) || path.length !== 1 || path[0].inverse) return '';
    if (!snap.ref) return html`<button type="button" class="ib-offer" data-terms="${key}" data-cls="${cls}" data-field="${field}">Index these terms for lookup?</button>`;
    // With a reference index, the schemes it covers; one it does not is a warning in the bar.
    const covered = (schemesOf(cls, [path[0].iri]) ?? []).filter(u => u.covered >= u.terms);
    return covered.length > 0 && html`<span class="ib-chip ref" title="In the reference index">→ ${covered.map(u => label(u.scheme)).join(', ')}</span>`;
  }

  /** On the reference index's skos:Concept card: each scheme whose terms it holds, with the instance fields whose values are in it. */
  function usedBy() {
    const uses = termFields();
    const schemes = [...new Set(uses.flatMap(f => (f.uses ?? []).filter(u => u.covered > 0).map(u => u.scheme)))].sort();
    if (!schemes.length) return '';
    const fields = new Set(uses.filter(f => f.uses?.some(u => u.covered > 0)).map(f => f.field));
    return html`<details class="ib-used"><summary class="muted" title="Instance fields whose sample values are terms this index holds: suggested from the data, not a link in the configuration">Used by ${fields.size} ${fields.size === 1 ? 'field' : 'fields'}</summary>
      <ul>${schemes.map(sc => html`<li>
        <span class="muted" title="${tip(sc)}">${label(sc)}</span>
        ${uses.filter(f => f.uses?.some(u => u.scheme === sc && u.covered > 0)).map(u => html`<span class="ib-chip inst" title="${u.field}">${fieldOf(u.field)?.name ?? c(u.field)} · ${label(u.cls)}</span>`)}
      </li>`)}</ul></details>`;
  }

  /** config.ttl as built, in a drawer at the window's right edge: each block highlighted and marked with the colour of the index it belongs to. */
  function ttlPanel(open: boolean) {
    const mark = checkMark();
    // Closed, the panel is its tab alone: its highlighted lines are built when it opens.
    if (!open) return html`<section class="q-drawer q-hits ib-ttl" aria-label="config.ttl">
      <button class="${`q-tab${mark.bad ? ' bad' : ''}`}" type="button" data-ttl aria-expanded="false" title="${mark.title}">config.ttl${mark.text && ` ${mark.text}`}</button>
      <div class="q-body"></div>
    </section>`;
    const inst = new Set<string>(), ref = new Set<string>();
    const add = (set: Set<string>, d?: IndexDefinition) => {
      if (!d) return;
      set.add(d.iri);
      for (const s of d.shapes) set.add(s.iri);
      for (const f of d.fields) set.add(f.iri);
    };
    add(inst, snap.def);
    add(ref, snap.ref);
    // A block starts with its subject as the writer names it: a prefixed name, <iri>, or <#local>.
    // The prefixes config.ttl is written with, the file's own included, such as : for <#>.
    const written = Object.entries({ ...DEFINITION_PREFIXES, ...registryPrefixes(), ...b.prefixes });
    const writtenAs = (i: string) => written.filter(([, ns]) => ns && i.startsWith(ns) && /^[\w.-]*$/.test(i.slice(ns.length))).map(([p, ns]) => `${p}:${i.slice(ns.length)}`);
    const names = (set: Set<string>) => new Set([...set].flatMap(i => [compact(i), `<${i}>`, c(i), ...writtenAs(i)]));
    const instNames = names(inst), refNames = names(ref);
    const named = (iri: string) => [...names(new Set([iri]))];
    // The lines the picked class, field or path is written on: a shape's or field's whole block, and the property shapes that feed a field.
    const marked = (subject: string, text: string): Set<number> => {
      const all = () => new Set(text.split('\n').map((_, i) => i));
      // The shown index's shapes first: a class both indexes target is marked in the one on screen.
      const shapes = [...(cur()?.shapes ?? []), ...(snap.def?.shapes ?? []), ...(snap.ref?.shapes ?? [])];
      if (!pick) {
        const sh = focus ? shapes.find(x => x.targetClasses.includes(focus!)) : undefined;
        return sh && named(sh.iri).includes(subject) ? all() : new Set();
      }
      if (pick.kind === 'field' && named(pick.iri).includes(subject)) return all();
      const inShape = pick.kind === 'path' ? shapes.find(x => x.iri === pick!.shape) : undefined;
      if (pick.kind === 'path' && (!inShape || !named(inShape.iri).includes(subject))) return new Set();
      return occurrenceLines(text, named(pick.iri));
    };
    const blocks = snap.ttl.split(/\n\n+/);
    return html`<section class="${`q-drawer q-hits ib-ttl${open ? ' open' : ''}`}" aria-label="config.ttl">
      <button class="${`q-tab${mark.bad ? ' bad' : ''}`}" type="button" data-ttl aria-expanded="${String(open)}" title="${mark.title}">config.ttl${mark.text && ` ${mark.text}`}</button>
      <div class="q-body">
        <header class="ib-panel-head"><h2>config.ttl</h2>
          <button type="button" class="btn" data-download${!snap.ttl && html` disabled`}>Download</button></header>
        ${issues()}
        ${snap.def && indexSettings(snap.def)}
        ${snap.ttl ? html`<pre class="ib-ttl-text sq">${blocks.map(bl => {
          const subject = bl.split(/\s/)[0];
          const cls = refNames.has(subject) ? 'ref' : instNames.has(subject) ? 'inst' : '';
          const hl = marked(subject, bl);
          return html`<span class="ib-ttl-block ${cls}">${unsafe(highlightTurtleLines(bl).map((line, i) => `<span class="ib-ttl-line${hl.has(i) ? ' hl' : ''}">${line}</span>`).join(''))}\n</span>`;
        })}</pre>` : html`<p class="ib-none">None</p>`}
      </div>
    </section>`;
  }

  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([snap.ttl], { type: 'text/turtle' }));
    a.download = 'config.ttl';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /** Makes the reference index, when there is none, fed from the label properties the source's concepts have. */
  async function ensureReference(): Promise<string> {
    if (!hooks.runner) throw new Error('No data');
    const termProps = await hooks.runner.select('wrybill-profile-properties', {
      tables: [{ vars: ['class'], rows: [{ class: { type: 'uri', value: SKOS_CONCEPT } }] }], limits: { 1: SAMPLE_SIZE },
    }).catch(() => [] as Row[]);
    return ensureReferenceIndex(b, termProps.map(r => r.p!.value).filter(p => TERM_LABELS.includes(p)));
  }

  /** Indexes the terms a field's values are: makes the reference index if there is none. */
  async function indexTerms(cls: string, key: string) {
    if (!hooks.runner) return;
    const prop = parsePath(key)[0].iri;
    const rows = await hooks.runner.select('wrybill-profile-schemes', {
      tables: [{ vars: ['class'], rows: [{ class: { type: 'uri', value: cls } }] }, { vars: ['property'], rows: [{ property: { type: 'uri', value: prop } }] }, { vars: ['target'], rows: [{ target: { type: 'uri', value: SKOS_CONCEPT } }] }],
      limits: { 1: SAMPLE_SIZE },
    });
    if (!rows.length) throw new Error('No schemes');
    await ensureReference();
    void fetchLabels(rows.map(r => r.scheme!.value));
  }

  /**
   * Selects a class, or picks a field or path, or lets go of it when chosen again (unless `keep`).
   * One selection at a time. A picked field scrolls into view.
   */
  /**
   * The reference index opens showing only skos:Concept, the class its terms usually are; Show all
   * lists the data's other classes, any of which can be indexed for lookup too.
   */
  function conceptsFirst() {
    if (!refMode()) return;
    focus = SKOS_CONCEPT;
    pick = undefined;
  }

  function select(kind: 'class' | 'field' | 'path', iri: string, shape?: string, keep = false) {
    if (kind === 'class') {
      focus = focus === iri && !keep ? undefined : iri;
      pick = undefined;
    } else {
      const same = pick?.kind === kind && pick.iri === iri && pick.shape === shape;
      pick = same && !keep ? undefined : { kind, iri, ...(shape ? { shape } : {}) };
      focus = undefined;
    }
    draw();
    const hl = el.querySelector('.ib-ttl.open .ib-ttl-line.hl');
    if (hl) hl.scrollIntoView({ block: 'center' });
    if (pick?.kind === 'field') el.querySelector(`.ib-fieldcol [data-field-iri="${CSS.escape(iri)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  /**
   * The IRI of the index the page shows. The instance index is made, named after the source, when
   * there is none; the reference index is made by ensureReferenceIndex, after the instance index,
   * whose dataset it joins.
   */
  async function ensureIndex(): Promise<string> {
    // Named after the source: the last part of its address that is not sparql or query, such as birds for /birds/sparql.
    const part = hooks.sourceName.split(/[/:]/).filter(x => x && !/^(sparql|query|\d+|localhost|https?)$/i.test(x)).pop();
    const instance = () => snap.def?.iri ?? createIndex(b, { name: indexSlug(part ?? '') || 'index' });
    if (!refMode()) return instance();
    if (snap.ref) return snap.ref.iri;
    await instance();
    return ensureReference();
  }

  /** Indexes a class in the index shown, making the index first when there is none, opens its card for editing and selects it. */
  async function indexAndOpen(cls: string, from: Origin = 'edited') {
    await act(async () => {
      const index = await ensureIndex();
      // A new reference index already has its shape for skos:Concept.
      const def = (await readDefinitions(b.store)).find(d => d.iri === index);
      if (!def?.shapes.some(sh => sh.targetClasses.includes(cls))) await indexClass(b, index, cls);
    }, from);
    editClass = cls;
    select('class', cls, undefined, true);
  }

  /** A list's profile, once its query answers. */
  async function whenProfiled(cls: string, list: string): Promise<Profile> {
    profile(cls, list);
    for (let i = 0; i < 150; i++) {
      const p = profiles.get(`${cls}|${list}`);
      if (p && p !== 'loading') { if ('error' in p) throw new Error(p.error); return p; }
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('Profiling took too long');
  }

  // A tutorial's steps make their edits here: each action is one thing a reader could click.
  setTourHandler('/index-builder', async (a: TourAction) => {
    const cls = typeof a.class === 'string' ? a.class : '';
    // A step written ^iri is inverse: the resources that point at the instance by iri.
    const steps = (v: unknown): Step[] => Array.isArray(v) ? v.map(iri => String(iri)).map(s => (s.startsWith('^') ? { iri: s.slice(1), inverse: true } : { iri: s, inverse: false })) : [];
    const path = steps(a.path);
    switch (a.action) {
      case 'clear': await emptyIndex('tutorial'); return;
      case 'index': if (!shapeFor(cur(), cls)) await indexAndOpen(cls, 'tutorial'); return;
      case 'open': editClass = cls; select('class', cls, undefined, true); return;
      // Done on the open class card: closes its property list, so the page shows the cards and fields only.
      case 'close': editClass = undefined; editing = undefined; draw(); return;
      case 'more': {
        const f = cur()?.fields.find(x => x.name === a.field);
        const d = f && el.querySelector<HTMLDetailsElement>(`.ib-fieldcol [data-field-iri="${CSS.escape(f.iri)}"] .ib-feditor .ix-more`);
        if (d) d.open = true;
        return;
      }
      case 'set': {
        // A value typed into the open field editor, as the reader would type it.
        const f = cur()?.fields.find(x => x.name === a.field);
        const input = f && el.querySelector<HTMLInputElement>(`.ib-fieldcol [data-field-iri="${CSS.escape(f.iri)}"] .ib-feditor [name="${CSS.escape(String(a.name))}"]`);
        if (!input) throw new Error(`No ${String(a.name)} in the editor of ${String(a.field)}`);
        input.value = String(a.value ?? '');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      case 'save': {
        const f = cur()?.fields.find(x => x.name === a.field);
        const form = f && el.querySelector<HTMLFormElement>(`.ib-fieldcol [data-field-iri="${CSS.escape(f.iri)}"] .ib-feditor form`);
        if (!form) throw new Error(`No editor open for ${String(a.field)}`);
        form.requestSubmit();
        for (let i = 0; i < 50 && (busy || editing); i++) await new Promise(r => setTimeout(r, 100));
        return;
      }
      case 'edit': { const f = cur()?.fields.find(x => x.name === a.field); if (f) { editing = f.iri; select('field', f.iri, undefined, true); } return; }
      case 'follow': {
        if (editClass !== cls) { editClass = cls; draw(); }
        if (!listed('step').has(`${cls}|${pathKey(path)}`)) { toggleListed('step', `${cls}|${pathKey(path)}`); draw(); }
        await whenProfiled(cls, pathKey(path));
        return;
      }
      case 'bind': {
        const shape = shapeFor(cur(), cls);
        if (!shape || !path.length) throw new Error(`${cls} is not indexed`);
        if (shape.occurrences.some(o => samePath(o.path, path))) return;
        const list = path.length === 1 ? '' : pathKey(path.slice(0, -1));
        const x = (await whenProfiled(cls, list)).props.find(pp => pp.property === path[path.length - 1].iri);
        if (!x) throw new Error(`${path[path.length - 1].iri} not found`);
        const named = typeof a.field === 'string' ? cur()?.fields.find(f => f.name === a.field) : undefined;
        const s = suggested(cls, pathKey(path), x, cur());
        // A tutorial can set the type, flags such as facetable, and `analyzer: "edge-ngram"` for type-ahead.
        const flags = a.flags && typeof a.flags === 'object' ? a.flags as Partial<FieldSpec> : {};
        const spec: FieldSpec = {
          ...s.spec, ...(typeof a.field === 'string' ? { name: a.field } : {}), ...(typeof a.type === 'string' ? { type: a.type } : {}), ...flags,
          ...(a.analyzer === 'edge-ngram' ? { analyzer: EDGE_NGRAM } : {}),
        };
        const into = named ?? (typeof a.field === 'string' ? undefined : s.existing);
        await act(() => (into ? bind(b, shape.iri, path, into.iri) : bind(b, shape.iri, path, fieldIri(spec.name), spec)), 'tutorial');
        return;
      }
      case 'filter': classFilter = typeof a.text === 'string' ? a.text : ''; unselect(); editing = undefined; editClass = undefined; draw(); return;
      case 'hierarchy': {
        // Levels by field name, broadest first.
        const shape = shapeFor(cur(), cls);
        const levels = (Array.isArray(a.levels) ? a.levels : []).map(n => cur()?.fields.find(f => f.name === n)?.iri);
        if (!shape || levels.length < 2 || levels.some(l => !l)) throw new Error('Hierarchy levels not found');
        if (shape.hierarchies.some(h => h.levels.join(' ') === levels.join(' '))) return;
        await act(() => putHierarchy(b, shape.iri, levels as string[], typeof a.name === 'string' ? DIMENSION_NS + a.name : undefined), 'tutorial');
        return;
      }
      case 'inverse': {
        // Opens Linked from ‹: the properties of other resources that point at the class's instances.
        if (editClass !== cls) { editClass = cls; draw(); }
        if (!listed('inv').has(cls)) { toggleListed('inv', cls); draw(); }
        await whenProfiled(cls, 'inv');
        return;
      }
      case 'nest': {
        // Nest, on a row: the resources the path reaches become nested records of each instance.
        const shape = shapeFor(cur(), cls);
        if (!shape || !path.length) throw new Error(`${cls} is not indexed`);
        if (shape.nested.some(nb => samePath(nb.joinPath, path))) return;
        await act(() => addNested(b, shape.iri, path), 'tutorial');
        return;
      }
      case 'bind-nested': {
        // A tick in a nested block: a field fed from each nested record by one property (`property`).
        // `join` names the block by its join path; `field`, `type` and `flags` as for bind.
        const join = steps(a.join);
        const nested = shapeFor(cur(), cls)?.nested.find(nb => samePath(nb.joinPath, join));
        const prop = typeof a.property === 'string' ? a.property : '';
        if (!nested || !prop) throw new Error(`No nested block on ${cls} by that join path`);
        if (nested.occurrences.some(o => o.path.length === 1 && !o.path[0].inverse && o.path[0].iri === prop)) return;
        const x = (await whenProfiled(cls, pathKey(join))).props.find(pp => pp.property === prop);
        if (!x) throw new Error(`${prop} not found on the nested records`);
        const def = cur();
        const flags = a.flags && typeof a.flags === 'object' ? a.flags as Partial<FieldSpec> : {};
        const spec: FieldSpec = {
          ...specFrom(fieldNameFor([prop], def?.fields.map(f => f.name) ?? []), suggestField(x)),
          ...(typeof a.field === 'string' ? { name: a.field } : {}), ...(typeof a.type === 'string' ? { type: a.type } : {}), ...flags,
        };
        await act(() => bindNested(b, nested.iri, [{ iri: prop, inverse: false }], fieldIri(spec.name), spec), 'tutorial');
        return;
      }
      case 'index-view': setParams(p => { if (a.which === 'ref') p.set('idx', 'ref'); else p.delete('idx'); }); unselect(); editing = undefined; draw(); return;
      case 'reference': if (!snap.ref) await act(ensureReference, 'tutorial'); return;
      case 'select': {
        const f = typeof a.field === 'string' ? cur()?.fields.find(x => x.name === a.field) : undefined;
        if (f) select('field', f.iri, undefined, true); else if (cls) select('class', cls, undefined, true);
        return;
      }
      case 'ttl': setParams(p => { if (a.show === false) p.delete('ttl'); else p.set('ttl', '1'); }); draw(); return;
      default: throw new Error(`Unknown action ${a.action}`);
    }
  });

  el.onclick = e => {
    const t = e.target as HTMLElement;
    const menu = el.querySelector<HTMLDetailsElement>('details.ib-tutmenu[open]');
    if (menu && (!menu.contains(t) || t.closest('[data-tutorial]'))) menu.open = false;
    const dataMenuEl = el.querySelector<HTMLDetailsElement>('details.ib-datamenu[open]');
    if (dataMenuEl && !dataMenuEl.contains(t)) dataMenuEl.open = false;
    if (t.closest('[data-data-example]')) { if (hooks.data?.shown !== 'example') void chooseData({ kind: 'example' }); else if (dataMenuEl) dataMenuEl.open = false; return; }
    const nav = t.closest<HTMLAnchorElement>('a[data-nav]');
    if (nav) { e.preventDefault(); hooks.navigate(nav.getAttribute('href')!); return; }
    const btn = t.closest<HTMLElement>('button');
    if (!btn) return;
    const d = btn.dataset;
    const def = cur();
    const viewOnly = d.idx || d.editClass || d.selectClass || d.selectField || d.selectPath || d.clearSel !== undefined || d.toggle || d.step || d.inv || d.ttl !== undefined || d.swap !== undefined || d.examples !== undefined || d.prefixes !== undefined || d.rules !== undefined || d.tutorial !== undefined;
    if (busy && !viewOnly) return;
    if (d.idx) { setParams(p => { if (d.idx === 'ref') p.set('idx', 'ref'); else p.delete('idx'); }); unselect(); conceptsFirst(); editing = undefined; draw(); }
    else if (d.selectClass) { select('class', d.selectClass); }
    else if (d.selectField) { select('field', d.selectField); }
    else if (d.selectPath) { select('path', d.selectPath, d.shape); }
    else if (d.clearSel !== undefined) { unselect(); draw(); }
    else if (d.editClass) { editClass = editClass === d.editClass ? undefined : d.editClass; draw(); }
    else if (d.step) { toggleListed('step', d.step); draw(); }
    else if (d.inv) { toggleListed('inv', d.inv); draw(); }
    else if (d.ttl !== undefined) { setParams(p => { if (p.get('ttl') === '1') p.delete('ttl'); else p.set('ttl', '1'); }); draw(); }
    else if (d.examples !== undefined) { setParams(p => { if (p.get('ex') === '1') p.delete('ex'); else p.set('ex', '1'); }); draw(); }
    else if (d.prefixes !== undefined) showPrefixes();
    else if (d.rules !== undefined) showRules();
    else if (d.index && !shapeFor(def, d.index)) { void indexAndOpen(d.index); } else if (d.skip && def) {
      const s = shapeFor(def, d.skip);
      if (s && (!s.occurrences.length || confirm(`Remove ${label(d.skip)} and its ${s.occurrences.length} ${s.occurrences.length === 1 ? 'binding' : 'bindings'}?`))) void act(() => skipClass(b, s.iri));
    } else if (d.unbind && d.field) void act(() => unbind(b, d.unbind!, d.field!));
    else if (d.terms && d.cls) { const { terms, cls } = d; void act(() => indexTerms(cls, terms)); }
    else if (d.download !== undefined) download();
    else if (d.editField) { editing = d.editField; draw(); }
    else if (d.addfield) { const i = el.querySelector<HTMLInputElement>(`input[data-fname="${CSS.escape(d.addfield)}"]`); if (i) commitName(i, true); }
    else if (d.hadd) { hierForm = hierForm === d.hadd ? undefined : d.hadd; draw(); }
    else if (btn.hasAttribute('data-hcancel')) { hierForm = undefined; draw(); }
    else if (d.hrm) { const owner = d.hrm, dim = d.dim || undefined; void act(() => removeHierarchy(b, owner, dim)); }
    else if (d.nunbind && d.field) { const n = d.nunbind, f = d.field; void act(() => unbindNested(b, n, f)); }
    else if (d.nrm) { const n = d.nrm; if (confirm('Remove these nested records and their fields?')) void act(() => removeNested(b, n)); }
    else if (d.nest && def) {
      const cls = d.nest.slice(0, d.nest.indexOf('|')), path = parsePath(d.nest.slice(d.nest.indexOf('|') + 1));
      const shape = shapeFor(def, cls);
      if (shape) void act(() => addNested(b, shape.iri, path));
    }
    else if (btn.hasAttribute('data-cancel-field')) { editing = undefined; draw(); }
    else if (d.new !== undefined) { newOpen = true; draw(); }
    else if (d.emptyConfig !== undefined) { if (confirm('Remove every class and field from the index?')) void emptyIndex('empty'); }
    else if (d.resetConfig !== undefined && hooks.configUrl) {
      const u = hooks.configUrl;
      newOpen = false;
      // The full example starts clean: no filter, nothing selected or open from a tutorial.
      classFilter = '';
      editClass = undefined;
      editing = undefined;
      unselect();
      void act(() => importShipped(b, u), 'shipped');
    }
    else if (d.tutorial !== undefined) { const t = hooks.tutorials?.[Number(d.tutorial)]; if (t) void startTour(t.steps, `wrybill:tutorial:/index-builder:${d.tutorial}`, '/index-builder', t.start); }
    else if (d.cancelNew !== undefined) { newOpen = false; draw(); }
  };

  /** The row's class, path and current field, for a field-name box. */
  function nameRow(t: HTMLInputElement) {
    const k = t.dataset.fname!;
    const cls = k.slice(0, k.indexOf('|')), key = k.slice(k.indexOf('|') + 1);
    const def = cur();
    const shape = shapeFor(def, cls);
    const path = parsePath(key);
    const occ = shape?.occurrences.find(o => !o.self && samePath(o.path, path));
    return { cls, key, def, shape, path, occ };
  }

  function currentName(t: HTMLInputElement): string {
    const { occ } = nameRow(t);
    return occ ? fieldOf(occ.field)?.name ?? '' : '';
  }

  /** Shows Add field beside a field-name box while its text names no field yet. */
  function showAdd(t: HTMLInputElement) {
    const add = t.parentElement?.querySelector<HTMLButtonElement>('[data-addfield]');
    if (!add) return;
    const v = t.value.trim();
    add.hidden = !v || v === currentName(t) || !!cur()?.fields.some(f => f.name === v);
    add.disabled = !FIELD_NAME.test(v);
  }

  /**
   * Feeds the row's path to the field the box names: an existing field by its name, or, when
   * `allowNew`, a new field of that name with the row's suggested type. Anything else puts the
   * current name back.
   */
  function commitName(t: HTMLInputElement, allowNew: boolean) {
    const { cls, key, def, shape, path, occ } = nameRow(t);
    const v = t.value.trim();
    const back = () => { t.value = currentName(t); showAdd(t); };
    if (!def || !shape || !occ || busy) return back();
    if (!v || v === fieldOf(occ.field)?.name) return back();
    const existing = def.fields.find(f => f.name === v);
    if (existing) { void act(() => rebind(b, shape.iri, path, occ.field, existing.iri)); return; }
    if (!allowNew || !FIELD_NAME.test(v)) return back();
    const list = path.length === 1 ? (path[0].inverse ? 'inv' : '') : pathKey(path.slice(0, -1));
    const x = profiled(cls, list)?.props.find(p => p.property === path[path.length - 1].iri);
    const was = fieldOf(occ.field);
    const sug = x ? suggested(cls, key, x, def).sug ?? suggestField(x) : undefined;
    if (!sug && !was) return back();
    const spec: FieldSpec = sug ? specFrom(v, sug) : { name: v, type: was!.type };
    let iri = fieldIri(v);
    for (let i = 2; def.fields.some(f => f.iri === iri); i++) iri = fieldIri(`${v}${i}`);
    void act(() => rebind(b, shape.iri, path, occ.field, iri, spec));
  }

  el.oninput = e => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.filter !== undefined) applyFilter(t);
    if (t.dataset.cfilter !== undefined) { classFilter = t.value; draw(); }
    if (t.dataset.fname !== undefined) {
      // A pick from the list replaces the text in one go; typing the same name letter by letter waits for Enter.
      if ((e as InputEvent).inputType === 'insertReplacementText' || !(e instanceof InputEvent)) commitName(t, false);
      else showAdd(t);
    }
  };

  el.onkeydown = e => {
    const t = e.target as HTMLInputElement;
    if (t.dataset?.fname === undefined) return;
    if (e.key === 'Enter') { e.preventDefault(); commitName(t, true); }
    else if (e.key === 'Escape') { t.value = currentName(t); showAdd(t); t.blur(); }
  };

  // A field-name box that loses focus takes an existing field's name, or goes back to its own.
  const prior = focusOutBound.get(el);
  if (prior) el.removeEventListener('focusout', prior);
  const onFocusOut = (e: FocusEvent) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset?.fname === undefined) return;
    const to = e.relatedTarget as HTMLElement | null;
    if (to?.dataset?.addfield === t.dataset.fname) return;
    commitName(t, false);
  };
  focusOutBound.set(el, onFocusOut);
  el.addEventListener('focusout', onFocusOut);

  el.onchange = e => {
    const t = e.target as HTMLInputElement;
    const d = t.dataset;
    const def = cur();
    if (t.dataset.fname !== undefined) return;
    if (busy || t.closest('form[data-form="field"]')) return;
    if (d.dataFiles !== undefined && t.files?.length) { void chooseData({ kind: 'files', files: [...t.files] }); return; }
    if (d.upload !== undefined && t.files?.[0]) {
      const file = t.files[0];
      if ((def || snap.ref) && !confirm('Replace the current index?')) return;
      void file.text().then(text => act(async () => { await importConfig(b, text); registerFrom(b.prefixes, file.name); }));
    } else if (d.nbind && d.prop && d.cls && d.jkey !== undefined && def) {
      const nested = def.shapes.flatMap(sh => sh.nested).find(nb => nb.iri === d.nbind);
      if (!nested) return;
      const prop = d.prop;
      if (!t.checked) {
        const occ = nested.occurrences.find(o => o.path.length === 1 && o.path[0].iri === prop);
        if (occ) void act(() => unbindNested(b, nested.iri, occ.field));
        return;
      }
      const x = profiled(d.cls, d.jkey)?.props.find(pp => pp.property === prop);
      if (!x) return;
      const spec = specFrom(fieldNameFor([prop], def.fields.map(f => f.name)), suggestField(x));
      void act(() => bindNested(b, nested.iri, [{ iri: prop, inverse: false }], fieldIri(spec.name), spec));
    } else if (d.bind && def && d.cls) {
      const shape = shapeFor(def, d.cls);
      if (!shape) return;
      const path = parsePath(d.bind);
      if (!t.checked) {
        const occ = shape.occurrences.find(o => samePath(o.path, path));
        if (occ) void act(() => unbind(b, shape.iri, occ.field));
        return;
      }
      const list = path.length === 1 ? (path[0].inverse ? 'inv' : '') : pathKey(path.slice(0, -1));
      const x = profiled(d.cls, list)?.props.find(p => p.property === path[path.length - 1].iri);
      if (!x) return;
      const s = suggested(d.cls, d.bind, x, def);
      nameFocus = `${d.cls}|${d.bind}`;
      void act(() => (s.existing ? bind(b, shape.iri, path, s.existing.iri) : bind(b, shape.iri, path, fieldIri(s.spec.name), s.spec)));
    }
  };

  el.onsubmit = e => {
    e.preventDefault();
    if (busy) return;
    const form = e.target as HTMLFormElement;
    const fd = new FormData(form);
    const val = (k: string) => String(fd.get(k) ?? '').trim();
    if (form.dataset.form === 'endpoint') { if (val('endpoint')) void chooseData({ kind: 'endpoint', url: val('endpoint') }); return; }
    if (form.dataset.form === 'new') {
      const name = val('name');
      if (!indexSlug(name)) { form.querySelector<HTMLInputElement>('[name=name]')?.focus(); return; }
      const tdb = val('tdb');
      newOpen = false;
      dropForm = 'new||';
      void act(() => createIndex(b, { name, directory: val('directory') || undefined, tdb: tdb === 'mem' ? '' : tdb || undefined, service: val('service') || undefined }));
    } else if (form.dataset.form === 'hierarchy') {
      const owner = form.dataset.owner!;
      const levels = fd.getAll('level').map(String).filter(Boolean);
      if (levels.length < 2) return;
      const name = val('name').replace(/[^A-Za-z0-9_-]/g, '');
      hierForm = undefined;
      // A new name joins the namespace of the hierarchies the configuration already names.
      const named = cur()?.shapes.flatMap(sh => [...sh.hierarchies, ...sh.nested.flatMap(nb => nb.hierarchies)]).find(h => h.dimension)?.dimension;
      const ns = named ? named.replace(/[^#/]+$/, '') : DIMENSION_NS;
      void act(() => putHierarchy(b, owner, levels, name ? ns + name : undefined));
    } else if (form.dataset.form === 'field') {
      const fe = readFieldEditor(form, { ...DEFINITION_PREFIXES, ...registryPrefixes(), ...b.prefixes });
      if (!fe.name && !fd.get('existingField')) return;
      const spec: FieldSpec = {
        name: fe.name, type: fe.type, ...fe.differing,
        // A temporal field needs literal metadata; the fork refuses one without it.
        analyzer: fe.analyzer, queryAnalyzer: fe.queryAnalyzer, normalizer: fe.normalizer,
      };
      if (editing) {
        const f = fieldOf(editing);
        if (!f) return;
        editing = undefined;
        void act(() => putField(b, f.iri, spec));
      }
    }
  };

  linkRedraw = drawLinks;
  if (!prefixListener) {
    prefixListener = true;
    addEventListener('resize', () => linkRedraw?.());
    addEventListener('prefixeschange', () => { void builder?.then(async bb => { await refresh(bb); redraw?.(); }); });
  }
  redraw = draw;
  // Opened at the reference index (?idx=ref) for the first time in this page load: concepts first, as from the switch.
  if (!openedOnce) { openedOnce = true; if (!focus && !pick) conceptsFirst(); }
  draw();
}

/** The suggestion rules, in the order they are tried, in a dialog. */
function showRules() {
  document.querySelector('dialog.rules-dialog')?.remove();
  const d = document.createElement('dialog');
  d.className = 'prefix-dialog rules-dialog';
  d.innerHTML = String(html`<form method="dialog">
    <header class="pd-head"><h2>Suggestion rules</h2><button class="link" value="close">Close</button></header>
    <table class="pd-table"><thead><tr><th>Values sampled</th><th>Suggested</th></tr></thead><tbody>
      ${SUGGESTION_RULES.map(r => html`<tr><td>${r.when}</td><td>${r.gives}</td></tr>`)}
    </tbody></table>
  </form>`);
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
}

/** For tests: forget the builder, the profiles and the labels. */
export function resetIndexBuilder() {
  builder = undefined; builderUrl = undefined; classes = undefined; profiles.clear(); labels.clear(); breaches = undefined; status = ''; newOpen = false;
  snap = { quads: [], extras: [], ttl: '', analyzers: new Map(), service: {} }; busy = false; editing = undefined; nameFocus = undefined; schemeUses.clear();
}

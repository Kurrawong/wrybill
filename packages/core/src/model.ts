import type ELKType from 'elkjs/lib/elk.bundled.js';
import { exprText, ontologyOf } from './ontology.ts';
import { compact } from './parse.ts';
import { index, iris } from './rdf.ts';
import type { Runner } from './sparql/client.ts';
import { table } from './sparql/params.ts';
import type { Vocab } from './types.ts';

/**
 * The model view: an entity diagram of the classes in some data, their attributes and the links
 * between them. Cardinality is left out.
 *
 * - Declared: read from an ontology's own triples. Domains and ranges (union domains included),
 *   class restrictions with a named filler, owl:oneOf enumerations, individuals, and SHACL node
 *   shapes (sh:targetClass, sh:property with sh:path, sh:datatype, sh:class).
 * - In the data: read from a source by sampling each class's instances: which properties they
 *   use, how many of them use each, the kinds of literal values, and the types of linked nodes.
 *   This draws a model for data with no ontology at all.
 * - Both: the declared model with the differences marked. An attribute or link the data uses but
 *   the ontology does not declare, a declared property the data never uses, and a declared class
 *   with no instances.
 */

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const OWL = 'http://www.w3.org/2002/07/owl#';
const XSD = 'http://www.w3.org/2001/XMLSchema#';
const SH = 'http://www.w3.org/ns/shacl#';
const SKOS = 'http://www.w3.org/2004/02/skos/core#';
/** Namespaces of the classes that describe models and vocabularies themselves. */
export const META = [RDF, RDFS, OWL, SKOS, SH];
/** Labels and notes, which any class may have without its ontology saying so. */
const ANNOTATIONS = new Set([RDFS + 'label', RDFS + 'comment', RDFS + 'seeAlso', SKOS + 'prefLabel', SKOS + 'altLabel', SKOS + 'definition', SKOS + 'note',
  'http://purl.org/dc/terms/title', 'http://purl.org/dc/terms/description', 'https://schema.org/name', 'https://schema.org/description']);

export type ModelMode = 'declared' | 'data' | 'both';

/** Where a part of the model comes from: the ontology, the data, or both. */
export interface Source {
  declared: boolean;
  /** In the data: how many of the sampled instances use it. Absent when the data was not read. */
  used?: number;
}

export interface ModelAttr extends Source {
  property: string;
  /** The range as text: a datatype's prefixed name, a class expression, or the kinds of value seen. */
  range: string;
}

export interface ModelLink extends Source {
  property: string;
  from: string;
  to: string;
  /** A class whose instances are concepts, linked to the scheme they are in: drawn dotted, never marked. */
  scheme?: boolean;
}

export interface ModelClass extends Source {
  iri: string;
  /** Named superclasses in the model. */
  superclasses: string[];
  attrs: ModelAttr[];
  /** An enumeration (owl:oneOf) or the class's individuals, as labels. */
  values: string[];
  /** Instances in the data; absent when the data was not read. */
  instances?: number;
  /** Instances the data profile sampled. */
  sampled?: number;
  /** The concept scheme the class's instances belong to, when they are concepts. */
  scheme?: string;
}

export interface EntityModel {
  classes: Map<string, ModelClass>;
  links: ModelLink[];
  /** The label of an IRI for display. */
  label: (iri: string) => string;
}

const sameLink = (a: ModelLink, b: ModelLink) => a.property === b.property && a.from === b.from && a.to === b.to;

function addLink(links: ModelLink[], l: ModelLink) {
  const have = links.find(x => sameLink(x, l));
  if (!have) links.push(l);
  else {
    have.declared ||= l.declared;
    if (l.used !== undefined) have.used = (have.used ?? 0) + l.used;
  }
}

function addAttr(attrs: ModelAttr[], a: ModelAttr) {
  const have = attrs.find(x => x.property === a.property);
  if (!have) attrs.push(a);
  else {
    have.declared ||= a.declared;
    if (a.used !== undefined) have.used = Math.max(have.used ?? 0, a.used);
    if (!have.range && a.range) have.range = a.range;
  }
}

/** The declared model of an ontology, from its triples. */
export function declaredModel(vocab: Vocab): EntityModel {
  const onto = ontologyOf(vocab);
  const idx = index(vocab.quads);
  const get = (s: string, p: string) => idx.get(s)?.get(p) ?? [];
  const label = (iri: string) => onto.label(iri).text;
  const classes = new Map<string, ModelClass>();
  const links: ModelLink[] = [];
  const make = (iri: string): ModelClass => {
    let k = classes.get(iri);
    if (!k) classes.set(iri, (k = { iri, declared: true, superclasses: [], attrs: [], values: [] }));
    return k;
  };
  // Individuals typed owl:NamedIndividual in the ontology; instance data in the same graph is not a value list.
  const named = new Set(vocab.quads.filter(q => q.predicate.value === RDF + 'type' && q.object.value === OWL + 'NamedIndividual').map(q => q.subject.value));
  for (const k of onto.classes.values()) {
    const c = make(k.iri);
    c.superclasses = k.superclasses.filter(s => onto.classes.has(s));
    c.values = k.individuals.filter(i => named.has(i)).map(label);
    for (const e of k.equivalents) if (e[0]?.punct && e[0].text === '{') c.values.push(...e.filter(p => !p.punct).map(p => p.text));
    c.values = [...new Set(c.values)];
  }
  for (const k of onto.classes.values()) {
    for (const u of k.properties) {
      const targets = u.range.filter(p => p.iri && onto.classes.has(p.iri)).map(p => p.iri!);
      if (targets.length) for (const t of targets) addLink(links, { property: u.property, from: k.iri, to: t, declared: true });
      else addAttr(make(k.iri).attrs, { property: u.property, range: u.range.length ? exprText(u.range) : '', declared: true });
    }
    // A restriction with a named class as its filler is a link too: Borehole atSite some Site.
    for (const e of k.restrictions) {
      const p = e[0]?.iri, last = e[e.length - 1];
      if (p && e[1]?.kw && last?.iri && onto.classes.has(last.iri) && last !== e[0])
        addLink(links, { property: p, from: k.iri, to: last.iri, declared: true });
    }
  }
  // SHACL node shapes: each property shape on a target class is an attribute or a link.
  for (const q of vocab.quads) {
    if (q.predicate.value !== SH + 'targetClass' || q.object.termType !== 'NamedNode') continue;
    const target = q.object.value, c = make(target);
    for (const ps of get(q.subject.value, SH + 'property')) {
      const path = iris(get(ps.value, SH + 'path'))[0];
      if (!path) continue;
      const to = iris(get(ps.value, SH + 'class'))[0];
      if (to) { make(to); addLink(links, { property: path, from: target, to, declared: true }); continue; }
      const dt = iris(get(ps.value, SH + 'datatype'))[0];
      addAttr(c.attrs, { property: path, range: dt ? compact(dt, { xsd: XSD, rdf: RDF, ...vocab.prefixes }) ?? dt : '', declared: true });
    }
  }
  for (const c of classes.values()) c.attrs.sort((a, b) => label(a.property).localeCompare(label(b.property)));
  return { classes, links, label };
}

/** The kinds of value a property has in the data, as the class profile reports them. */
function kindsText(kinds: string[]): string {
  const short = (k: string) => k.startsWith(XSD) ? k.slice(XSD.length) : k === RDF + 'langString' ? 'text' : k.startsWith('@') ? 'text' : k;
  return [...new Set(kinds.map(short))].join(' | ');
}

/** A class with instances in a source, and how many. */
export interface ClassCount { iri: string; instances: number }

/** Most classes the data profile reads, most instances first. */
export const MODEL_CLASSES = 40;
/** Instances sampled per class. */
export const MODEL_SAMPLE = 200;

/**
 * The model in the data: for each class (up to MODEL_CLASSES, most instances first), a sample of
 * its instances read with 'wrybill-class-profile' and 'wrybill-class-links'. A property whose
 * values are IRIs of typed nodes is a link to each type; any other is an attribute.
 */
export async function dataModel(runner: Runner, counts: ClassCount[], label: (iri: string) => string, signal?: AbortSignal): Promise<EntityModel> {
  const top = [...counts].sort((a, b) => b.instances - a.instances).slice(0, MODEL_CLASSES);
  const classes = new Map<string, ModelClass>();
  const links: ModelLink[] = [];
  for (const k of top) classes.set(k.iri, { iri: k.iri, declared: false, used: k.instances, instances: k.instances, sampled: Math.min(k.instances, MODEL_SAMPLE), superclasses: [], attrs: [], values: [] });
  await Promise.all(top.map(async k => {
    const params = { tables: [table('class', [k.iri])], limits: { 1: MODEL_SAMPLE } };
    const [props, targets] = await Promise.all([
      runner.select('wrybill-class-profile', params, signal),
      runner.select('wrybill-class-links', params, signal),
    ]);
    const c = classes.get(k.iri)!;
    const linked = new Map<string, number>();
    for (const r of targets) {
      const p = r.p?.value, type = r.type?.value;
      if (!p || !type || (META.some(ns => type.startsWith(ns)) && type !== SKOS + 'Concept')) continue;
      if (type === SKOS + 'Concept' && r.scheme?.value) {
        // Concepts are drawn as the scheme they belong to, like a lookup table.
        const scheme = r.scheme.value;
        if (!classes.has(scheme)) classes.set(scheme, { iri: scheme, declared: false, superclasses: [], attrs: [], values: [], scheme });
        addLink(links, { property: p, from: k.iri, to: scheme, declared: false, used: Number(r.n?.value ?? 0) });
      } else {
        if (!classes.has(type)) classes.set(type, { iri: type, declared: false, superclasses: [], attrs: [], values: [] });
        addLink(links, { property: p, from: k.iri, to: type, declared: false, used: Number(r.n?.value ?? 0) });
      }
      linked.set(p, Math.max(linked.get(p) ?? 0, Number(r.n?.value ?? 0)));
    }
    for (const r of props) {
      const p = r.p?.value;
      if (!p || p === RDF + 'type') continue;
      const used = Number(r.concepts?.value ?? 0);
      const kinds = (r.kinds?.value ?? '').split(' ').filter(Boolean);
      // Values that are all typed nodes are drawn as links only.
      if (linked.has(p) && kinds.every(x => x === 'IRI')) continue;
      addAttr(c.attrs, { property: p, range: kindsText(kinds), declared: false, used });
    }
    c.attrs.sort((a, b) => (b.used ?? 0) - (a.used ?? 0) || label(a.property).localeCompare(label(b.property)));
  }));
  return { classes, links, label };
}

/**
 * The model to draw. 'declared' and 'data' are the two models as read. 'both' is the declared
 * model with the data's counts on it, plus what only the data has; `declared` and `used` on each
 * part tell which side it comes from. A property declared on a superclass counts as declared on
 * its subclasses.
 */
export function combineModels(mode: ModelMode, declared: EntityModel | undefined, data: EntityModel | undefined): EntityModel | undefined {
  if (mode === 'declared' || !data) return mode === 'data' ? data : declared;
  if (mode === 'data' || !declared) return data;
  const classes = new Map<string, ModelClass>();
  for (const [iri, k] of declared.classes) classes.set(iri, { ...k, attrs: k.attrs.map(a => ({ ...a, used: 0 })), used: 0, instances: 0, sampled: 0 });
  const links: ModelLink[] = declared.links.map(l => ({ ...l, used: 0 }));
  /** A class and its named superclasses in the declared model, nearest first. */
  const ancestors = (iri: string): string[] => {
    const out: string[] = [], todo = [iri];
    while (todo.length) {
      const c = todo.shift()!;
      if (out.includes(c)) continue;
      out.push(c);
      todo.push(...(classes.get(c)?.superclasses ?? []));
    }
    return out;
  };
  // Instances count for their own class and every superclass, as a reasoner would type them.
  for (const [iri, d] of data.classes) {
    if (!classes.has(iri)) classes.set(iri, d.scheme ? { ...d, attrs: [], declared: false } : { ...d, attrs: [], declared: false, instances: 0, sampled: 0, used: 0 });
    if (d.scheme) continue;
    for (const c of ancestors(iri)) {
      const k = classes.get(c)!;
      k.instances = (k.instances ?? 0) + (d.instances ?? 0);
      k.sampled = (k.sampled ?? 0) + (d.sampled ?? 0);
      k.used = k.instances;
    }
    if (d.scheme) classes.get(iri)!.scheme ??= d.scheme;
  }
  for (const [iri, d] of data.classes) {
    const up = ancestors(iri);
    for (const a of d.attrs) {
      // The nearest class that declares the property counts its use; otherwise it is new, on this class.
      const home = up.map(c => classes.get(c)!.attrs.find(x => x.property === a.property && x.declared)).find(Boolean);
      const asLink = links.some(l => l.property === a.property && l.declared && up.includes(l.from));
      if (home) home.used = (home.used ?? 0) + (a.used ?? 0);
      else if (asLink) continue;
      else if (!ANNOTATIONS.has(a.property)) addAttr(classes.get(iri)!.attrs, { ...a, declared: false });
    }
  }
  for (const l of data.links) {
    const up = ancestors(l.from), down = ancestors(l.to);
    // The link the ontology declares between these classes or their superclasses is the same link.
    const home = links.find(x => x.declared && x.property === l.property && up.includes(x.from) && down.includes(x.to))
      ?? links.find(x => x.declared && x.property === l.property && up.includes(x.from));
    if (home) {
      home.used = (home.used ?? 0) + (l.used ?? 0);
      // Values that are concepts: the declared range class takes its values from their scheme.
      if (data.classes.get(l.to)?.scheme && home.to !== l.to) addLink(links, { property: SKOS + 'inScheme', from: home.to, to: l.to, declared: true, scheme: true });
      continue;
    }
    const attr = up.map(c => classes.get(c)!.attrs.find(x => x.property === l.property && x.declared)).find(Boolean);
    if (attr) { attr.used = (attr.used ?? 0) + (l.used ?? 0); continue; }
    addLink(links, { ...l, declared: false });
  }
  // The ontology's labels for its own terms; the data's for the rest, so a scheme keeps its name.
  const own = new Set([...declared.classes.keys(), ...declared.links.map(l => l.property), ...[...declared.classes.values()].flatMap(k => k.attrs.map(a => a.property))]);
  return { classes, links, label: (iri: string) => (own.has(iri) ? declared.label(iri) : data.label(iri)) };
}

// ---------- layout and drawing ----------

/** Text metrics for the diagram: a class box's width depends on its longest row. */
const CHAR = 7.2, ROW = 18, HEAD = 30, PAD = 10, MIN_W = 150, MAX_W = 320, MAX_ROWS = 12;

export interface ModelBox { iri: string; x: number; y: number; w: number; h: number }
export interface ModelEdge { kind: 'sub' | 'link'; property?: string; from: string; to: string; declared: boolean; points: { x: number; y: number }[]; label?: { x: number; y: number } }
export interface ModelLayout { boxes: Map<string, ModelBox>; edges: ModelEdge[]; width: number; height: number }

/** The rows a class box shows: its attributes, else its values. */
export function boxRows(k: ModelClass): { left: string; right: string; attr?: ModelAttr }[] {
  return k.attrs.length ? k.attrs.map(a => ({ left: a.property, right: a.range, attr: a })) : k.values.map(v => ({ left: '', right: v }));
}

function boxSize(m: EntityModel, k: ModelClass) {
  const rows = boxRows(k).slice(0, MAX_ROWS + 1);
  const textW = Math.max(m.label(k.iri).length + 8, ...rows.map(r => (r.left ? m.label(r.left).length + 2 : 0) + r.right.length + 3));
  const w = Math.min(MAX_W, Math.max(MIN_W, textW * CHAR + 2 * PAD));
  const n = Math.min(rows.length, MAX_ROWS + 1);
  return { w, h: HEAD + (n ? n * ROW + PAD : 0) };
}

let elk: InstanceType<typeof ELKType> | undefined;

/** Lays the classes out with ELK: superclasses above their subclasses, links routed orthogonally. */
export async function layoutModel(m: EntityModel, hide: ReadonlySet<string> = new Set()): Promise<ModelLayout> {
  if (!elk) {
    const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
    elk = new ELK();
  }
  const ids = [...m.classes.keys()].filter(i => !hide.has(i));
  const shown = new Set(ids);
  const edges: { id: string; sources: string[]; targets: string[]; labels?: { text: string; width: number; height: number }[] }[] = [];
  const meta = new Map<string, Omit<ModelEdge, 'points' | 'label'>>();
  for (const k of m.classes.values()) for (const s of k.superclasses) if (shown.has(k.iri) && shown.has(s)) {
    const id = `sub ${edges.length}`;
    edges.push({ id, sources: [s], targets: [k.iri] });
    meta.set(id, { kind: 'sub', from: k.iri, to: s, declared: true });
  }
  for (const l of m.links) if (shown.has(l.from) && shown.has(l.to) && l.from !== l.to) {
    const id = `link ${edges.length}`;
    const text = m.label(l.property);
    edges.push({ id, sources: [l.from], targets: [l.to], labels: [{ text, width: text.length * 6.6 + 8, height: 14 }] });
    meta.set(id, { kind: 'link', property: l.property, from: l.from, to: l.to, declared: l.declared });
  }
  const g = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.spacing.nodeNodeBetweenLayers': '70',
      'elk.spacing.nodeNode': '40',
      'elk.spacing.edgeLabel': '4',
      'elk.layered.edgeLabels.sideSelection': 'ALWAYS_UP',
      'elk.edgeLabels.inline': 'false',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.padding': '[top=20,left=20,bottom=20,right=20]',
    },
    children: ids.map(id => ({ id, ...(({ w, h }) => ({ width: w, height: h }))(boxSize(m, m.classes.get(id)!)) })),
    edges,
  });
  const boxes = new Map<string, ModelBox>();
  for (const n of g.children ?? []) boxes.set(n.id, { iri: n.id, x: n.x ?? 0, y: n.y ?? 0, w: n.width ?? MIN_W, h: n.height ?? HEAD });
  const out: ModelEdge[] = [];
  for (const e of (g.edges ?? []) as any[]) {
    const s = e.sections?.[0];
    if (!s) continue;
    const points = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p: any) => ({ x: p.x, y: p.y }));
    const lab = e.labels?.[0];
    out.push({ ...meta.get(e.id)!, points, ...(lab ? { label: { x: lab.x + lab.width / 2, y: lab.y + lab.height / 2 } } : {}) });
  }
  const size = g as { width?: number; height?: number };
  return { boxes, edges: out, width: size.width ?? 0, height: size.height ?? 0 };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Colours for an exported SVG, which has no page stylesheet; the app styles the same classes with its tokens. */
export const MODEL_SVG_STYLE = `.m-box{fill:#fff;stroke:#c9ccd3}.m-box.sel{stroke:#3949c4;stroke-width:2}.m-head{fill:#f3f4f7}.m-name{font:600 13px system-ui,sans-serif;fill:#1d2027}
.m-count{font:11px ui-monospace,monospace;fill:#6b7080}.m-row{font:11.5px ui-monospace,monospace;fill:#30343c}.m-type{font:11px ui-monospace,monospace;fill:#6b7080}
.m-added{fill:#9a5a00}.m-unused{fill:#9aa0ac;text-decoration:line-through}.m-empty{opacity:.45}.m-sub{fill:none;stroke:#6b7080}.m-link{fill:none;stroke:#3949c4;stroke-width:1.4}
.m-link.added{stroke:#9a5a00;stroke-dasharray:4 3}.m-link.scheme{stroke:#6b7080;stroke-dasharray:1 3}.m-link.unused{stroke:#9aa0ac;stroke-dasharray:2 3}.m-elabel{font:11px ui-monospace,monospace;fill:#3949c4}.m-elabel.added{fill:#9a5a00}.m-elabel.unused{fill:#9aa0ac}
.m-scheme .m-head{fill:#eef6f1}`;

/** Whether a part is only in the data, or declared and never used, in a model drawn from both sides. */
function status(mode: ModelMode, s: Source & { scheme?: boolean }): '' | 'added' | 'unused' {
  if (mode !== 'both' || s.scheme) return '';
  if (!s.declared) return 'added';
  return s.used === 0 ? 'unused' : '';
}

/**
 * The diagram as SVG text. Each class box is a `<g class="m-cls" data-iri>` so a page can make it
 * clickable; `standalone` adds the colours, for export.
 */
export function modelSvg(m: EntityModel, layout: ModelLayout, opts: { mode: ModelMode; selected?: string; standalone?: boolean; short?: (iri: string) => string }): string {
  const short = opts.short ?? m.label;
  const parts: string[] = [];
  parts.push(`<defs><marker id="m-tri" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" orient="auto-start-reverse"><path d="M1 1 L11 6 L1 11 Z" fill="var(--m-bg, #fff)" stroke="currentColor"/></marker>
<marker id="m-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="currentColor"/></marker></defs>`);
  for (const e of layout.edges) {
    const d = e.points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    if (e.kind === 'sub') {
      // Drawn from the superclass down; the hollow triangle sits at the superclass end.
      parts.push(`<path class="m-sub" d="${d}" marker-start="url(#m-tri)" style="color:currentColor"><title>${esc(m.label(e.from))} is a ${esc(m.label(e.to))}</title></path>`);
      continue;
    }
    const link = m.links.find(l => l.property === e.property && l.from === e.from && l.to === e.to);
    const st = link?.scheme ? 'scheme' : link ? status(opts.mode, link) : '';
    parts.push(`<path class="m-link${st ? ` ${st}` : ''}" d="${d}" marker-end="url(#m-arr)"><title>${esc(short(e.property!))}: ${esc(m.label(e.from))} → ${esc(m.label(e.to))}</title></path>`);
    if (e.label) parts.push(`<text class="m-elabel${st ? ` ${st}` : ''}" x="${e.label.x.toFixed(1)}" y="${(e.label.y + 4).toFixed(1)}" text-anchor="middle">${st === 'added' ? '+ ' : ''}${esc(m.label(e.property!))}</text>`);
  }
  for (const b of layout.boxes.values()) {
    const k = m.classes.get(b.iri)!;
    const empty = opts.mode === 'both' && k.declared && k.instances === 0;
    const cls = ['m-cls', k.scheme ? 'm-scheme' : '', empty ? 'm-empty' : '', !k.declared && opts.mode === 'both' ? 'm-only-data' : ''].filter(Boolean).join(' ');
    const count = k.instances !== undefined ? String(k.instances) : k.scheme ? 'scheme' : '';
    parts.push(`<g class="${cls}" data-iri="${esc(b.iri)}" transform="translate(${b.x.toFixed(1)} ${b.y.toFixed(1)})" tabindex="0" role="button" aria-label="${esc(m.label(b.iri))}">`);
    parts.push(`<rect class="m-box${opts.selected === b.iri ? ' sel' : ''}" width="${b.w.toFixed(1)}" height="${b.h.toFixed(1)}" rx="4"/>`);
    parts.push(`<path class="m-head" d="M0 4 a4 4 0 0 1 4 -4 h${(b.w - 8).toFixed(1)} a4 4 0 0 1 4 4 v${HEAD - 4} h-${b.w.toFixed(1)} Z"/>`);
    parts.push(`<text class="m-name" x="${PAD}" y="19">${esc(clip(m.label(b.iri), (b.w - 2 * PAD) / 7.6 - count.length - 1))}</text>`);
    if (count) parts.push(`<text class="m-count" x="${(b.w - PAD).toFixed(1)}" y="19" text-anchor="end">${esc(count)}</text>`);
    const rows = boxRows(k);
    rows.slice(0, rows.length > MAX_ROWS + 1 ? MAX_ROWS : MAX_ROWS + 1).forEach((r, i) => {
      const y = HEAD + PAD / 2 + i * ROW + 13;
      const st = r.attr ? status(opts.mode, r.attr) : '';
      const name = r.left ? `${st === 'added' ? '+ ' : ''}${m.label(r.left)}` : '';
      const room = (b.w - 2 * PAD) / CHAR;
      parts.push(`<text class="m-row${st ? ` m-${st}` : ''}" x="${PAD}" y="${y}">${r.left ? `<title>${esc(short(r.left))}</title>` : ''}${esc(clip(name || r.right, room - (name ? Math.min(r.right.length, room / 2) + 1 : 0)))}</text>`);
      if (name && r.right) parts.push(`<text class="m-type${st ? ` m-${st}` : ''}" x="${(b.w - PAD).toFixed(1)}" y="${y}" text-anchor="end">${esc(clip(r.right, room / 2))}</text>`);
    });
    if (rows.length > MAX_ROWS + 1) parts.push(`<text class="m-type" x="${PAD}" y="${HEAD + PAD / 2 + MAX_ROWS * ROW + 13}">+${rows.length - MAX_ROWS} more</text>`);
    parts.push('</g>');
  }
  const style = opts.standalone ? `<style>${MODEL_SVG_STYLE}</style>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="model-svg" width="${Math.ceil(layout.width)}" height="${Math.ceil(layout.height)}" viewBox="0 0 ${Math.ceil(layout.width)} ${Math.ceil(layout.height)}">${style}${parts.join('\n')}</svg>`;
}

const clip = (s: string, n: number) => (s.length > Math.max(3, Math.floor(n)) ? `${s.slice(0, Math.max(2, Math.floor(n) - 1))}…` : s);

/** The model as a Mermaid classDiagram, to paste into documents. */
export function modelMermaid(m: EntityModel, mode: ModelMode): string {
  const ids = new Map<string, string>();
  const id = (iri: string) => {
    let v = ids.get(iri);
    if (!v) ids.set(iri, (v = (m.label(iri).replace(/[^A-Za-z0-9_]/g, '') || 'C').replace(/^(\d)/, 'C$1')));
    // Two classes with the same safe name get a number.
    return v;
  };
  const seen = new Map<string, number>();
  for (const k of m.classes.keys()) {
    const base = id(k);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    if (n) ids.set(k, `${base}_${n + 1}`);
  }
  const word = (s: string) => s.replace(/[{}"<>]/g, '').replace(/\s+/g, '_') || '_';
  const lines = ['classDiagram'];
  for (const k of m.classes.values()) {
    lines.push(`  class ${id(k.iri)}["${m.label(k.iri).replace(/"/g, "'")}"] {`);
    for (const a of k.attrs) {
      const st = status(mode, a);
      lines.push(`    ${st === 'added' ? '+' : st === 'unused' ? '~' : ''}${word(a.range || 'value')} ${word(m.label(a.property))}`);
    }
    for (const v of k.values) lines.push(`    ${word(v)}`);
    lines.push('  }');
    if (k.values.length) lines.push(`  <<enumeration>> ${id(k.iri)}`);
  }
  for (const k of m.classes.values()) for (const s of k.superclasses) if (m.classes.has(s)) lines.push(`  ${id(s)} <|-- ${id(k.iri)}`);
  for (const l of m.links) {
    const st = status(mode, l);
    lines.push(`  ${id(l.from)} ${st === 'added' ? '..>' : '-->'} ${id(l.to)} : ${m.label(l.property).replace(/[:"]/g, '')}`);
  }
  return lines.join('\n') + '\n';
}

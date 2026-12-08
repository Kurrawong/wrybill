import { sparqlButton } from './sparql-chip.ts';
import {
  MAPPING_PROPERTIES, NO_DOMAIN, ancestorsOf, compact, conceptParent, conceptsOf, narrowerOf, ontologyEntry, ontologyOf, otherStatements, triplesAbout,
  turtleFor, valuesOf, type Concept, type Entry, type Quad, type RdfTerm, type Tree, type ViewResult, type Vocab,
} from '@wrybill/core';
import { canvasPath } from './deployment.ts';
import { renderEntryFields, resourceHref, url as safeUrl, type TermLink } from '@wrybill/render';
import { OWL, SKOS, fieldName, members, noteUnlabelled, term } from './terms.ts';
import { anchor } from './ontology.ts';
import { searchHref } from './search.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';

export interface PanelOptions {
  /** Which page the panel is on; it decides the actions offered under the name. */
  where?: 'canvas' | 'browse';
  /** The language the labels are drawn in, for the language picker. The concept's own label language when absent. */
  lang?: string;
  /** Called when the language picker in the head changes. */
  setLang?: (lang: string) => void;
  /** Labels for IRIs the loaded data does not label, from the label lookup (labels.ts); a name falls back to its IRI. */
  labels?: (iris: string[]) => Promise<Map<string, string>>;
  /** The label the lookup already gave for an IRI: the label, null for none, undefined when not yet asked. */
  labelNow?: (iri: string) => string | null | undefined;
}

/** An IRI's scheme and host, or '' for one that is not a URL. */
const originOf = (iri: string) => { try { return new URL(iri).origin; } catch { return ''; } };

/** The lookup's answers known while a panel is drawn; set by renderPanel. */
let knownLabel: PanelOptions['labelNow'];

/**
 * An IRI's name. A label the lookup already gave is drawn at once, and so is `fallback` when it
 * found none. An IRI not yet asked about is a placeholder, which shows only if the answer takes
 * longer than a moment (app.css .lbl-wait), and gets the label or `fallback` when the answer comes.
 * So a name is drawn once: no IRI that turns into a label a moment later.
 */
const labelled = (iri: string, fallback: string) => {
  const known = knownLabel?.(iri);
  if (known !== undefined) return esc(known ?? fallback);
  return `<span class="lbl-wait" data-label="${esc(iri)}" data-fallback="${esc(fallback)}" aria-busy="true"></span>`;
};

/** Puts the label lookup's answers into the placeholders `labelled` drew, for as long as they are still on the page. */
function fillLabels(el: HTMLElement, opts: PanelOptions) {
  const spots = [...el.querySelectorAll<HTMLElement>('[data-label]')];
  if (!spots.length) return;
  const put = (found: Map<string, string>) => {
    for (const s of spots) {
      if (!s.isConnected) continue;
      s.textContent = found.get(s.dataset.label!) ?? s.dataset.fallback ?? s.dataset.label!;
      s.classList.remove('lbl-wait');
      s.removeAttribute('aria-busy');
    }
  };
  if (!opts.labels) { put(new Map()); return; }
  void opts.labels([...new Set(spots.map(s => s.dataset.label!))]).then(put, () => put(new Map()));
}


const icon = (name: string) => `<svg class="i sm" aria-hidden="true"><use href="#i-${name}"/></svg>`;

const tag = (text: string, title = '') => `<span class="tag"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;

interface Head {
  tree: Tree;
  id: string;
  eyebrow: string;
  label: string;
  unlabelled: boolean;
  /** [href, icon, label] triples: the places the term can be opened. */
  actions: [string, string, string][];
  /** Tags after the name: language, deprecated, external. */
  tags?: string[];
  deprecated?: boolean;
  /** Every broader path, the canonical one first; each is the ids from the scheme down to the parent. */
  paths?: string[][];
  /** The languages to offer in the picker, with the one drawn. */
  languages?: { all: string[]; current?: string };
  /** True for a concept with narrower concepts: a search box scoped to its branch. */
  branch?: boolean;
}

/**
 * The panel's head: the path down to the term (one line per broader path), its name with its
 * branch colour, its IRI with a copy button, and the places it can be opened.
 */
function head(h: Head): string {
  const { tree, id } = h;
  const n = tree.nodes.get(id);
  const paths = h.paths ?? (n && id !== tree.root ? [ancestorsOf(tree, id)] : []);
  const color = !n || n.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${n.branch % 8})`;
  const crumbs = (path: string[], also: boolean) => `<div class="crumbs">` +
    path.map(c => `<button class="crumb" data-go="${esc(c)}">${esc(tree.nodes.get(c)!.label)}</button>`).join('<span class="sep">›</span>') +
    (also ? ` ${tag('also', 'Another broader concept')}` : '') + `</div>`;
  const lang = h.languages && h.languages.all.length > 1
    ? `<select class="lang" aria-label="Language">${h.languages.all.map(l => `<option value="${esc(l)}"${l === h.languages!.current ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`
    : '';
  const search = h.branch
    ? `<form class="branch-search" role="search"><input type="search" name="q" placeholder="Search here" aria-label="Search here" autocomplete="off"></form>`
    : '';
  return `<div class="panel-head" style="--branch:${color}">` +
    (paths.length ? paths.map((p, i) => crumbs(p, i > 0)).join('') : `<div class="eyebrow">${esc(h.eyebrow)}</div>`) +
    `<h2 class="${[h.unlabelled ? 'iri' : '', h.deprecated ? 'deprecated' : ''].filter(Boolean).join(' ')}"><span class="dot"></span><span class="name">${esc(h.label)}</span>${(h.tags ?? []).join('')}</h2>` +
    `<div class="iri"><span>${esc(id)}</span><button class="btn icon ghost sm" data-copy="${esc(id)}" title="Copy IRI" aria-label="Copy IRI">${icon('copy')}</button></div>` +
    `<div class="panel-actions">${h.actions.map(([href, ic, text]) => `<a class="btn sm" href="${esc(href)}" data-nav>${icon(ic)} ${esc(text)}</a>`).join('')}${lang}${sparqlButton('closure')}</div>` +
    search +
    `</div>`;
}

const canvasHref = (id: string) => `${canvasPath()}?at=${encodeURIComponent(id)}`;
const browseHref = (id: string) => `/browse?at=${encodeURIComponent(id)}`;

/** What is under a blank node, as "property value" pairs, one level at a time. A raw blank node label is never shown. */
function nested(vocab: Vocab, node: string, seen = new Set<string>()): string {
  seen.add(node);
  const pairs = vocab.quads.filter(q => q.subject.termType === 'BlankNode' && q.subject.value === node).map(q => {
    const o = q.object;
    const value = o.termType === 'NamedNode' ? esc(compact(o.value, vocab.prefixes) ?? o.value)
      : o.termType === 'BlankNode' ? (seen.has(o.value) ? '' : nested(vocab, o.value, seen))
      : esc(o.value);
    return `<span class="mono">${esc(compact(q.predicate.value, vocab.prefixes) ?? q.predicate.value)}</span> ${value}`;
  });
  return `<div class="text">${pairs.join(' · ')}</div>`;
}

/** The tags after a name: the label's language when several are loaded, deprecated, and an external term's source. */
function conceptTags(vocab: Vocab, c: Concept): string[] {
  const out: string[] = [];
  if (vocab.languages.length > 1 && c.lang) out.push(tag(c.lang, 'Language of the label'));
  if (c.deprecated) out.push(tag('deprecated'));
  if (c.external) out.push(tag(c.external, 'Defined outside this ontology'));
  return out;
}

/** Wires the head's language picker and branch search after the markup is in place. */
function wireHead(el: HTMLElement, id: string, opts: PanelOptions) {
  el.querySelector<HTMLSelectElement>('.panel-head select.lang')?.addEventListener('change', e => opts.setLang?.((e.target as HTMLSelectElement).value));
  el.querySelector<HTMLFormElement>('.branch-search')?.addEventListener('submit', e => {
    e.preventDefault();
    const q = new FormData(e.target as HTMLFormElement).get('q')?.toString().trim() ?? '';
    el.dispatchEvent(new CustomEvent('navigate', { bubbles: true, detail: { path: searchHref(q, id) } }));
  });
}

/** Statements as "predicate: values" rows, for what an entry's fields or a record's fields do not show. */
function statementRows(vocab: Vocab, tree: Tree, quads: Quad[], chips: (ids: string[]) => string): string {
  const home = originOf(quads[0]?.subject.value ?? '');
  const byPred = new Map<string, RdfTerm[]>();
  for (const q of quads) byPred.set(q.predicate.value, [...(byPred.get(q.predicate.value) ?? []), q.object]);
  let out = '';
  for (const [p, terms] of byPred) {
    const concepts = terms.filter(t => t.termType === 'NamedNode' && tree.nodes.has(t.value)).map(t => t.value);
    // An IRI outside the tree, named by its label where the lookup has one: on the subject's host it
    // opens on its resource page here; on another host, such as a web page it cites, it opens there.
    const parts = terms.filter(t => !(t.termType === 'NamedNode' && tree.nodes.has(t.value))).map(t => t.termType === 'NamedNode'
      ? `<a class="text" ${originOf(t.value) === home ? `href="${esc(resourceHref(t.value))}" data-nav` : `href="${esc(safeUrl(t.value))}" target="_blank" rel="noopener"`} title="${esc(t.value)}">${labelled(t.value, compact(t.value, vocab.prefixes) ?? t.value)}</a>`
      : t.termType === 'BlankNode' ? nested(vocab, t.value)
      : `<div class="text">${esc(t.value)}${t.language ? ' ' + tag(t.language) : ''}</div>`);
    const name = fieldName(p);
    out += `<dt title="${esc(p)}">${name ? esc(name) : labelled(p, compact(p, vocab.prefixes) ?? p)}</dt><dd>${concepts.length ? chips(concepts) : ''}${parts.join('')}</dd>`;
  }
  return out;
}

/** Predicates an ontology entry's fields draw from, beyond the fixed ones `otherStatements` leaves out. */
const ENTRY_COVERED = new Set([
  'equivalentClass', 'disjointWith', 'inverseOf', 'equivalentProperty', 'propertyDisjointWith', 'deprecated', 'versionInfo',
].map(k => OWL + k).concat([RDFS + 'subPropertyOf', RDFS + 'isDefinedBy', SKOS + 'definition', 'http://purl.org/dc/terms/description']));

/** An ontology term as a LODE-style entry. Terms it names go to their own entry, in the tree or not. */
function renderEntryPanel(el: HTMLElement, vocab: Vocab, tree: Tree, entry: Entry, opts: PanelOptions) {
  const ttl = turtleFor(vocab, entry.iri);
  if (entry.label.unlabelled) noteUnlabelled(entry.iri, 'panel');
  const c = vocab.concepts.get(entry.iri);
  const actions: [string, string, string][] = [
    [resourceHref(entry.iri), 'open', 'Page'],
    [`/ontology#${anchor(entry.iri)}`, 'doc', 'Ontology'],
  ];
  if (tree.nodes.has(entry.iri)) actions.push(opts.where === 'browse' ? [canvasHref(entry.iri), 'grid', 'Canvas'] : [browseHref(entry.iri), 'cols', 'Stepped']);
  const other = otherStatements(vocab, entry.iri, ENTRY_COVERED);
  const chips = (ids: string[]) => `<div class="chips">${ids.map(i => `<button class="chip" data-go="${esc(i)}" title="${esc(i)}">${esc(tree.nodes.get(i)!.label)}</button>`).join('')}</div>`;
  el.innerHTML =
    head({
      tree, id: entry.iri, eyebrow: term(entry.type), label: entry.label.text, unlabelled: !!entry.label.unlabelled, actions,
      tags: c ? conceptTags(vocab, c) : [], deprecated: c?.deprecated,
      languages: { all: vocab.languages, current: opts.lang ?? c?.lang },
    }) +
    `<div class="panel-body">` +
    (entry.definition ? `<p class="def prose">${esc(entry.definition)}</p>` : '') +
    String(renderEntryFields(entry, entryLink(vocab, tree))) +
    (other.length ? `<details><summary>Statements · ${other.length}</summary><dl>${statementRows(vocab, tree, other, chips)}</dl></details>` : '') +
    (ttl ? `<details><summary>Turtle</summary><pre>${esc(ttl)}</pre></details>` : '') +
    `</div>`;
  wireHead(el, entry.iri, opts);
}

const entryLink = (vocab: Vocab, tree: Tree): TermLink => iri =>
  tree.nodes.has(iri) || ontologyEntry(vocab, iri) ? { href: '#', go: iri } : undefined;

/** The prefix of a mapping target's namespace, as its scheme's tag; its host when no prefix fits. */
function schemeTag(iri: string, prefixes: Record<string, string>): string {
  const curie = compact(iri, prefixes);
  if (curie) return curie.slice(0, curie.indexOf(':'));
  try { return new URL(iri).host; } catch { return ''; }
}

/** The properties a SKOS record shows in its own rows; everything else goes under "other properties". */
const SHOWN = new Set([
  ...['prefLabel', 'altLabel', 'hiddenLabel', 'notation', 'definition', 'scopeNote', 'example', 'broader', 'narrower', 'related',
    'inScheme', 'topConceptOf', 'member', 'memberList'].map(k => SKOS + k),
  ...MAPPING_PROPERTIES, RDF_TYPE, OWL + 'deprecated',
]);

export function renderPanel(el: HTMLElement, vocab: Vocab, tree: Tree, id: string, view?: ViewResult, opts: PanelOptions = {}) {
  knownLabel = opts.labelNow;
  try { drawPanel(el, vocab, tree, id, view, opts); } finally { knownLabel = undefined; }
  fillLabels(el, opts);
}

function drawPanel(el: HTMLElement, vocab: Vocab, tree: Tree, id: string, view?: ViewResult, opts: PanelOptions = {}) {
  if (vocab.style === 'owl') {
    const entry = ontologyEntry(vocab, id);
    if (entry) { renderEntryPanel(el, vocab, tree, entry, opts); return; }
    if (id === NO_DOMAIN) {
      const m = ontologyOf(vocab);
      const items = m.unattached.map(u => [m.label(u.property), ...(u.range.length ? [{ text: '→', kw: true }, ...u.range] : [])]);
      el.innerHTML = `<div class="panel-head"><h2>${esc(tree.nodes.get(id)!.label)}</h2></div><div class="panel-body">` +
        String(renderEntryFields({ iri: id, kind: 'class', type: '', label: { text: '' }, fields: [{ key: 'properties', items }] }, entryLink(vocab, tree))) + `</div>`;
      return;
    }
  }
  const n = tree.nodes.get(id);
  if (!n) { el.innerHTML = ''; return; }
  const inTree = (ids: string[]) => ids.filter(i => tree.nodes.has(i));
  const chips = (ids: string[]) => `<div class="chips">${ids.map(i => {
    const m = tree.nodes.get(i)!;
    const color = m.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${m.branch % 8})`;
    const dep = m.concept?.deprecated ? ' deprecated' : '';
    return `<button class="chip${dep}" data-go="${esc(i)}" style="--branch:${color}" title="${esc(i)}"><span class="dot"></span>${esc(m.label)}</button>`;
  }).join('')}</div>`;
  const plainChips = (labels: string[]) => `<div class="chips">${labels.map(l => `<span class="chip">${esc(l)}</span>`).join('')}</div>`;
  const row = (k: string, v: string, title = '') => `<dt${title ? ` title="${esc(title)}"` : ''}>${k}</dt><dd>${v}</dd>`;
  const skos = (k: string) => esc(term(SKOS + k));
  const skosRow = (k: string, v: string) => row(skos(k), v, SKOS + k);
  // A row for a part: named by the property a view gives the part to, else by the SKOS property.
  const PART_SKOS = { notation: 'notation', definition: 'definition', alt: 'altLabel', parent: 'broader', child: 'narrower', link: 'related' } as const;
  const partProperty = (part: keyof typeof PART_SKOS) => view?.roles[part][0] ?? SKOS + PART_SKOS[part];
  const partRow = (part: keyof typeof PART_SKOS, v: string, title?: string) => {
    const p = partProperty(part);
    return row(esc(term(p, vocab.prefixes)), v, title ?? p);
  };
  const prose = (text: string) => `<div class="def prose">${esc(text)}</div>`;
  const collectionChips = (ids: string[]) => plainChips(ids.map(i => vocab.collections?.find(c => c.iri === i)?.label ?? compact(i, vocab.prefixes) ?? i));
  // An ontology's parents and links come from several properties; the view's details rows name each one.
  const owl = vocab.style === 'owl';

  let dl = '';
  let def: string | undefined;
  let paths: string[][] | undefined;
  let tags: string[] = [];
  let branch = false;
  let lang: string | undefined;
  if (n.scheme) {
    def = n.scheme.definition;
    const count = conceptsOf(tree).length;
    const classes = [...tree.nodes.values()].some(m => m.rows);
    dl += row(owl ? (classes ? 'classes' : 'terms') : members(vocab), `<div class="num">${count}</div>`);
    dl += row('depth', `<div class="num">${Math.max(...tree.order.map(i => tree.nodes.get(i)!.depth))}</div>`);
    if (!owl && !vocab.instancesOf) dl += skosRow('hasTopConcept', chips(n.kids));
    const cols = (vocab.collections ?? []).filter(c => !c.schemes.length || c.schemes.includes(n.id));
    if (cols.length) dl += row(esc(term(SKOS + 'Collection')), collectionChips(cols.map(c => c.iri)), SKOS + 'Collection');
  } else if (n.collection) {
    const col = n.collection;
    if (col.definition) def = col.definition;
    dl += row('members', `<div class="num">${col.members.length}</div>`);
    dl += row('', chips(inTree(col.members)));
    if (col.ordered) dl += row('order', `<div class="text">${esc(term(SKOS + 'OrderedCollection'))}</div>`);
  } else if (n.concept!.group) {
    dl += row('terms', `<div class="num">${n.kids.length}</div>`);
    dl += row('', chips(n.kids));
  } else {
    const c = n.concept!;
    lang = opts.lang ?? c.lang;
    tags = conceptTags(vocab, c);
    const broader = inTree(c.broader);
    const parent = conceptParent(tree, id);
    if (!owl && broader.length > 1) {
      paths = [ancestorsOf(tree, id), ...broader.filter(b => b !== parent).map(b => [...ancestorsOf(tree, b), b])];
    }
    const narrower = narrowerOf(tree, id);
    branch = !owl && narrower.length > 0;
    // The record in thesaurus order: notation, definition, notes, then the hierarchy, then mappings, scheme, collections.
    if (c.notation) dl += partRow('notation', `<div class="text mono">${esc(c.notation)}</div>`);
    if (c.definition) dl += partRow('definition', prose(c.definition));
    if (c.scopeNote) dl += skosRow('scopeNote', prose(c.scopeNote));
    if (c.example) dl += skosRow('example', prose(c.example));
    if (c.altLabels.length) dl += partRow('alt', plainChips(c.altLabels), 'also called');
    // A view that names only one direction of the hierarchy has no property to name the other row by.
    const own = (part: 'parent' | 'child') => partProperty(part) !== SKOS + PART_SKOS[part];
    const oneWay = own('parent') !== own('child');
    if (!owl && broader.length) dl += oneWay && !own('parent') ? row('parents', chips(broader)) : partRow('parent', chips(broader));
    if (narrower.length) dl += owl || (oneWay && !own('child')) ? row('children', chips(narrower)) : partRow('child', chips(narrower));
    if (!owl && inTree(c.related).length) dl += partRow('link', chips(inTree(c.related)));
    for (const p of MAPPING_PROPERTIES) {
      const targets = (c.mappings ?? []).filter(m => m.property === p).map(m => m.target);
      if (!targets.length) continue;
      dl += row(esc(term(p)), `<div class="chips">${targets.map(t => {
        const known = vocab.concepts.get(t);
        const text = known ? known.label : compact(t, vocab.prefixes) ?? t;
        const scheme = schemeTag(t, vocab.prefixes);
        return `<a class="chip" href="${esc(resourceHref(t))}" data-nav title="${esc(t)}">${esc(text)}${scheme ? ' ' + tag(scheme) : ''}</a>`;
      }).join('')}</div>`, p);
    }
    // Only when the data declares it; a concept the tree places at the top may not be a declared top concept.
    const declared = valuesOf(vocab, c.iri, SKOS + 'topConceptOf').some(t => t.value === tree.root)
      || valuesOf(vocab, tree.root, SKOS + 'hasTopConcept').some(t => t.value === c.iri);
    if (!owl && declared) dl += skosRow('topConceptOf', chips([tree.root]));
    else if (!owl && c.schemes.length) {
      const inTreeSchemes = c.schemes.filter(s => s === tree.root);
      const others = c.schemes.filter(s => s !== tree.root).map(s => {
        const known = vocab.schemes.find(x => x.iri === s)?.label;
        return `<a class="chip" href="${esc(resourceHref(s))}" data-nav title="${esc(s)}">${known ? esc(known) : labelled(s, compact(s, vocab.prefixes) ?? s)}</a>`;
      });
      dl += skosRow('inScheme', (inTreeSchemes.length ? chips(inTreeSchemes) : '') + (others.length ? `<div class="chips">${others.join('')}</div>` : ''));
    }
    if (c.collections?.length) dl += row(esc(term(SKOS + 'Collection')), collectionChips(c.collections), SKOS + 'Collection');
    // Every other statement about the concept, in source order, including a view's details properties.
    // The properties a view gives a part to have their own rows above, except the labels.
    const parted = new Set(view ? (['alt', 'hidden', 'notation', 'definition', 'parent', 'child', 'link'] as const).flatMap(p => view.roles[p]) : []);
    const other = triplesAbout(vocab, c.iri).filter(q => !SHOWN.has(q.predicate.value) && !parted.has(q.predicate.value));
    dl += statementRows(vocab, tree, other, chips);
    if (view) {
      const missing = view.missing.get(c.iri);
      if (missing?.length) dl += row('missing', `<div class="text warn">${missing.map(path => esc(path.map(p => fieldName(p) ?? compact(p, vocab.prefixes) ?? p).join('/'))).join(', ')}</div>`);
    }
  }
  if (n.unlabelled) noteUnlabelled(id, 'panel');
  const ttl = n.collection ? turtleFor(vocab, n.collection.iri) : turtleFor(vocab, id);
  const actions: [string, string, string][] = n.scheme
    ? [['/list', 'open', 'List'], ['/search', 'search', 'Search']]
    : n.collection ? []
    : [[resourceHref(id), 'open', 'Page'], opts.where === 'browse' ? [canvasHref(id), 'grid', 'Canvas'] : [browseHref(id), 'cols', 'Stepped']];
  const eyebrow = n.scheme ? term(owl ? OWL + 'Ontology' : vocab.instancesOf ? 'http://www.w3.org/2000/01/rdf-schema#Class' : SKOS + 'ConceptScheme')
    : n.collection ? term(SKOS + (n.collection.ordered ? 'OrderedCollection' : 'Collection'))
    : n.concept!.group ? 'Group'
    : vocab.instancesOf && !n.concept!.kind ? tree.nodes.get(tree.root)!.label
    : term(n.concept!.kind ?? SKOS + 'Concept');
  el.innerHTML =
    head({
      tree, id, eyebrow, label: n.label, unlabelled: !!n.unlabelled, actions, tags, paths, branch,
      deprecated: n.concept?.deprecated,
      languages: n.concept && !n.concept.group ? { all: vocab.languages, current: lang } : undefined,
    }) +
    `<div class="panel-body">` +
    (def ? `<p class="def prose">${esc(def)}</p>` : '') +
    `<dl>${dl}</dl>` +
    (ttl ? `<details><summary>${n.scheme ? 'Turtle' : `Turtle · ${ttl.split('\n').length} lines`}</summary><pre>${esc(ttl)}</pre></details>` : '') +
    `</div>`;
  wireHead(el, id, opts);
}

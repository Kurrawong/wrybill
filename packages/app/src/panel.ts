import { NO_DOMAIN, compact, ontologyEntry, ontologyOf, turtleFor, valuesOf, type Entry, type Tree, type ViewResult, type Vocab } from '@wrybill/core';
import { renderEntryFields, url as safeUrl, type TermLink } from '@wrybill/render';
import { OWL, SKOS, noteUnlabelled, term } from './terms.ts';
import { anchor } from './ontology.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface PanelOptions {
  /** Which page the panel is on; it decides the actions offered under the name. */
  where?: 'canvas' | 'browse';
}

const icon = (name: string) => `<svg class="i sm" aria-hidden="true"><use href="#i-${name}"/></svg>`;

/**
 * The panel's head: the path down to the term, its name with its branch colour, its IRI with a
 * copy button, and the places it can be opened. `actions` are [href, icon, label] triples.
 */
function head(tree: Tree, id: string, eyebrow: string, label: string, unlabelled: boolean, actions: [string, string, string][]): string {
  const n = tree.nodes.get(id);
  const crumbs: string[] = [];
  if (n && id !== tree.root) {
    for (let p = n.parent; p; p = tree.nodes.get(p)!.parent) crumbs.unshift(p);
  }
  const color = !n || n.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${n.branch % 8})`;
  return `<div class="panel-head" style="--branch:${color}">` +
    (crumbs.length ? `<div class="crumbs">${crumbs.map(c => `<button class="crumb" data-go="${esc(c)}">${esc(tree.nodes.get(c)!.label)}</button>`).join('<span class="sep">›</span>')}</div>`
      : `<div class="eyebrow">${esc(eyebrow)}</div>`) +
    `<h2 class="${unlabelled ? 'iri' : ''}"><span class="dot"></span>${esc(label)}</h2>` +
    `<div class="iri"><span>${esc(id)}</span><button class="btn icon ghost sm" data-copy="${esc(id)}" title="Copy IRI" aria-label="Copy IRI">${icon('copy')}</button></div>` +
    `<div class="panel-actions">${actions.map(([href, ic, text]) => `<a class="btn sm" href="${esc(href)}" data-nav>${icon(ic)} ${esc(text)}</a>`).join('')}</div>` +
    `</div>`;
}

const canvasHref = (id: string) => `/?at=${encodeURIComponent(id)}`;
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

/** An ontology term as a LODE-style entry. Terms it names go to their own entry, in the tree or not. */
function renderEntryPanel(el: HTMLElement, vocab: Vocab, tree: Tree, entry: Entry, opts: PanelOptions) {
  const ttl = turtleFor(vocab, entry.iri);
  if (entry.label.unlabelled) noteUnlabelled(entry.iri, 'panel');
  const actions: [string, string, string][] = [
    [`/resource?iri=${encodeURIComponent(entry.iri)}`, 'open', 'Page'],
    [`/ontology#${anchor(entry.iri)}`, 'doc', 'Document'],
  ];
  if (tree.nodes.has(entry.iri)) actions.push(opts.where === 'browse' ? [canvasHref(entry.iri), 'grid', 'Canvas'] : [browseHref(entry.iri), 'cols', 'Browse here']);
  el.innerHTML =
    head(tree, entry.iri, term(entry.type), entry.label.text, !!entry.label.unlabelled, actions) +
    `<div class="panel-body">` +
    (entry.definition ? `<p class="def">${esc(entry.definition)}</p>` : '') +
    String(renderEntryFields(entry, entryLink(vocab, tree))) +
    (ttl ? `<details><summary>Turtle</summary><pre>${esc(ttl)}</pre></details>` : '') +
    `</div>`;
}

const entryLink = (vocab: Vocab, tree: Tree): TermLink => iri =>
  tree.nodes.has(iri) || ontologyEntry(vocab, iri) ? { href: '#', go: iri } : undefined;

export function renderPanel(el: HTMLElement, vocab: Vocab, tree: Tree, id: string, view?: ViewResult, opts: PanelOptions = {}) {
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
    return `<button class="chip" data-go="${esc(i)}" style="--branch:${color}" title="${esc(i)}"><span class="dot"></span>${esc(m.label)}</button>`;
  }).join('')}</div>`;
  const row = (k: string, v: string) => `<dt>${k}</dt><dd>${v}</dd>`;
  const skos = (k: string) => esc(term(SKOS + k));
  // An ontology's parents and links come from several properties; the view's details rows name each one.
  const owl = vocab.style === 'owl';

  let dl = '';
  let def: string | undefined;
  if (n.scheme) {
    def = n.scheme.definition;
    const count = tree.order.filter(i => tree.nodes.get(i)!.concept && !tree.nodes.get(i)!.concept!.group).length;
    const classes = [...tree.nodes.values()].some(m => m.rows);
    dl += row(owl ? (classes ? 'classes' : 'terms') : 'concepts', `<div class="num">${count}</div>`);
    dl += row('depth', `<div class="num">${Math.max(...tree.order.map(i => tree.nodes.get(i)!.depth))}</div>`);
    if (!owl) dl += row(skos('hasTopConcept'), chips(n.kids));
  } else if (n.concept!.group) {
    dl += row('terms', `<div class="num">${n.kids.length}</div>`);
    dl += row('', chips(n.kids));
  } else {
    const c = n.concept!;
    def = c.definition;
    if (c.notation) dl += row(skos('notation'), `<div class="text">${esc(c.notation)}</div>`);
    if (c.altLabels.length) dl += row(skos('altLabel'), `<div class="text">${c.altLabels.map(esc).join(', ')}</div>`);
    if (!owl && inTree(c.broader).length) dl += row(skos('broader'), chips(inTree(c.broader)));
    // Only when the data declares it; a concept the tree places at the top may not be a declared top concept.
    const declared = valuesOf(vocab, c.iri, SKOS + 'topConceptOf').some(t => t.value === tree.root)
      || valuesOf(vocab, tree.root, SKOS + 'hasTopConcept').some(t => t.value === c.iri);
    if (!owl && declared) dl += row(skos('topConceptOf'), chips([tree.root]));
    if (inTree(c.narrower).length) dl += row(owl ? 'children' : skos('narrower'), chips(inTree(c.narrower)));
    if (!owl && inTree(c.related).length) dl += row(skos('related'), chips(inTree(c.related)));
    if (view) {
      // Properties the view shows in the panel, other than those already shown above.
      const shown = new Set(['definition', 'notation', 'altLabel', 'broader', 'narrower', 'related'].map(k => SKOS + k));
      for (const p of view.details) {
        if (shown.has(p)) continue;
        const terms = valuesOf(vocab, c.iri, p);
        if (!terms.length) continue;
        const concepts = terms.filter(t => t.termType === 'NamedNode' && tree.nodes.has(t.value)).map(t => t.value);
        const others = terms.filter(t => !(t.termType === 'NamedNode' && tree.nodes.has(t.value)));
        const parts = others.map(t => t.termType === 'NamedNode'
          ? `<a class="text" href="${esc(safeUrl(t.value))}" target="_blank" rel="noopener">${esc(compact(t.value, vocab.prefixes) ?? t.value)}</a>`
          : t.termType === 'BlankNode' ? nested(vocab, t.value)
          : `<div class="text">${esc(t.value)}</div>`);
        dl += row(esc(compact(p, vocab.prefixes) ?? p), (concepts.length ? chips(concepts) : '') + parts.join(''));
      }
      const missing = view.missing.get(c.iri);
      if (missing?.length) dl += row('missing', `<div class="text warn">${missing.map(path => esc(path.map(p => compact(p, vocab.prefixes) ?? p).join('/'))).join(', ')}</div>`);
    }
  }
  if (n.unlabelled) noteUnlabelled(id, 'panel');
  const ttl = turtleFor(vocab, id);
  const actions: [string, string, string][] = n.scheme
    ? [['/list', 'open', 'List'], ['/search', 'search', 'Search']]
    : [[`/resource?iri=${encodeURIComponent(id)}`, 'open', 'Page'], opts.where === 'browse' ? [canvasHref(id), 'grid', 'Canvas'] : [browseHref(id), 'cols', 'Browse here']];
  const eyebrow = n.scheme ? term(owl ? OWL + 'Ontology' : SKOS + 'ConceptScheme') : n.concept!.group ? 'Group' : term(n.concept!.kind ?? SKOS + 'Concept');
  el.innerHTML =
    head(tree, id, eyebrow, n.label, !!n.unlabelled, actions) +
    `<div class="panel-body">` +
    (def ? `<p class="def">${esc(def)}</p>` : '') +
    `<dl>${dl}</dl>` +
    (ttl ? `<details><summary>${n.scheme ? 'Turtle' : `Turtle · ${ttl.split('\n').length} lines`}</summary><pre>${esc(ttl)}</pre></details>` : '') +
    `</div>`;
}

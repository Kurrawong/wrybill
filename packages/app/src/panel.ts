import { NO_DOMAIN, compact, ontologyEntry, ontologyOf, turtleFor, valuesOf, type Entry, type Tree, type ViewResult, type Vocab } from '@wrybill/core';
import { renderEntryFields, url as safeUrl, type TermLink } from '@wrybill/render';
import { OWL, SKOS, noteUnlabelled, term } from './terms.ts';
import { anchor } from './ontology.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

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
function renderEntryPanel(el: HTMLElement, vocab: Vocab, tree: Tree, entry: Entry) {
  const ttl = turtleFor(vocab, entry.iri);
  if (entry.label.unlabelled) noteUnlabelled(entry.iri, 'panel');
  el.innerHTML =
    `<div><div class="eyebrow">${esc(term(entry.type))}</div>` +
    `<h2>${esc(entry.label.text)}</h2><div class="iri">${esc(entry.iri)}</div>` +
    `<a class="open-page" href="/resource?iri=${encodeURIComponent(entry.iri)}" data-nav>Open page</a>` +
    `<a class="open-page" href="/ontology#${anchor(entry.iri)}" data-nav>Open in document</a></div>` +
    (entry.definition ? `<p class="def">${esc(entry.definition)}</p>` : '') +
    String(renderEntryFields(entry, entryLink(vocab, tree))) +
    (ttl ? `<details><summary>Turtle</summary><pre>${esc(ttl)}</pre></details>` : '');
}

const entryLink = (vocab: Vocab, tree: Tree): TermLink => iri =>
  tree.nodes.has(iri) || ontologyEntry(vocab, iri) ? { href: '#', go: iri } : undefined;

export function renderPanel(el: HTMLElement, vocab: Vocab, tree: Tree, id: string, view?: ViewResult) {
  if (vocab.style === 'owl') {
    const entry = ontologyEntry(vocab, id);
    if (entry) { renderEntryPanel(el, vocab, tree, entry); return; }
    if (id === NO_DOMAIN) {
      const m = ontologyOf(vocab);
      const items = m.unattached.map(u => [m.label(u.property), ...(u.range.length ? [{ text: '→', kw: true }, ...u.range] : [])]);
      el.innerHTML = `<div><h2>${esc(tree.nodes.get(id)!.label)}</h2></div>` +
        String(renderEntryFields({ iri: id, kind: 'class', type: '', label: { text: '' }, fields: [{ key: 'properties', items }] }, entryLink(vocab, tree)));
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
  el.innerHTML =
    `<div><div class="eyebrow">${esc(n.scheme ? term(owl ? OWL + 'Ontology' : SKOS + 'ConceptScheme') : term(n.concept!.kind ?? SKOS + 'Concept'))}</div>` +
    `<h2>${esc(n.label)}</h2><div class="iri">${esc(id)}</div>` +
    `<a class="open-page" href="${n.scheme ? '/list' : `/resource?iri=${encodeURIComponent(id)}`}" data-nav>${n.scheme ? 'Open list' : 'Open page'}</a></div>` +
    (def ? `<p class="def">${esc(def)}</p>` : '') +
    `<dl>${dl}</dl>` +
    (ttl ? `<details><summary>Turtle</summary><pre>${esc(ttl)}</pre></details>` : '');
}

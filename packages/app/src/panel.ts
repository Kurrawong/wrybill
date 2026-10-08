import { compact, turtleFor, valuesOf, type Tree, type ViewResult, type Vocab } from '@wrybill/core';
import { url as safeUrl } from '@wrybill/render';

const SKOS = 'http://www.w3.org/2004/02/skos/core#';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderPanel(el: HTMLElement, vocab: Vocab, tree: Tree, id: string, view?: ViewResult) {
  const n = tree.nodes.get(id);
  if (!n) { el.innerHTML = ''; return; }
  const inTree = (ids: string[]) => ids.filter(i => tree.nodes.has(i));
  const chips = (ids: string[]) => `<div class="chips">${ids.map(i => {
    const m = tree.nodes.get(i)!;
    const color = m.branch < 0 ? 'var(--wb-fg)' : `var(--wb-b${m.branch % 8})`;
    return `<button class="chip" data-go="${esc(i)}" style="--branch:${color}" title="${esc(i)}"><span class="dot"></span>${esc(m.label)}</button>`;
  }).join('')}</div>`;
  const row = (k: string, v: string) => `<dt>${k}</dt><dd>${v}</dd>`;

  let dl = '';
  let def: string | undefined;
  if (n.scheme) {
    def = n.scheme.definition;
    dl += row('concepts', `<div class="num">${tree.order.length - 1}</div>`);
    dl += row('depth', `<div class="num">${Math.max(...tree.order.map(i => tree.nodes.get(i)!.depth))}</div>`);
    dl += row('top', chips(n.kids));
  } else {
    const c = n.concept!;
    def = c.definition;
    if (c.notation) dl += row('notation', `<div class="text">${esc(c.notation)}</div>`);
    if (c.altLabels.length) dl += row('altLabel', `<div class="text">${c.altLabels.map(esc).join(', ')}</div>`);
    dl += n.depth === 1 ? row('top of', chips([tree.root])) : row('broader', chips(inTree(c.broader)));
    if (inTree(c.narrower).length) dl += row('narrower', chips(inTree(c.narrower)));
    if (inTree(c.related).length) dl += row('related', chips(inTree(c.related)));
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
          : `<div class="text">${esc(t.value)}</div>`);
        dl += row(esc(compact(p, vocab.prefixes) ?? p), (concepts.length ? chips(concepts) : '') + parts.join(''));
      }
      const missing = view.missing.get(c.iri);
      if (missing?.length) dl += row('missing', `<div class="text warn">${missing.map(p => esc(compact(p, vocab.prefixes) ?? p)).join(', ')}</div>`);
    }
  }
  const ttl = turtleFor(vocab, id);
  el.innerHTML =
    `<div><div class="eyebrow">${n.scheme ? 'skos:ConceptScheme' : 'skos:Concept'}</div>` +
    `<h2>${esc(n.label)}</h2><div class="iri">${esc(id)}</div>` +
    `<a class="open-page" href="${n.scheme ? '/list' : `/resource?iri=${encodeURIComponent(id)}`}" data-nav>${n.scheme ? 'Open list' : 'Open page'}</a></div>` +
    (def ? `<p class="def">${esc(def)}</p>` : '') +
    `<dl>${dl}</dl>` +
    (ttl ? `<details><summary>Turtle</summary><pre>${esc(ttl)}</pre></details>` : '');
}

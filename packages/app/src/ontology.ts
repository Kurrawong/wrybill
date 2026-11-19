import { EntrySearch, highlightRanges, jsonldFor, ontologyDoc, turtleFor, type Hit } from '@wrybill/core';
import { canvasPath } from './deployment.ts';
import { html, renderOntologyDoc } from '@wrybill/render';
import type { Dataset } from './pages.ts';
import { term } from './terms.ts';

/** The element id of a term's entry on the document page: a hash of its IRI, so links stay short and stable. */
export function anchor(iri: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < iri.length; i++) h = Math.imul(h ^ iri.charCodeAt(i), 0x01000193);
  return `t-${(h >>> 0).toString(36)}`;
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileStem = (label: string) => label.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'term';

/** Filter settings, kept while moving between pages. The query is also kept in the URL. */
const filter = { definitions: false, fields: false };

/** Scrolls to an entry by element id and marks it as the target. */
function jump(el: HTMLElement, id: string) {
  const target = id && el.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
  if (!target) return;
  target.scrollIntoView({ block: 'start' });
  el.querySelectorAll('.entry.target').forEach(e => e.classList.remove('target'));
  if (target.classList.contains('entry')) target.classList.add('target');
}

/** Wraps each matched word in the text under `root` in <mark>. */
function markText(root: Element, terms: string[]) {
  if (!terms.length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  for (const t of nodes) {
    const ranges = highlightRanges(t.data, terms);
    if (!ranges.length) continue;
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const [a, b] of ranges) {
      frag.append(t.data.slice(at, a), Object.assign(document.createElement('mark'), { textContent: t.data.slice(a, b) }));
      at = b;
    }
    frag.append(t.data.slice(at));
    t.replaceWith(frag);
  }
}

/**
 * The ontology as one LODE-style document, with a filter. While filtering, both the entries and
 * the contents keep only the matches, in document order. The contents also keep the classes on
 * the path to each match, in the muted colour, so a match is shown where it sits.
 */
export function showOntology(el: HTMLElement, d: Dataset | undefined) {
  if (!d || d.vocab.style !== 'owl') {
    el.innerHTML = String(html`<div class="doc"><p class="empty">No ontology loaded</p><a class="btn" href="${canvasPath()}" data-nav>Open canvas</a></div>`);
    return;
  }
  const doc = ontologyDoc(d.vocab, d.tree.root);
  const params = new URLSearchParams(location.search);
  const tocHead = html`
    <div class="odoc-filter" role="search">
      <input type="search" id="odoc-q" placeholder="Filter" aria-label="Filter terms" autocomplete="off" spellcheck="false"
        value="${params.get('q') ?? ''}" title="Enter: first match · Esc: clear">
      <output id="odoc-count" aria-live="polite"></output>
      <div class="odoc-opts">
        <label class="tog" title="Also search definitions"><input type="checkbox" id="odoc-defs"${filter.definitions && html` checked`}> Definitions</label>
        <label class="tog" title="Also search the terms each entry names: superclasses, properties, ranges"><input type="checkbox" id="odoc-fields"${filter.fields && html` checked`}> Fields</label>
      </div>
    </div>`;
  el.innerHTML = String(html`<div class="doc wide">${renderOntologyDoc(doc, { anchor, typeLabel: term, tocHead, exports: true })}</div>`);

  const $ = <T extends Element>(s: string) => el.querySelector<T>(s)!;
  const input = $<HTMLInputElement>('#odoc-q'), count = $<HTMLOutputElement>('#odoc-count');
  const root = $<HTMLElement>('.odoc');
  const entries = [...el.querySelectorAll<HTMLElement>('.entry')];
  const pristine = new Map(entries.map(e => [e, e.innerHTML]));
  const tocLinks = [...el.querySelectorAll<HTMLAnchorElement>('.odoc-toc a[data-iri]')];
  const labels = new Map(tocLinks.map(a => [a, a.textContent ?? '']));
  const search = new EntrySearch(doc, d.vocab.prefixes);
  let hits: Map<string, Hit> | null = null;
  let marked = new Set<HTMLElement>();

  function apply() {
    const q = input.value.trim();
    hits = q ? new Map(search.search(q, filter).map(h => [h.id, h])) : null;
    root.classList.toggle('filtering', !!hits);

    for (const e of marked) e.innerHTML = pristine.get(e)!;
    marked = new Set();
    for (const e of entries) {
      const hit = hits?.get(e.dataset.iri!);
      e.hidden = !!hits && !hit;
      if (!hit) continue;
      // Words are marked only where they matched: the label, the definition, or the fields.
      const where = (field: string) => Object.entries(hit.match).filter(([, f]) => f.includes(field)).map(([t]) => t);
      markText(e.querySelector('h3')!, where('label'));
      const def = e.querySelector('.def');
      if (def) markText(def, where('definition'));
      e.querySelectorAll('.entry-fields dd').forEach(dd => markText(dd, where('fields')));
      marked.add(e);
    }
    for (const s of el.querySelectorAll<HTMLElement>('.odoc-section'))
      s.hidden = !!hits && !s.querySelector('.entry:not([hidden])');
    $<HTMLElement>('.odoc-none').hidden = !hits || hits.size > 0;

    for (const a of tocLinks) {
      const hit = hits?.get(a.dataset.iri!), label = labels.get(a)!;
      a.classList.toggle('hit', !!hit);
      a.textContent = label;
      if (hit) markText(a, hit.labelTerms);
    }
    for (const li of el.querySelectorAll<HTMLElement>('.odoc-toc li'))
      li.classList.toggle('path', !!hits && !li.querySelector(':scope > a.hit') && !!li.querySelector('a.hit'));
    for (const s of el.querySelectorAll<HTMLElement>('.odoc-toc section')) {
      const n = s.querySelector<HTMLElement>('.n')!, total = n.dataset.total!;
      const shown = s.querySelectorAll('a.hit').length;
      n.textContent = hits ? String(shown) : total;
      s.classList.toggle('none', !!hits && !shown);
    }
    count.value = !hits ? '' : !hits.size ? 'No matches' : `${hits.size} match${hits.size === 1 ? '' : 'es'}`;

    const url = new URL(location.href);
    if (q) url.searchParams.set('q', q); else url.searchParams.delete('q');
    history.replaceState(null, '', url);
  }

  let typing = 0;
  input.addEventListener('input', () => { clearTimeout(typing); typing = window.setTimeout(apply, 120); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { input.value = ''; apply(); }
    if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(typing);
      apply();
      const first = entries.find(x => !x.hidden);
      if (hits?.size && first) jump(el, first.id);
    }
  });
  $<HTMLInputElement>('#odoc-defs').addEventListener('change', e => { filter.definitions = (e.target as HTMLInputElement).checked; apply(); });
  $<HTMLInputElement>('#odoc-fields').addEventListener('change', e => { filter.fields = (e.target as HTMLInputElement).checked; apply(); });

  // Fragment links scroll within the page; a real fragment navigation would re-run the router.
  // A link to an entry the filter hides clears the filter first.
  el.onclick = e => {
    // An entry's export menu: that term's triples, as Turtle or expanded JSON-LD.
    const x = (e.target as Element).closest<HTMLButtonElement>('[data-export]');
    if (x) {
      const iri = x.dataset.iri!, entry = x.closest<HTMLElement>('.entry');
      const stem = fileStem(entry?.querySelector('h3')?.textContent ?? '');
      if (x.dataset.export === 'jsonld') download(new Blob([jsonldFor(d!.vocab, iri) + '\n'], { type: 'application/ld+json' }), `${stem}.jsonld`);
      else download(new Blob([turtleFor(d!.vocab, iri) + '\n'], { type: 'text/turtle' }), `${stem}.ttl`);
      x.closest<HTMLDetailsElement>('details')?.removeAttribute('open');
      return;
    }
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const id = a.getAttribute('href')!.slice(1);
    const target = el.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    if (target?.hidden || target?.closest('[hidden]')) { input.value = ''; apply(); }
    history.replaceState(null, '', `${location.pathname}${location.search}#${id}`);
    jump(el, id);
  };

  if (input.value) apply();
  requestAnimationFrame(() => jump(el, location.hash.slice(1)));
}

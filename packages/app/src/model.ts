import {
  META, SparqlError, boxRows, combineModels, compact, dataModel, declaredModel, layoutModel, loadItem, modelMermaid, modelSvg, prefixesOf, vocabOf,
  wellKnownPrefixes, type ClassSummary, type Contents, type EntityModel, type Item, type ModelLayout, type ModelMode, type OntologySummary, type Runner,
} from '@wrybill/core';
import { html, nothing, render } from 'lit-html';
import { unsafeHTML } from 'lit-html/directives/unsafe-html.js';
import type { SavedView } from './views.ts';
import { currentPath, siteHref } from './base.ts';

/**
 * The Model page: an entity diagram of the classes in the open source, their attributes and the
 * links between them (see @wrybill/core model.ts). Declared reads the source's ontology; In the
 * data samples each class's instances; Both draws the ontology with the differences marked. A
 * class is chosen by clicking it, and the panel beside the diagram describes it and opens its
 * instances. The View menu lists the standard views of the same data and the saved views.
 */

export interface ModelHooks {
  /** The source key (see runner.ts). */
  source: string;
  runner: Runner;
  lang: string;
  contents(): Contents | undefined;
  /** The ontology the source has open, if any: the Declared model reads it first. */
  openOntology(): string | undefined;
  /** A class's label from the label cache. */
  classLabel(iri: string): string | undefined;
  /** Prefixes the source declares. */
  prefixes(): Record<string, string>;
  /** Opens an item of the source on a page: '/list', '/', '/ontology'. */
  open(item: Item, path: string): void;
  /** Saved views for this source, and the way to open one. */
  views(): SavedView[];
  openView(v: SavedView): void;
}


interface Loaded { declared?: Promise<EntityModel | undefined>; data?: Promise<EntityModel | undefined>; ontology?: string }
/** The models read for each source and ontology, kept while moving between pages. */
const cache = new Map<string, Loaded>();
let layoutKey = '';
let layout: Promise<ModelLayout> | undefined;
let zoom = 1;

const modes: { mode: ModelMode; label: string; tip: string }[] = [
  { mode: 'declared', label: 'Declared', tip: "The ontology's classes, domains, ranges, restrictions and SHACL shapes" },
  { mode: 'data', label: 'In the data', tip: "The classes the data's resources have, read from a sample of each" },
  { mode: 'both', label: 'Both', tip: 'The ontology, with what the data adds (+) and what it never uses (struck out)' },
];

/** Forgets the models read for a source, when its data changes. */
export function forgetModel(source: string) {
  for (const k of [...cache.keys()]) if (k.startsWith(`${source}\n`)) cache.delete(k);
  layoutKey = '';
}

const download = (blob: Blob, filename: string) => {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

const errorText = (e: unknown) => e instanceof SparqlError ? e.message : String((e as Error)?.message ?? e);

export function showModel(page: HTMLElement, h: ModelHooks) {
  // The other pages write the page element's HTML; this one renders with lit into its own child.
  let el = page.querySelector<HTMLElement>(':scope > .model-root');
  if (!el) {
    page.innerHTML = '';
    el = Object.assign(document.createElement('div'), { className: 'model-root' });
    page.append(el);
  }
  const params = new URLSearchParams(location.search);
  const contents = h.contents();
  const ontologies: OntologySummary[] = contents?.ontologies ?? [];
  const ontology = params.get('ontology') ?? h.openOntology() ?? ontologies[0]?.iri;
  const classes: ClassSummary[] = (contents?.classes ?? []).filter(c => !META.some(ns => c.iri.startsWith(ns)));
  const key = `${h.source}\n${ontology ?? ''}\n${h.lang}`;
  let got = cache.get(key);
  if (!got) cache.set(key, (got = { ontology }));
  const prefixes = { ...wellKnownPrefixes(), ...h.prefixes() };
  const short = (iri: string) => compact(iri, prefixes) ?? iri;
  const local = (iri: string) => h.classLabel(iri) ?? contents?.schemes.find(x => x.iri === iri)?.label
    ?? (short(iri).includes(':') ? short(iri).replace(/^[^:]*:/, '') : short(iri));

  if (ontology && !got.declared) {
    got.declared = loadItem(h.runner, { kind: 'ontology', iri: ontology }).then(l => declaredModel(vocabOf(l, prefixesOf(l, h.prefixes()), h.lang)));
  }
  if (classes.length && !got.data) got.data = dataModel(h.runner, classes, local);
  const can = { declared: !!ontology, data: classes.length > 0 };
  const asked = params.get('show') as ModelMode | null;
  const mode: ModelMode = asked && modes.some(m => m.mode === asked) && (asked === 'declared' ? can.declared : asked === 'data' ? can.data : can.declared && can.data)
    ? asked : can.declared && can.data ? 'both' : can.declared ? 'declared' : 'data';
  const selected = params.get('class') ?? undefined;

  const setParam = (k: string, v: string | undefined) => {
    const p = new URLSearchParams(location.search);
    if (v === undefined) p.delete(k); else p.set(k, v);
    history.replaceState(null, '', siteHref(`/model${p.size ? `?${p}` : ''}`));
    showModel(page, h);
  };

  if (!contents) {
    render(html`<div class="doc"><p class="empty">Reading the source…</p></div>`, el);
    return;
  }
  if (!can.declared && !can.data) {
    render(html`<div class="doc"><p class="empty">Nothing to draw: the source has no ontology and no typed resources.</p><a class="btn" href="/open" data-nav>Open data</a></div>`, el);
    return;
  }

  const toolbar = (m: EntityModel | undefined) => html`<div class="model-tools">
    <details class="menu view-menu">
      <summary class="btn"><span class="eyebrow">View</span> Entity diagram <svg class="i sm" aria-hidden="true"><use href="#i-chev"/></svg></summary>
      <div class="menu-pop" role="menu">
        <span class="menu-h">Standard views</span>
        <button class="menu-row" type="button" role="menuitem" aria-current="true" disabled>Entity diagram <span class="meta">classes, attributes, links</span></button>
        ${ontology ? html`<button class="menu-row" type="button" role="menuitem" @click=${() => h.open({ kind: 'ontology', iri: ontology }, '/')}>Class hierarchy <span class="meta">subclasses, on the canvas</span></button>
          <button class="menu-row" type="button" role="menuitem" @click=${() => h.open({ kind: 'ontology', iri: ontology }, '/ontology')}>Ontology document <span class="meta">one entry per term</span></button>` : nothing}
        ${(contents?.schemes ?? []).slice(0, 5).map(s => html`<button class="menu-row" type="button" role="menuitem" @click=${() => h.open({ kind: 'scheme', iri: s.iri }, '/')}>Concept scheme <span class="meta">${s.label}</span></button>`)}
        ${selected && classes.some(c => c.iri === selected) ? html`<button class="menu-row" type="button" role="menuitem" @click=${() => h.open({ kind: 'class', iri: selected }, '/list')}>Instance table <span class="meta">${m?.label(selected) ?? local(selected)}</span></button>` : nothing}
        ${h.views().length ? html`<div class="menu-sep"></div><span class="menu-h">Saved views</span>${h.views().map(v => html`<button class="menu-row" type="button" role="menuitem" @click=${() => h.openView(v)}>${v.name} <span class="meta">${v.schemeLabel ?? local(v.scheme)}</span></button>`)}` : nothing}
      </div>
    </details>
    <div class="seg" role="group" aria-label="What to draw">
      ${modes.map(o => html`<button type="button" aria-pressed=${String(o.mode === mode)} title=${o.tip}
        ?disabled=${o.mode === 'declared' ? !can.declared : o.mode === 'data' ? !can.data : !(can.declared && can.data)}
        @click=${() => setParam('show', o.mode)}>${o.label}</button>`)}
    </div>
    ${ontologies.length > 1 ? html`<select aria-label="Ontology" @change=${(e: Event) => setParam('ontology', (e.target as HTMLSelectElement).value)}>
      ${ontologies.map(o => html`<option value=${o.iri} ?selected=${o.iri === ontology}>${o.label}</option>`)}</select>` : nothing}
    <span class="spacer"></span>
    <div class="btn-group" role="group" aria-label="Zoom">
      <button class="btn sm" type="button" title="Zoom out" @click=${() => { zoom = Math.max(.4, zoom / 1.2); showModel(page, h); }}>−</button>
      <button class="btn sm" type="button" title="Actual size" @click=${() => { zoom = 1; showModel(page, h); }}>${Math.round(zoom * 100)}%</button>
      <button class="btn sm" type="button" title="Zoom in" @click=${() => { zoom = Math.min(2.5, zoom * 1.2); showModel(page, h); }}>+</button>
    </div>
    <button class="sparql-btn" type="button" data-sparql="model" title="The SPARQL that drew this">SPARQL</button>
    <details class="menu export-menu">
      <summary class="btn" ?disabled=${!m}><svg class="i sm" aria-hidden="true"><use href="#i-download"/></svg> Export</summary>
      <div class="menu-pop right" role="menu">
        <button class="menu-row" type="button" role="menuitem" data-export="svg">SVG <span class="meta">the diagram as drawn</span></button>
        <button class="menu-row" type="button" role="menuitem" data-export="mermaid">Mermaid <span class="meta">classDiagram text, to paste into docs</span></button>
      </div>
    </details>
  </div>`;

  const legend = html`<div class="model-legend meta">
    <span><i class="lg link"></i> link</span><span><i class="lg sub"></i> subclass</span><span><i class="lg scheme"></i> values from a scheme</span>
    ${mode === 'both' ? html`<span><i class="lg added"></i> + only in the data</span><span><s>struck</s> declared, never used</span><span class="faded">faded: no instances</span>` : nothing}
  </div>`;

  const panel = (m: EntityModel) => {
    const k = selected ? m.classes.get(selected) : undefined;
    if (!k) return html`<aside class="model-panel"><p class="meta">Click a class to see its attributes, its links and its instances.</p>
      <dl class="model-facts"><dt>classes</dt><dd>${m.classes.size}</dd><dt>links</dt><dd>${m.links.length}</dd>
      ${mode !== 'declared' ? html`<dt>sample</dt><dd>up to 200 instances a class</dd>` : nothing}</dl></aside>`;
    const out = m.links.filter(l => l.from === k.iri), inc = m.links.filter(l => l.to === k.iri);
    const pct = (used: number | undefined) => k.sampled && used !== undefined ? `${Math.round((used / k.sampled) * 100)}%` : '';
    const instances = classes.find(c => c.iri === k.iri)?.instances;
    const status = (s: { declared: boolean; used?: number }) => mode !== 'both' ? '' : !s.declared ? 'added' : s.used === 0 ? 'unused' : '';
    return html`<aside class="model-panel">
      <div class="eyebrow">${k.superclasses.map(s => m.label(s)).join(' · ') || (k.scheme ? 'Concept scheme' : 'Class')}</div>
      <h2>${m.label(k.iri)}</h2>
      <div class="mono iri">${k.iri}</div>
      <div class="actions">
        ${instances ? html`<button class="btn sm" type="button" @click=${() => h.open({ kind: 'class', iri: k.iri }, '/list')}>Table of ${instances}</button>` : nothing}
        ${k.scheme ? html`<button class="btn sm" type="button" @click=${() => h.open({ kind: 'scheme', iri: k.scheme! }, '/')}>Open the scheme</button>` : nothing}
        ${k.declared && ontology ? html`<a class="btn sm" href=${`/resource?iri=${encodeURIComponent(k.iri)}`} data-nav>Resource page</a>` : nothing}
      </div>
      <dl class="model-facts">
        ${k.instances !== undefined ? html`<dt>instances</dt><dd>${k.instances}${k.sampled !== undefined && k.sampled < (k.instances ?? 0) ? html` <span class="meta">(${k.sampled} sampled)</span>` : nothing}</dd>` : nothing}
        ${k.values.length ? html`<dt>values</dt><dd>${k.values.join(', ')}</dd>` : nothing}
      </dl>
      ${k.attrs.length ? html`<h3 class="dz-h">Attributes ${k.sampled ? html`<span class="meta">have a value</span>` : nothing}</h3>
        <table class="model-attrs"><tbody>${boxRows(k).filter(r => r.attr).map(r => html`<tr class=${status(r.attr!)}>
          <td title=${short(r.left)}>${status(r.attr!) === 'added' ? '+ ' : ''}${m.label(r.left)}</td><td class="mono">${r.right}</td><td class="mono num">${pct(r.attr!.used)}</td></tr>`)}</tbody></table>` : nothing}
      ${out.length || inc.length ? html`<h3 class="dz-h">Links</h3><table class="model-attrs"><tbody>
        ${out.map(l => html`<tr class=${status(l)}><td title=${short(l.property)}>${status(l) === 'added' ? '+ ' : ''}${m.label(l.property)}</td><td><a href="#" @click=${(e: Event) => { e.preventDefault(); setParam('class', l.to); }}>→ ${m.label(l.to)}</a></td><td class="mono num">${pct(l.used)}</td></tr>`)}
        ${inc.map(l => html`<tr class=${status(l)}><td title=${short(l.property)}>${m.label(l.property)}</td><td><a href="#" @click=${(e: Event) => { e.preventDefault(); setParam('class', l.from); }}>← ${m.label(l.from)}</a></td><td></td></tr>`)}
      </tbody></table>` : nothing}
      ${mode === 'both' ? html`<p class="meta">+ used in the data, not declared in the ontology. Struck out: declared, never used in the sample.</p>` : nothing}
    </aside>`;
  };

  const draw = (body: unknown, m?: EntityModel) => render(html`<div class="model-page">${toolbar(m)}<div class="model-main">${body}</div>${legend}</div>`, el);
  draw(html`<div class="model-canvas"><p class="meta">Reading the model…</p></div>`);

  void Promise.all([
    mode !== 'data' ? got.declared?.catch(e => { throw new Error(`Ontology: ${errorText(e)}`); }) : undefined,
    mode !== 'declared' ? got.data?.catch(e => { throw new Error(`Data: ${errorText(e)}`); }) : undefined,
  ]).then(async ([declared, data]) => {
    if (!el.isConnected || currentPath() !== '/model') return;
    const m = combineModels(mode, declared, data);
    if (!m || !m.classes.size) { draw(html`<div class="model-canvas"><p class="empty">No classes to draw.</p></div>`, m); return; }
    const lk = `${key}\n${mode}`;
    if (lk !== layoutKey || !layout) { layoutKey = lk; layout = layoutModel(m); }
    const lay = await layout;
    if (lk !== layoutKey || currentPath() !== '/model') return;
    const svg = modelSvg(m, lay, { mode, selected, short });
    draw(html`<div class="model-canvas" style=${`--zoom:${zoom}`}><div class="model-svg-wrap" style=${`width:${lay.width * zoom}px;height:${lay.height * zoom}px`}>${unsafeHTML(svg)}</div></div>${panel(m)}`, m);
    const wrap = el.querySelector<HTMLElement>('.model-svg-wrap')!;
    const pick = (t: EventTarget | null) => (t as Element | null)?.closest?.('.m-cls')?.getAttribute('data-iri') ?? undefined;
    const area = el.querySelector<HTMLElement>('.model-canvas')!;
    let dragged = false;
    area.onpointerdown = e => {
      if (e.button !== 0) return;
      const start = { x: e.clientX, y: e.clientY, left: area.scrollLeft, top: area.scrollTop };
      dragged = false;
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
        if (!dragged && Math.hypot(dx, dy) < 4) return;
        if (!dragged) { dragged = true; area.setPointerCapture(e.pointerId); area.classList.add('panning'); }
        area.scrollLeft = start.left - dx;
        area.scrollTop = start.top - dy;
      };
      const up = () => { area.classList.remove('panning'); area.removeEventListener('pointermove', move); area.removeEventListener('pointerup', up); area.removeEventListener('pointercancel', up); };
      area.addEventListener('pointermove', move);
      area.addEventListener('pointerup', up);
      area.addEventListener('pointercancel', up);
    };
    // A drag pans the diagram and does not choose the class it started on.
    wrap.onclick = e => { if (dragged) { dragged = false; return; } const iri = pick(e.target); setParam('class', iri === selected ? undefined : iri); };
    wrap.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { const iri = pick(e.target); if (iri) { e.preventDefault(); setParam('class', iri); } } };
    el.querySelectorAll<HTMLButtonElement>('[data-export]').forEach(b => b.onclick = () => {
      const stem = (ontology ? m.label(ontology) : 'model').toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'model';
      if (b.dataset.export === 'svg') download(new Blob([modelSvg(m, lay, { mode, short, standalone: true })], { type: 'image/svg+xml' }), `${stem}-model.svg`);
      else download(new Blob([modelMermaid(m, mode)], { type: 'text/plain' }), `${stem}-model.mmd`);
      b.closest('details')?.removeAttribute('open');
    });
  }, e => {
    if (!el.isConnected || currentPath() !== '/model') return;
    draw(html`<div class="model-canvas"><p class="error">${errorText(e)}</p></div>`);
  });
}

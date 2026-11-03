import { joinExpr, type Entry, type Expr, type ExprPart, type OntologyDoc, type TocNode } from '@wrybill/core';
import { escapeHtml, html, unsafe, url, type SafeHtml } from './html.ts';

/**
 * LODE-style entries and the ontology document page, as HTML strings. Like the list and
 * resource pages they need no DOM.
 */

/** Where a term named in an entry links to: an href, and optionally a `data-go` id for an app to handle. */
export type TermLink = (iri: string) => { href: string; go?: string } | undefined;

const part = (p: ExprPart, link: TermLink): string => {
  const cls = p.kw ? 'kw' : p.unlabelled ? 't iri' : 't';
  if (!p.iri) return p.kw ? `<span class="kw">${escapeHtml(p.text)}</span>` : escapeHtml(p.text);
  const l = link(p.iri);
  if (!l) return `<span class="${cls}" title="${escapeHtml(p.iri)}">${escapeHtml(p.text)}</span>`;
  const go = l.go ? ` data-go="${escapeHtml(l.go)}"` : '';
  return `<a class="${cls}" href="${escapeHtml(url(l.href))}"${go} title="${escapeHtml(p.iri)}">${escapeHtml(p.text)}</a>`;
};

/** A class expression in Manchester syntax, keywords set apart and named terms linked. */
export const renderExpr = (e: Expr, link: TermLink): SafeHtml => unsafe(`<span class="expr">${joinExpr(e, p => part(p, link))}</span>`);

/** An entry's fields as a definition list: one row per field, one line per item. */
export function renderEntryFields(entry: Entry, link: TermLink): SafeHtml {
  return html`<dl class="entry-fields">${entry.fields.map(f => html`
    <dt>${f.key}</dt><dd>${f.items.map(e => html`<div>${renderExpr(e, link)}</div>`)}</dd>`)}</dl>`;
}

export interface EntryOptions {
  /** The element id, for links from the contents. */
  id: string;
  /** The kind shown above the label, such as "owl:Class". */
  eyebrow: string;
  /** Whether to draw the export menu (Turtle, JSON-LD); an app handles its `data-export` buttons. */
  exports?: boolean;
}

/** The export menu in an entry's header: each item carries the format and the app downloads the entry's triples. */
const exportMenu = (iri: string) => html`<details class="menu entry-menu">
  <summary class="btn ghost sm" title="Download this term's triples">Export</summary>
  <div class="menu-pop right">
    <button class="menu-row" type="button" data-export="turtle" data-iri="${iri}">Turtle</button>
    <button class="menu-row" type="button" data-export="jsonld" data-iri="${iri}">JSON-LD</button>
  </div>
</details>`;

export function renderEntry(entry: Entry, link: TermLink, opts: EntryOptions): SafeHtml {
  return html`
    <section class="entry" id="${opts.id}" data-iri="${entry.iri}">
      <div class="entry-head"><div class="eyebrow">${opts.eyebrow}</div>${opts.exports && exportMenu(entry.iri)}</div>
      <h3 class="${entry.label.unlabelled ? 'iri' : ''}">${entry.label.text}</h3>
      <div class="iri-line"><a href="${url(entry.iri)}" target="_blank" rel="noopener">${entry.iri}</a></div>
      ${entry.definition && html`<p class="def">${entry.definition}</p>`}
      ${entry.fields.length > 0 && renderEntryFields(entry, link)}
    </section>`;
}

export interface OntologyDocOptions {
  /** The element id of each term's entry. */
  anchor: (iri: string) => string;
  /** The label of an rdf:type, such as "owl:Class", for entry eyebrows. */
  typeLabel: (iri: string) => string;
  /** Where terms outside the document link to; none when omitted. */
  external?: TermLink;
  /** Markup at the top of the contents, such as a search box. */
  tocHead?: SafeHtml;
  /** Whether each entry gets an export menu. */
  exports?: boolean;
}

/**
 * The whole ontology on one page: contents on the left (the class tree, then the properties
 * and individuals), entries on the right in the same order.
 */
export function renderOntologyDoc(doc: OntologyDoc, opts: OntologyDocOptions): SafeHtml {
  const inDoc = new Set(doc.sections.flatMap(s => s.entries.map(e => e.iri)));
  const link: TermLink = iri => (inDoc.has(iri) ? { href: `#${opts.anchor(iri)}` } : opts.external?.(iri));
  const tocLink = (p: ExprPart) => html`<a class="${p.unlabelled ? 'iri' : ''}" href="#${opts.anchor(p.iri!)}" data-iri="${p.iri!}">${p.text}</a>`;
  const tree = (nodes: TocNode[]): SafeHtml => html`<ul>${nodes.map(n => html`<li>${tocLink(n.label)}${n.kids.length > 0 && tree(n.kids)}</li>`)}</ul>`;
  return html`
    <div class="odoc">
      <nav class="odoc-toc" aria-label="Contents">${opts.tocHead}${doc.sections.map(s => html`
        <section data-type="${s.type}">
          <h2><a href="#${opts.anchor(s.type)}">${s.title}</a> <span class="n" data-total="${s.entries.length}">${s.entries.length}</span></h2>
          ${s.type.endsWith('#Class') ? tree(doc.classes) : html`<ul>${s.entries.map(e => html`<li>${tocLink(e.label)}</li>`)}</ul>`}
        </section>`)}
      </nav>
      <article class="odoc-body">
        <header class="doc-head">
          <div class="eyebrow">${opts.typeLabel('http://www.w3.org/2002/07/owl#Ontology')}</div>
          <h1 class="${doc.unlabelled ? 'iri' : ''}">${doc.title}</h1>
          <div class="iri-line"><a href="${url(doc.iri)}" target="_blank" rel="noopener">${doc.iri}</a></div>
        </header>
        ${doc.definition && html`<p class="def">${doc.definition}</p>`}
        <p class="empty odoc-none" hidden>No matches</p>
        ${doc.sections.map(s => html`
          <section class="odoc-section" id="${opts.anchor(s.type)}" data-type="${s.type}">
            <h2>${s.title}</h2>
            ${s.entries.map(e => renderEntry(e, link, { id: opts.anchor(e.iri), eyebrow: opts.typeLabel(e.type), exports: opts.exports }))}
          </section>`)}
      </article>
    </div>`;
}

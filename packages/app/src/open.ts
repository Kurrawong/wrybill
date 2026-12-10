import { buildClassTree, buildTree, prefixesOf, sameItem, vocabOf, type Item, type Tree } from '@wrybill/core';
import { html, unsafe, type SafeHtml } from '@wrybill/render';
import { sparqlButton } from './sparql-chip.ts';
import { ENDPOINTS, EXAMPLES, VOCAB_URLS, type Remote } from './examples.ts';
import { forgetRecent, loadRecent, whenText, type Recent } from './recent.ts';
import type { StoreFacts } from './store-probe.ts';

/**
 * The Open screen (/open): where data comes in. A source list on the left (paste, file, URL,
 * endpoint, and the sqlib server when one is configured) beside one pane; under it, what the
 * source holds, with the item that is open; then the bundled examples and what was opened
 * recently in this browser. The screen owns no data. Every action goes through `OpenHooks` into
 * the app's state.
 */

export type Source = 'demo' | 'paste' | 'file' | 'url' | 'endpoint' | 'sqlib';

/** One thing the current source holds, as the Open screen lists it. */
export interface OpenItem {
  item: Item;
  label: string;
  unlabelled: boolean;
  /** "Scheme · 49 concepts" */
  note: string;
  /** The heading it is listed under: "Schemes", "Ontologies", "Classes". */
  group?: string;
}

export interface Detected {
  /** How the open item is read: a SKOS vocabulary, an ontology, or the instances of a class. */
  style: 'skos' | 'owl' | 'data';
  label: string;
  /** "49 concepts · depth 4" */
  note: string;
  /** "212 triples · Direct · api.idnau.org" */
  extra: string;
  /** Concepts (or terms) drawn, for the Browse offer on a large scheme. */
  concepts: number;
  /** Label languages found, each shown as a tag. */
  languages: string[];
  /** Concepts with more than one broader concept. */
  poly: number;
  /** skos:Collection groups. */
  collections: number;
  /** Whether any concept has a notation. */
  notation: boolean;
  /** For a SPARQL endpoint, what it answered to the probe queries (store-probe.ts); absent until they return. */
  store?: StoreFacts;
}

/** A scheme with more concepts than this is offered in Browse first. */
export const LARGE_SCHEME = 250;

export interface OpenHooks {
  detected(): Detected | undefined;
  loading(): boolean;
  status(): { text: string; error: boolean };
  /** What the current source holds, and the item open from it. */
  contents(): OpenItem[];
  current(): Item | undefined;
  openItem(item: Item): void;
  openText(text: string): void;
  openFile(file: File): void;
  openUrl(url: string): void;
  connect(endpoint: string): void;
  endpoint(): string;
  /** The deployment's demo data, when it names one: its label, its files, and the way to read it again. */
  demo?: { label: string; files: string[]; open(): void };
  /** The sqlib server, when one is configured. */
  sqlib?: { name: string; detail: string };
  connectSqlib(): void;
  openExample(id: string): void;
  openRecent(r: Recent): void;
  /** The URL last loaded, to fill the field. */
  url(): string;
  /** The Turtle currently loaded, when it came as text, to edit in the paste pane. */
  text(): string;
  /** The label languages of what is open, the one drawn, and the way to change it. */
  languages(): string[];
  lang(): string;
  setLang(lang: string): void;
  /** The views for the open scheme, with '' for every property; none when no scheme is open. */
  views(): { id: string; label: string }[];
  view(): string;
  setView(id: string): void;
  buildView(): void;
  /** Go to the canvas with what is loaded. */
  go(): void;
  /** Go to Browse with what is loaded, offered for a large scheme. */
  goBrowse(): void;
}

const page = { source: undefined as Source | undefined, draft: '' };

/** The bundled example that is an ontology, and the one that is instance data; the others are SKOS. */
const isOntology = (id: string) => id === 'boreholes' || id === 'boreholes-data';
const isData = (id: string) => id === 'sites';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

/** What was found, as tags under the name: languages, polyhierarchy, collections, notation. */
function facts(d: Detected): SafeHtml {
  const tags: SafeHtml[] = d.languages.map(l => html`<span class="tag" title="Label language">${l}</span>`);
  if (d.poly) tags.push(html`<span class="tag" title="Concepts with more than one broader concept">${d.poly} with 2+ broader</span>`);
  if (d.collections) tags.push(html`<span class="tag" title="skos:Collection">${d.collections} collection${d.collections === 1 ? '' : 's'}</span>`);
  if (d.notation) tags.push(html`<span class="tag" title="skos:notation">notation</span>`);
  const st = d.store;
  if (st) {
    tags.push(html`<span class="tag" title="The time the first query took to come back">${`connected · ${Math.round(st.ms)} ms`}</span>`);
    if (st.jena) tags.push(html`<span class="tag" title="ARQ's afn:now answered">Apache Jena</span>`);
    if (st.lucene.length) tags.push(html`<a class="tag" href="/search?scope=lucene" data-nav title="These indexes answered luc:config">${`Jena-Lucene · ${st.lucene.join(', ')}`}</a>`);
  }
  return tags.length ? html`<div class="detect-tags">${tags}</div>` : html``;
}

/**
 * The examples' trees, for their thumbnails: an ontology as its class tree, as the canvas first
 * shows it; instance data as the instances of its largest class, with the number of classes.
 * The n3 parser they need loads with the first Open screen.
 */
const trees = new Map<string, Tree>();
const classCounts = new Map<string, number>();
let parsing: Promise<void> | undefined;
const parseExamples = () => (parsing ??= import('@wrybill/core/n3').then(({ parseQuads, parseTurtle }) => {
  for (const e of EXAMPLES) {
    if (isData(e.id)) {
      const quads = parseQuads(e.text);
      const typed = new Map<string, string[]>();
      for (const q of quads) if (q.predicate.value === RDF_TYPE && q.subject.termType === 'NamedNode') typed.set(q.object.value, [...(typed.get(q.object.value) ?? []), q.subject.value]);
      const [iri, focus] = [...typed].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0] ?? [];
      classCounts.set(e.id, typed.size);
      if (!iri) continue;
      const loaded = { item: { kind: 'class' as const, iri }, quads, focus };
      trees.set(e.id, buildTree(vocabOf(loaded, { ...prefixesOf(loaded), ...quads.prefixes }, 'en'), iri));
      continue;
    }
    const owl = isOntology(e.id);
    const vocab = parseTurtle(e.text, { style: owl ? 'owl' : 'skos' });
    trees.set(e.id, owl ? buildClassTree(vocab) : buildTree(vocab));
  }
}));

const icon = (name: string) => html`<svg class="i" aria-hidden="true"><use href="${`#i-${name}`}"/></svg>`;

/** The sources in two groups: data read into a store in this browser, and data that stays on a server. */
const SOURCES: { group: string; title: string; items: { id: Source; icon: string; label: string; sub: string }[] }[] = [
  { group: 'Browser', title: 'Read into a store in this browser; queries run here', items: [
    { id: 'demo', icon: 'star', label: 'Demo', sub: '' },
    { id: 'paste', icon: 'paste', label: 'Paste', sub: 'Turtle' },
    { id: 'file', icon: 'file', label: 'File', sub: '.ttl · .nt · .trig' },
    { id: 'url', icon: 'link', label: 'URL', sub: 'raw GitHub, any host' },
  ] },
  { group: 'SPARQL', title: 'The data stays on the server; queries are sent to it', items: [
    { id: 'endpoint', icon: 'db', label: 'Endpoint', sub: 'needs CORS' },
    { id: 'sqlib', icon: 'db', label: 'sqlib server', sub: 'stored queries' },
  ] },
];

/** One chip per remote vocabulary; the URL is in the tooltip. */
const tryChips = (list: Remote[], kind: 'url' | 'endpoint') => html`<div class="try"><span class="meta">Try</span>${list.map((r, i) => html`
  <button class="chip" type="button" title="${r.url}" ${kind === 'url' ? html`data-try-url="${r.url}"` : html`data-try-endpoint="${r.url}"`}><span class="dot" style="${`background: var(--wb-b${i % 8})`}"></span>${r.label}</button>`)}</div>`;

function pane(h: OpenHooks): SafeHtml {
  const st = h.status();
  const status = html`<span class="${st.error ? 'status error' : 'status'}" data-open-status role="status">${st.text}</span>`;
  switch (page.source) {
    case 'file': return html`
      <label class="drop" data-drop>${icon('download')}<span>Drop a <b>.ttl</b> file here, or <u>choose one</u></span><span class="meta">.ttl · .turtle · .nt · .trig</span><input type="file" accept=".ttl,.turtle,.nt,.trig,text/turtle" data-file hidden></label>
      <div class="foot"><span class="meta">Read in the browser. Nothing is uploaded.</span>${status}</div>`;
    case 'url': return html`
      <form class="row" data-url-form><input type="url" name="url" placeholder="https://raw.githubusercontent.com/…/vocab.ttl" aria-label="Turtle file URL" value="${h.url()}" required><button class="btn primary" type="submit">Load</button></form>
      ${tryChips(VOCAB_URLS, 'url')}
      <div class="foot"><span class="meta">A github.com file page works too; it is read as its raw file.</span>${status}</div>`;
    case 'endpoint': return html`
      <form class="row" data-endpoint-form><input type="url" name="endpoint" placeholder="https://example.org/sparql" aria-label="SPARQL endpoint" value="${h.endpoint()}" required><button class="btn primary" type="submit">Connect</button></form>
      ${tryChips(ENDPOINTS, 'endpoint')}
      <div class="foot">${status}</div>`;
    case 'demo': return html`
      <div class="row"><output class="sqlib-name" title="${h.demo?.files.join('\n') ?? ''}">${h.demo?.label ?? ''}</output><button class="btn primary" type="button" data-demo>Load</button></div>
      <div class="foot"><span class="meta">${`${h.demo?.files.length ?? 0} files`}</span>${status}</div>`;
    case 'sqlib': return html`
      <div class="row"><output class="sqlib-name" title="${h.sqlib?.detail ?? ''}">${h.sqlib?.name ?? ''}</output><button class="btn primary" type="button" data-sqlib>Connect</button></div>
      <div class="foot">${status}</div>`;
    default: return html`
      <textarea spellcheck="false" autocomplete="off" aria-label="Turtle" placeholder="@prefix skos: <http://www.w3.org/2004/02/skos/core#> .&#10;…" data-paste>${page.draft}</textarea>
      <div class="foot"><span class="meta">Or drop a .ttl file anywhere on this page</span>${status}<span class="spacer"></span><button class="btn primary" type="button" data-read>Read</button></div>`;
  }
}

function detected(h: OpenHooks, items: OpenItem[]): SafeHtml {
  const d = h.detected();
  if (!d) return h.loading() ? html`<div class="card detect-card"><div class="detect-head"><span class="eyebrow">Reading…</span></div></div>` : html``;
  const current = h.current();
  return html`<div class="card detect-card" id="detected">
    <div class="detect-head">
      <span class="eyebrow">Detected</span>${unsafe(sparqlButton('discover', 'The SPARQL that found what the source holds'))}
      <div class="found"><span class="pill accent">${d.style === 'owl' ? 'OWL' : d.style === 'data' ? 'RDF' : 'SKOS'}</span><b>${d.label}</b><span class="meta">${d.note}</span></div>
      ${facts(d)}
      <span class="meta">${d.extra}</span>
    </div>
    ${items.length > 1 && html`<div class="profiles" role="radiogroup" aria-label="Contents">${items.map((o, i) => html`
      ${o.group && o.group !== items[i - 1]?.group && new Set(items.map(x => x.group)).size > 1 && html`<div class="eyebrow profiles-group">${o.group}</div>`}
      <label class="profile" title="${o.item.iri}"><input type="radio" name="item" value="${String(i)}" ${sameItem(o.item, current) && html`checked`}><span><b class="${o.unlabelled ? 'iri' : ''}">${o.label}</b><small>${o.note}</small></span></label>`)}
    </div>`}
    ${options(h)}
    <div class="detect-foot"><span class="spacer"></span>${d.concepts > LARGE_SCHEME && html`<button class="btn" type="button" data-browse title="Large scheme: columns, one level at a time">Open in Stepped</button>`}<button class="btn primary" type="button" data-go>Open</button></div>
  </div>`;
}

/** The choices that shape the drawing: which language and which view. Shown only when there is a choice. */
function options(h: OpenHooks): SafeHtml {
  const langs = h.languages(), views = h.views();
  const sel = (opt: string, label: string, value: string, items: { value: string; label: string }[]) => html`<label class="field"><span>${label}</span><select data-opt="${opt}" aria-label="${label}">${items.map(i => html`<option value="${i.value}" ${i.value === value && html`selected`}>${i.label}</option>`)}</select></label>`;
  const parts: SafeHtml[] = [];
  if (langs.length > 1) parts.push(sel('lang', 'Language', h.lang(), langs.map(l => ({ value: l, label: l }))));
  if (views.length) parts.push(html`${sel('view', 'View', h.view(), views.map(v => ({ value: v.id, label: v.label })))}<button class="btn" type="button" data-build title="Design what Canvas, Stepped and List fetch and show">Design view…</button>`);
  if (!parts.length) return html``;
  return html`<div class="detect-opts">${parts}</div>`;
}

function examples(): SafeHtml {
  return html`<section class="open-section">
    <div class="section-h"><h2>Examples</h2><span class="meta">bundled with wrybill</span></div>
    <div class="examples">${EXAMPLES.map(e => {
      const t = trees.get(e.id);
      const owl = isOntology(e.id);
      const classes = classCounts.get(e.id);
      const meta = isData(e.id)
        ? `Data${classes !== undefined ? ` · ${classes} ${classes === 1 ? 'class' : 'classes'}` : ''}`
        : `${owl ? 'Ontology' : 'SKOS'}${t ? ` · ${t.order.length - 1} ${owl ? 'classes' : 'concepts'} · depth ${Math.max(...t.order.map(i => t.nodes.get(i)!.depth))}` : ''}`;
      return html`<button class="card ex" type="button" data-example="${e.id}">
        <div class="thumb" data-thumb="${e.id}"></div>
        <div class="ex-body"><b>${t && !isData(e.id) && e.id !== 'boreholes-data' ? t.nodes.get(t.root)!.label : e.label}</b><span class="meta">${meta}</span></div>
      </button>`;
    })}</div>
  </section>`;
}

function recent(): SafeHtml {
  const list = loadRecent();
  if (!list.length) return html``;
  const kinds: Record<Recent['kind'], string> = { example: 'example', text: 'turtle', url: 'url', endpoint: 'endpoint', sqlib: 'sqlib' };
  const color = (r: Recent) => `var(--wb-b${Math.abs([...r.ref].reduce((a, c) => a + c.charCodeAt(0), 0)) % 8})`;
  return html`<section class="open-section">
    <div class="section-h"><h2>Recent</h2><span class="meta">in this browser</span></div>
    <div class="card flat recent">${list.map((r, i) => html`
      <div class="recent-row" style="${`--branch:${color(r)}`}">
        <button class="recent-open" type="button" data-recent="${i}"><span class="dot"></span><span class="name">${r.label}<small>${r.kind === 'endpoint' ? new URL(r.ref).host : r.kind === 'url' ? new URL(r.ref).host : r.note}</small></span></button>
        <span class="tag">${kinds[r.kind]}</span><span class="meta when">${whenText(r.at)}</span>
        <button class="btn icon ghost sm" type="button" data-forget="${i}" title="Remove from recent" aria-label="Remove from recent">${icon('x')}</button>
      </div>`)}</div>
  </section>`;
}

export function showOpen(el: HTMLElement, h: OpenHooks, initial: Source) {
  page.source ??= initial;
  if (page.source === 'sqlib' && !h.sqlib) page.source = 'paste';
  if (page.source === 'demo' && !h.demo) page.source = 'paste';
  // The paste pane starts with what is loaded, so it can be edited and read again.
  if (!page.draft) page.draft = h.text();
  const items = h.contents();
  const wasFocused = document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? document.activeElement.getAttribute('name') ?? document.activeElement.dataset.paste !== undefined ? 'paste' : null : null;
  el.innerHTML = String(html`
    <div class="doc open">
      <header class="lede">
        <h1>Data</h1>
      </header>
      <div class="card split" id="open-sources">
        <div class="srclist" role="tablist" aria-label="Source">${SOURCES.map(g => html`
          <div class="src-group" role="presentation"><span class="src-h" title="${g.title}">${g.group}</span>${g.items.filter(s => (s.id !== 'sqlib' || h.sqlib) && (s.id !== 'demo' || h.demo)).map(s => html`
          <button role="tab" type="button" aria-selected="${s.id === page.source}" data-source="${s.id}"${s.id === 'demo' && html` title="${`${h.demo!.files.length} files, read in this browser`}"`}>${icon(s.icon)}<span>${s.id === 'demo' ? h.demo!.label : s.label}<small>${s.id === 'demo' ? 'demo' : s.sub}</small></span></button>`)}</div>`)}
        </div>
        <div class="pane" role="tabpanel">${pane(h)}</div>
      </div>
      ${detected(h, items)}
      ${examples()}
      ${recent()}
      <div class="cli"><span>Prefer a file?</span><code>node packages/cli/src/cli.ts vocab.ttl --layout nested -o vocab.svg</code><a href="https://github.com/recalcitrantsupplant/wrybill#write-an-svg-from-the-command-line" target="_blank" rel="noopener">CLI docs</a></div>
    </div>`);

  // The thumbnails are drawn once the examples are parsed; the screen is drawn again then.
  if (trees.size < EXAMPLES.length) void parseExamples().then(() => { if (el.querySelector('.doc.open') && !el.hidden) showOpen(el, h, page.source!); });
  for (const slot of el.querySelectorAll<HTMLElement>('[data-thumb]')) {
    const t = trees.get(slot.dataset.thumb!);
    if (!t) continue;
    const c = document.createElement('wrybill-canvas');
    c.setAttribute('view', 'nested');
    c.tabIndex = -1;
    slot.appendChild(c);
    c.tree = t;
    c.expandToDepth(2);
  }

  const recents = loadRecent();
  el.onclick = e => {
    const t = (e.target as Element).closest<HTMLElement>('[data-source], [data-demo], [data-read], [data-go], [data-browse], [data-example], [data-recent], [data-forget], [data-try-url], [data-try-endpoint], [data-sqlib], [data-build]');
    if (!t) return;
    if ('build' in t.dataset) { h.buildView(); return; }
    if ('browse' in t.dataset) { h.goBrowse(); return; }
    // Choosing the demo reads it: it has nothing to fill in.
    if (t.dataset.source === 'demo') { page.source = 'demo'; page.draft = ''; h.demo?.open(); }
    else if (t.dataset.source) { page.source = t.dataset.source as Source; showOpen(el, h, page.source); el.querySelector<HTMLElement>('.pane textarea, .pane input')?.focus(); }
    else if ('demo' in t.dataset) { page.draft = ''; h.demo?.open(); }
    else if ('read' in t.dataset) { if (page.draft.trim()) h.openText(page.draft); }
    else if ('go' in t.dataset) h.go();
    else if (t.dataset.example) { page.draft = ''; h.openExample(t.dataset.example); }
    else if (t.dataset.recent) { page.draft = ''; h.openRecent(recents[Number(t.dataset.recent)]); }
    else if (t.dataset.forget) { forgetRecent(recents[Number(t.dataset.forget)]); showOpen(el, h, page.source!); }
    else if (t.dataset.tryUrl) { page.draft = ''; h.openUrl(t.dataset.tryUrl); }
    else if (t.dataset.tryEndpoint) { page.draft = ''; h.connect(t.dataset.tryEndpoint); }
    else if ('sqlib' in t.dataset) { page.draft = ''; h.connectSqlib(); }
  };
  el.oninput = e => {
    const t = e.target as HTMLElement;
    if ('paste' in t.dataset) page.draft = (t as HTMLTextAreaElement).value;
  };
  el.onchange = e => {
    const t = e.target as HTMLInputElement;
    if (t.name === 'item') { const o = items[Number(t.value)]; if (o) h.openItem(o.item); }
    else if (t.dataset.opt === 'lang') h.setLang(t.value);
    else if (t.dataset.opt === 'view') h.setView(t.value);
    else if ('file' in t.dataset && t.files?.[0]) { page.draft = ''; h.openFile(t.files[0]); t.value = ''; }
  };
  el.onsubmit = e => {
    const f = e.target as HTMLFormElement;
    e.preventDefault();
    page.draft = '';
    if ('urlForm' in f.dataset) h.openUrl((f.elements.namedItem('url') as HTMLInputElement).value.trim());
    else if ('endpointForm' in f.dataset) h.connect((f.elements.namedItem('endpoint') as HTMLInputElement).value.trim());
  };
  // A file dropped anywhere on the screen is opened.
  el.ondragover = e => { e.preventDefault(); el.querySelector('[data-drop]')?.classList.add('over'); };
  el.ondragend = () => el.querySelector('[data-drop]')?.classList.remove('over');
  el.ondrop = e => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) { page.draft = ''; h.openFile(f); }
  };
  if (wasFocused === 'paste') el.querySelector<HTMLTextAreaElement>('[data-paste]')?.focus();
}

/** Updates the status line without redrawing the screen, while a source loads. */
export function openStatus(el: HTMLElement, text: string, error: boolean) {
  const s = el.querySelector<HTMLElement>('[data-open-status]');
  if (!s) return;
  s.textContent = text;
  s.classList.toggle('error', error);
}

/** Which source pane the screen shows first, from the app's mode; `demo` when the demo's data is what the URL tab holds. */
export const sourceFor = (mode: 'turtle' | 'sparql' | 'url', via: 'direct' | 'sqlib', demo = false): Source =>
  mode === 'sparql' ? (via === 'sqlib' ? 'sqlib' : 'endpoint') : mode === 'url' ? (demo ? 'demo' : 'url') : 'paste';

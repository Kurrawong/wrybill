import { buildTree, parseTurtle, type SchemeSummary, type Tree } from '@wrybill/core';
import { html, type SafeHtml } from '@wrybill/render';
import { EXAMPLES } from './examples.ts';
import { forgetRecent, loadRecent, whenText, type Recent } from './recent.ts';

/**
 * The Open screen (/open): where data comes in. A source list on the left (paste, file, URL,
 * endpoint) beside one pane; under it, what wrybill detected in the loaded data and the profile
 * that draws it; then the bundled examples and what was opened recently in this browser.
 * The screen owns no data. Every action goes through `OpenHooks` into the app's state.
 */

export type Source = 'paste' | 'file' | 'url' | 'endpoint';
export type Profile = 'auto' | 'skos' | 'owl';

export interface Detected {
  /** The style the data was read as, and whether that came from detection rather than a choice. */
  style: 'skos' | 'owl';
  auto: boolean;
  label: string;
  /** "1 concept scheme · 49 concepts · depth 4 · en" */
  note: string;
  /** "also 0 classes · 212 other triples" */
  extra: string;
}

export interface OpenHooks {
  detected(): Detected | undefined;
  loading(): boolean;
  status(): { text: string; error: boolean };
  profile(): Profile;
  setProfile(p: Profile): void;
  openText(text: string): void;
  openFile(file: File): void;
  openUrl(url: string): void;
  connect(endpoint: string): void;
  endpoint(): string;
  schemes(): SchemeSummary[];
  currentScheme(): string | undefined;
  openScheme(iri: string): void;
  openExample(id: string): void;
  openRecent(r: Recent): void;
  /** The URL last loaded, to fill the field. */
  url(): string;
  /** The Turtle currently loaded, when it came as text, to edit in the paste pane. */
  text(): string;
  /** The schemes the loaded document holds (Turtle and URL sources), the one drawn, and the way to change it. */
  schemeChoices(): { iri: string; label: string }[];
  scheme(): string | undefined;
  setScheme(iri: string): void;
  languages(): string[];
  lang(): string;
  setLang(lang: string): void;
  /** Saved views for the endpoint's scheme, with '' for every property. */
  views(): { id: string; label: string }[];
  view(): string;
  setView(id: string): void;
  buildView(): void;
  /** Go to the canvas with what is loaded. */
  go(): void;
}

const page = { source: undefined as Source | undefined, draft: '' };
const trees = new Map<string, Tree>();
const exampleTree = (id: string) => {
  let t = trees.get(id);
  if (!t) trees.set(id, (t = buildTree(parseTurtle(EXAMPLES.find(e => e.id === id)!.text))));
  return t;
};

const icon = (name: string) => html`<svg class="i" aria-hidden="true"><use href="${`#i-${name}`}"/></svg>`;

const SOURCES: { id: Source; icon: string; label: string; sub: string }[] = [
  { id: 'paste', icon: 'paste', label: 'Paste Turtle', sub: 'or type it' },
  { id: 'file', icon: 'file', label: 'Open a file', sub: '.ttl · .nt · .trig' },
  { id: 'url', icon: 'link', label: 'From a URL', sub: 'raw GitHub, any host' },
  { id: 'endpoint', icon: 'db', label: 'SPARQL endpoint', sub: 'needs CORS' },
];

function pane(h: OpenHooks): SafeHtml {
  const st = h.status();
  const status = html`<span class="${st.error ? 'status error' : 'status'}" data-open-status role="status">${st.text}</span>`;
  switch (page.source) {
    case 'file': return html`
      <label class="drop" data-drop>${icon('download')}<span>Drop a <b>.ttl</b> file here, or <u>choose one</u></span><span class="meta">.ttl · .turtle · .nt · .trig</span><input type="file" accept=".ttl,.turtle,.nt,.trig,text/turtle" data-file hidden></label>
      <div class="foot"><span class="meta">Read in the browser. Nothing is uploaded.</span>${status}</div>`;
    case 'url': return html`
      <form class="row" data-url-form><input type="url" name="url" placeholder="https://raw.githubusercontent.com/…/vocab.ttl" aria-label="Turtle file URL" value="${h.url()}" required><button class="btn primary" type="submit">Load</button></form>
      <div class="suggest"><span class="meta">Try</span><button class="chip" type="button" data-try-url="https://raw.githubusercontent.com/OSTrails/FAIR_testing_resource_vocabulary/refs/heads/main/release/1.3.0/ontology.ttl"><span class="dot" style="background: var(--wb-b4)"></span>FAIR testing resource vocabulary</button></div>
      <div class="foot"><span class="meta">A github.com file page works too; it is read as its raw file.</span>${status}</div>`;
    case 'endpoint': {
      const schemes = h.schemes(), current = h.currentScheme();
      return html`
      <form class="row" data-endpoint-form><input type="url" name="endpoint" placeholder="https://example.org/sparql" aria-label="SPARQL endpoint" value="${h.endpoint()}" required><button class="btn primary" type="submit">Connect</button></form>
      ${schemes.length ? html`<div class="schemes" role="listbox" aria-label="Concept schemes">${schemes.map(s => html`
        <button class="scheme" role="option" data-scheme="${s.iri}" aria-selected="${s.iri === current}" title="${s.iri}"><span class="${s.unlabelled ? 'name iri' : 'name'}">${s.label}</span><span class="n">${s.concepts}</span></button>`)}</div>`
      : html`<div class="suggest"><span class="meta">Try</span><button class="chip" type="button" data-try-endpoint="https://api.idnau.org//sparql"><span class="dot" style="background: var(--wb-b3)"></span>Indigenous Data Network</button><span class="meta">The endpoint must allow requests from this page (CORS).</span></div>`}
      <div class="foot">${status}</div>`;
    }
    default: return html`
      <textarea spellcheck="false" autocomplete="off" aria-label="Turtle" placeholder="@prefix skos: <http://www.w3.org/2004/02/skos/core#> .&#10;…" data-paste>${page.draft}</textarea>
      <div class="foot"><span class="meta">Or drop a .ttl file anywhere on this page</span>${status}<span class="spacer"></span><button class="btn primary" type="button" data-read>Read</button></div>`;
  }
}

function detected(h: OpenHooks): SafeHtml {
  const d = h.detected();
  if (!d) return h.loading() ? html`<div class="card detect-card"><div class="detect-head"><span class="eyebrow">Reading…</span></div></div>` : html``;
  const chosen = h.profile() === 'auto' ? d.style : h.profile();
  const profile = (id: Profile | 'data' | 'custom', name: string, sub: string) => {
    const on = id === chosen, auto = id === d.style && d.auto, soon = id === 'data' || id === 'custom';
    return html`<label class="${soon ? 'profile soon' : 'profile'}"><input type="radio" name="profile" value="${id}" ${on && html`checked`} ${soon && html`disabled`}><span><b>${name}</b><small>${sub}</small></span>${auto ? html`<span class="tag">auto</span>` : soon ? html`<span class="tag">soon</span>` : ''}</label>`;
  };
  return html`<div class="card detect-card" id="detected">
    <div class="detect-head">
      <span class="eyebrow">Detected</span>
      <div class="found"><span class="pill accent">${d.style === 'owl' ? 'OWL' : 'SKOS'}</span><b>${d.label}</b><span class="meta">${d.note}</span></div>
      <span class="meta">${d.extra}</span>
    </div>
    <div class="profiles" role="radiogroup" aria-label="Profile">
      ${profile('skos', 'Vocabulary', 'Canvas, Browse, List, Search. Cards are concepts.')}
      ${profile('owl', 'Ontology', 'Adds the Document page. Cards are classes with their properties.')}
      ${profile('data', 'Data', 'Search, resource pages and facets over any typed subjects. No tree.')}
      ${profile('custom', 'Custom…', 'Choose the tree property, the label properties and the pages.')}
    </div>
    ${options(h)}
    <div class="detect-foot"><span class="meta">Come back here to change the profile, scheme, language or view.</span><span class="spacer"></span><button class="btn primary" type="button" data-go>Open</button></div>
  </div>`;
}

/** The choices that shape the drawing: which scheme, which language, which view. Shown only when there is a choice. */
function options(h: OpenHooks): SafeHtml {
  const schemes = h.schemeChoices(), langs = h.languages(), views = h.views();
  const sel = (opt: string, label: string, value: string, items: { value: string; label: string }[]) => html`<label class="field"><span>${label}</span><select data-opt="${opt}" aria-label="${label}">${items.map(i => html`<option value="${i.value}" ${i.value === value && html`selected`}>${i.label}</option>`)}</select></label>`;
  const parts: SafeHtml[] = [];
  if (schemes.length > 1) parts.push(sel('scheme', 'Scheme', h.scheme() ?? '', schemes.map(s => ({ value: s.iri, label: s.label }))));
  if (langs.length > 1) parts.push(sel('lang', 'Language', h.lang(), langs.map(l => ({ value: l, label: l }))));
  if (views.length) parts.push(html`${sel('view', 'View', h.view(), views.map(v => ({ value: v.id, label: v.label })))}<button class="btn" type="button" data-build title="Choose properties and how to show them">Build view…</button>`);
  if (!parts.length) return html``;
  return html`<div class="detect-opts">${parts}</div>`;
}

function examples(): SafeHtml {
  return html`<section class="open-section">
    <div class="section-h"><h2>Examples</h2><span class="meta">bundled with wrybill</span></div>
    <div class="examples">${EXAMPLES.map(e => {
      const t = exampleTree(e.id);
      const n = t.order.length - 1;
      const root = t.nodes.get(t.root)!;
      const owl = e.id === 'boreholes';
      return html`<button class="card ex" type="button" data-example="${e.id}">
        <div class="thumb" data-thumb="${e.id}"></div>
        <div class="ex-body"><b>${root.label}</b><span class="meta">${owl ? 'Ontology' : 'SKOS'} · ${n} ${owl ? 'classes' : 'concepts'} · depth ${Math.max(...t.order.map(i => t.nodes.get(i)!.depth))}</span></div>
      </button>`;
    })}</div>
  </section>`;
}

function recent(): SafeHtml {
  const list = loadRecent();
  if (!list.length) return html``;
  const kinds: Record<Recent['kind'], string> = { example: 'example', text: 'turtle', url: 'url', endpoint: 'endpoint' };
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
  // The paste pane starts with what is loaded, so it can be edited and read again.
  if (!page.draft) page.draft = h.text();
  const wasFocused = document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? document.activeElement.getAttribute('name') ?? document.activeElement.dataset.paste !== undefined ? 'paste' : null : null;
  el.innerHTML = String(html`
    <div class="doc open">
      <header class="lede">
        <span class="eyebrow">Open</span>
        <h1>Open data</h1>
        <p>A vocabulary, an ontology, or any RDF, as Turtle or from an endpoint. wrybill reads it, says what it found, and draws it with the profile you confirm. Everything stays in this browser.</p>
      </header>
      <div class="card split" id="open-sources">
        <div class="srclist" role="tablist" aria-label="Source">${SOURCES.map(s => html`
          <button role="tab" type="button" aria-selected="${s.id === page.source}" data-source="${s.id}">${icon(s.icon)}<span>${s.label}<small>${s.sub}</small></span></button>`)}
        </div>
        <div class="pane" role="tabpanel">${pane(h)}</div>
      </div>
      ${detected(h)}
      ${examples()}
      ${recent()}
      <div class="cli"><span>Prefer a file?</span><code>node packages/cli/src/cli.ts vocab.ttl --layout nested -o vocab.svg</code><a href="https://github.com/recalcitrantsupplant/wrybill#write-an-svg-from-the-command-line" target="_blank" rel="noopener">CLI docs</a></div>
    </div>`);

  for (const slot of el.querySelectorAll<HTMLElement>('[data-thumb]')) {
    const c = document.createElement('wrybill-canvas');
    c.setAttribute('view', 'nested');
    c.tabIndex = -1;
    slot.appendChild(c);
    c.tree = exampleTree(slot.dataset.thumb!);
    c.expandToDepth(2);
  }

  const recents = loadRecent();
  el.onclick = e => {
    const t = (e.target as Element).closest<HTMLElement>('[data-source], [data-read], [data-go], [data-example], [data-recent], [data-forget], [data-try-url], [data-try-endpoint], [data-scheme], [data-build]');
    if (!t) return;
    if ('build' in t.dataset) { h.buildView(); return; }
    if (t.dataset.source) { page.source = t.dataset.source as Source; showOpen(el, h, page.source); el.querySelector<HTMLElement>('.pane textarea, .pane input')?.focus(); }
    else if ('read' in t.dataset) { if (page.draft.trim()) h.openText(page.draft); }
    else if ('go' in t.dataset) h.go();
    else if (t.dataset.example) { page.draft = ''; h.openExample(t.dataset.example); }
    else if (t.dataset.recent) { page.draft = ''; h.openRecent(recents[Number(t.dataset.recent)]); }
    else if (t.dataset.forget) { forgetRecent(recents[Number(t.dataset.forget)]); showOpen(el, h, page.source!); }
    else if (t.dataset.tryUrl) { page.draft = ''; h.openUrl(t.dataset.tryUrl); }
    else if (t.dataset.tryEndpoint) { page.draft = ''; h.connect(t.dataset.tryEndpoint); }
    else if (t.dataset.scheme) { page.draft = ''; h.openScheme(t.dataset.scheme); }
  };
  el.oninput = e => {
    const t = e.target as HTMLElement;
    if ('paste' in t.dataset) page.draft = (t as HTMLTextAreaElement).value;
  };
  el.onchange = e => {
    const t = e.target as HTMLInputElement;
    if (t.name === 'profile') { const d = h.detected(); h.setProfile(d && t.value === d.style && d.auto ? 'auto' : (t.value as Profile)); }
    else if (t.dataset.opt === 'scheme') h.setScheme(t.value);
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

/** Which source pane the screen shows first, from the app's mode. */
export const sourceFor = (mode: 'turtle' | 'sparql' | 'url'): Source => mode === 'sparql' ? 'endpoint' : mode === 'url' ? 'url' : 'paste';

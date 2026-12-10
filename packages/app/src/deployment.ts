/**
 * Settings a deployment ships beside the build, in `wrybill.json` next to `index.html`. Without
 * the file, nothing here applies and the app behaves as it does on its own.
 *
 * ```json
 * {
 *   "endpoint": "../mining/query",
 *   "start": "/search?scope=lucene",
 *   "lucene": { "instance": "instance", "reference": "reference", "form": "search-form.jsonld" }
 * }
 * ```
 *
 * - `endpoint`: the SPARQL endpoint a first visit connects to, Direct. Relative to the file.
 * - `data`: Turtle files a first visit reads into the store in the page, each into a named graph
 *   of its own URL, as the URL tab reads one. A URL or a list, relative to the file. The URL tab
 *   shows the first. Ignored when `endpoint` is set.
 * - `demo`: `{ label }`, which names `data` as a demo: the Data page lists it first under Browser,
 *   starred, and reads it again when chosen. `lucene` then goes with that data alone: other data
 *   in the browser has no Jena-Lucene search, and its other scopes are the built-in ones.
 * - `start`: the app path a first visit opens instead of the Open page.
 * - `labelCache`: the label cache asked for IRIs the endpoint has no label for (see labels.ts),
 *   or "" to ask the endpoint only.
 * - `nav`: the pages the top bar links to, by route (`canvas`, `browse`, `list`, `resource`,
 *   `ontology`, `model`, `search`, `form`, `views`, and `open` for the Data button). Absent: all.
 *   With `site`, the app's pages the site keeps: any other goes to Home, and links to it are hidden.
 * - `lucene`: for that endpoint, or for `lucene.endpoint` when it is set, the Jena-Lucene scope's index names, and the search form used
 *   until the visitor saves their own: a URL relative to the file, or the form itself, as the
 *   JSON-LD that the form editor's Download button writes. With `fixed: true` the Search page
 *   is that scope on those indexes only: it offers no other scope and no way to change the
 *   indexes, and names saved in the browser are not used. `pageSize` (5, 10, 15 or 20) is
 *   the hits per page until the visitor chooses another size or Fit, which fits the window.
 *   `config` is a jena-text configuration (a Fuseki configuration file, or luc:config's
 *   result) as Turtle, read for the fields the search page shows. With it, `javascript` (an ES
 *   module exporting `documents`, see InPageLucene in @wrybill/core) makes the JavaScript
 *   scope, and `sparql` (JSON, see SparqlLucene) the SPARQL scope: the same search page,
 *   answered in the page from the data in the page.
 *   With `designer: true` the page opens with the search form's designer shown; `design=0` or
 *   `design=1` in the address overrides that. `link` (`{ label, href }`) puts a link beside the
 *   index names, such as to a page about the reference data: an app path such as `/canvas` opens
 *   in place; any other href is a URL relative to the file and opens in a new tab.
 * - `sqlib`: a sqlib server's API, relative to the file. The site's query and tool pages read
 *   its libraries and run their queries by name through it (sqlib-api.ts).
 * - `sqlibUi`: `{ url, backend }`, sqlib's web app, relative to the file, with a library that holds
 *   wrybill's named queries as `urn:sqlib:query:<name>`. The SPARQL popover's "Open in sqlib"
 *   opens a query there with its arguments, run on `backend`; a text query opens as a draft.
 * - `site`: makes the app one site of its own (site.ts): `title` names it in the top bar, and
 *   `nav` replaces the top bar's links. Each link has a `label` and an `href`; with `library`, it
 *   shows only when the sqlib server has that library. `pages` maps an app path to an HTML file,
 *   relative to the file, drawn as that page; `/` is the home page. `sqlibUi` is the path of sqlib's
 *   own web UI, which each query page links to. `browseNote`, `{ text, title }`, is a tag beside the
 *   start of the Stepped bar and the canvas toolbar, its title the tag's tooltip. `libraries` lists the sqlib
 *   libraries, by slug or as `{ slug, label }`, that `/queries` lists and runs. `tools` adds a page for a library whose
 *   tools edit something: its `path`, `title`, `library`, the tool forms in `groups`, the tool
 *   whose rows are the checks (`check`), the tool that exports the result as Turtle (`export`,
 *   saved as `file`), and the parameter that names what is edited (`key`). An app path that is
 *   none of these, and not one of the app's own pages, is Not found.
 * - `indexBuilder`: `bundle`, the URL, relative to the file, of an export bundle of the
 *   index-config library with its updates, which the index builder (`/index-builder`) runs in the
 *   page to edit and check an index definition (index-builder.ts); `config`, optional, the URL,
 *   relative to the file, of a Fuseki config.ttl that a browser with no definition of its own
 *   starts from, and that the builder's Reset loads; `start`, optional: `empty` starts a
 *   browser with no definition of its own from nothing, and `config`, the default, from `config`;
 *   `data`, optional, a list of RDF files (Turtle, or N-Triples by a `.nt` name), relative to the
 *   file, that the builder loads into a store in the page and reads its classes, fields and sample
 *   values from. Absent: the builder reads the site's source.
 * - `tours`: a page tour per app path, each a list of steps (tour.ts). A step has a `title` and
 *   `text`, a sentence or a list of short points, and optionally `target`, a CSS selector of the element it points at (absent: a
 *   centred card), `side` (`left`, `right`, `top`, `bottom`), `doc`, a URL relative to the file,
 *   `do`, an edit the page makes for the reader (`{ "action": …, …arguments }`), `done`, a
 *   selector on the page once that edit is made, and `before`, an edit made on arriving at the step. A tour starts on a visitor's first visit to its
 *   page and again from the help menu.
 * - `tutorials`: tours a page offers by name, per app path: a list of `{ title, steps, start }`,
 *   with steps as in `tours` and `start`, optional, the edits the page makes before the first step. The page shows a button for each; a tutorial never starts on its own.
 * - `brand`: `logo`, the top bar's mark: an image URL relative to the file, or `false` for none,
 *   so the bar shows the name alone. Absent: wrybill's mark.
 * - `docs`: a link for each documented control, by the control's key (docs-links.ts), drawn as
 *   a small link icon beside it.
 *
 * Every setting is a default for a browser that has nothing of its own: index names or a form
 * the visitor saved for the endpoint win, and a returning visitor keeps their source.
 */

export interface SiteLink {
  label: string;
  href: string;
  /** Shown only when the sqlib server has this library. */
  library?: string;
}

export interface ToolGroup { label: string; tools: string[] }

export interface ToolPage {
  path: string;
  title: string;
  library: string;
  groups: ToolGroup[];
  /** `text-index`: the index-definition form (index-form.ts) in place of a form per tool. */
  form?: 'text-index';
  /** For a form, the library's tool names where they differ from the form's own (index-form.ts). */
  actions?: Record<string, string>;
  check?: string;
  export?: string;
  file?: string;
  key?: string;
}

export interface Site {
  title: string;
  nav: SiteLink[];
  pages: Record<string, string>;
  /** The sqlib libraries `/queries` lists, by slug, each with an optional short label. */
  libraries: { slug: string; label?: string }[];
  tools: ToolPage[];
  /** sqlib's own web UI, as a path or URL; each query page links to its query there. */
  sqlibUi?: string;
  /** A tag at the start of the Stepped bar and the canvas toolbar, such as "For context", with its tooltip. */
  browseNote?: { text: string; title?: string };
}

export interface Deployment {
  sqlib?: string;
  /** sqlib's web app, where the SPARQL popover opens a query with its arguments (sparql-chip.ts). */
  sqlibUi?: { url: string; backend?: string };
  site?: Site;
  docs?: Record<string, string>;
  endpoint?: string;
  data?: string[];
  start?: string;
  labelCache?: string;
  nav?: string[];
  lucene?: { endpoint?: string; instance: string; reference?: string; form?: unknown; fixed?: boolean; pageSize?: number; designer?: boolean; link?: { label: string; href: string }; config?: string; javascript?: string; sparql?: string };
  indexBuilder?: { bundle: string; config?: string; start?: 'empty'; data?: string[] };
  /** A page tour per app path (tour.ts). */
  tours?: Record<string, TourStep[]>;
  /** Tutorials per app path: tours the page starts from its own buttons, never on its own. */
  tutorials?: Record<string, Tutorial[]>;
  /** The top bar's mark: a URL of an image, or false for none. Absent: wrybill's own. */
  brand?: { logo?: string | false };
  /** Names `data` as a demo on the Data page. */
  demo?: { label: string };
}

/** The file's name, beside index.html. */
export const DEPLOYMENT_FILE = 'wrybill.json';

let current: Deployment | undefined;

/** The deployment's settings, once `loadDeployment` has read them. */
export const deployment = (): Deployment | undefined => current;

/**
 * Reads `wrybill.json` from beside the page, and the search form it names. A missing file is no
 * deployment; a file that cannot be read is reported in the console and ignored.
 */
export async function loadDeployment(base = import.meta.env.BASE_URL): Promise<Deployment | undefined> {
  const url = new URL(`${base.replace(/\/*$/, '/')}${DEPLOYMENT_FILE}`, location.href).href;
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    // A static host that answers every path with index.html sends HTML for a missing file.
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return undefined;
    const d = parseDeployment(await res.json(), url);
    if (typeof d.lucene?.form === 'string') d.lucene.form = await fetchJson(d.lucene.form);
    return (current = d);
  } catch (e) {
    console.warn(`${url} not used: ${(e as Error).message}`);
    return undefined;
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`.trim());
  return res.json();
}

/**
 * Checks a deployment file's content and resolves its URLs against the file's own URL. Throws
 * with every problem found, so a mistake is reported rather than half applied.
 */
export function parseDeployment(json: unknown, fileUrl: string): Deployment {
  const problems: string[] = [];
  const out: Deployment = {};
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('not a JSON object');
  const j = json as Record<string, unknown>;
  const url = (key: string, v: unknown): string | undefined => {
    if (typeof v !== 'string' || !v.trim()) { problems.push(`${key} is not a URL`); return undefined; }
    const u = new URL(v.trim(), fileUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') { problems.push(`${key} is not an http(s) URL`); return undefined; }
    return u.href;
  };
  if (j.endpoint !== undefined) out.endpoint = url('endpoint', j.endpoint);
  if (j.data !== undefined) {
    const list = Array.isArray(j.data) ? j.data : [j.data];
    const urls = list.map((v, i) => url(`data[${i}]`, v));
    if (urls.length && urls.every(u => u)) out.data = urls as string[];
    else if (!urls.length) problems.push('data is an empty list');
  }
  if (j.demo !== undefined) {
    const d = j.demo as Record<string, unknown> | null;
    if (!d || typeof d !== 'object' || typeof d.label !== 'string' || !d.label.trim()) problems.push('demo is not { label }');
    else if (j.data === undefined) problems.push('demo needs data');
    else out.demo = { label: d.label.trim() };
  }
  if (j.start !== undefined) {
    if (typeof j.start === 'string' && j.start.startsWith('/') && !j.start.startsWith('//')) out.start = j.start;
    else problems.push('start is not a path starting with /');
  }
  if (j.labelCache !== undefined) {
    if (j.labelCache === '') out.labelCache = '';
    else out.labelCache = url('labelCache', j.labelCache);
  }
  if (j.nav !== undefined) {
    if (Array.isArray(j.nav) && j.nav.every(r => typeof r === 'string' && ROUTES.includes(r))) out.nav = j.nav as string[];
    else problems.push(`nav is not a list of ${ROUTES.join(', ')}`);
  }
  if (j.lucene !== undefined) {
    const l = j.lucene as Record<string, unknown>;
    if (!l || typeof l !== 'object' || Array.isArray(l)) problems.push('lucene is not an object');
    else if (!out.endpoint && l.endpoint === undefined && l.config === undefined) problems.push('lucene needs endpoint, lucene.endpoint or lucene.config');
    else if (typeof l.instance !== 'string' || !l.instance) problems.push('lucene.instance is not an index name');
    else {
      if (l.reference !== undefined && typeof l.reference !== 'string') problems.push('lucene.reference is not an index name');
      out.lucene = { instance: l.instance, ...(typeof l.reference === 'string' && l.reference ? { reference: l.reference } : {}) };
      if (l.endpoint !== undefined) out.lucene.endpoint = url('lucene.endpoint', l.endpoint);
      if (l.pageSize !== undefined) { if (PAGE_SIZES.includes(l.pageSize as number)) out.lucene.pageSize = l.pageSize as number; else problems.push(`lucene.pageSize is not one of ${PAGE_SIZES.join(', ')}`); }
      if (l.fixed !== undefined) { if (typeof l.fixed === 'boolean') out.lucene.fixed = l.fixed; else problems.push('lucene.fixed is not true or false'); }
      if (l.designer !== undefined) { if (typeof l.designer === 'boolean') out.lucene.designer = l.designer; else problems.push('lucene.designer is not true or false'); }
      if (l.link !== undefined) {
        const k = l.link as Record<string, unknown>;
        if (!k || typeof k !== 'object' || typeof k.label !== 'string' || !k.label || typeof k.href !== 'string' || !k.href) problems.push('lucene.link is not { label, href }');
        else if (k.href.startsWith('/') && !k.href.startsWith('//')) out.lucene.link = { label: k.label, href: k.href };
        else { const href = url('lucene.link.href', k.href); if (href) out.lucene.link = { label: k.label, href }; }
      }
      if (l.config !== undefined) { if (typeof l.config === 'string' && l.config) out.lucene.config = url('lucene.config', l.config); else problems.push('lucene.config is not a URL'); }
      for (const k of ['javascript', 'sparql'] as const) {
        if (l[k] === undefined) continue;
        if (typeof l[k] !== 'string' || !l[k]) problems.push(`lucene.${k} is not a URL`);
        else if (l.config === undefined) problems.push(`lucene.${k} needs lucene.config`);
        else out.lucene[k] = url(`lucene.${k}`, l[k]);
      }
      if (typeof l.form === 'string') out.lucene.form = url('lucene.form', l.form);
      else if (l.form && typeof l.form === 'object' && !Array.isArray(l.form)) out.lucene.form = l.form;
      else if (l.form !== undefined) problems.push('lucene.form is neither a URL nor a form');
    }
  }
  if (j.sqlib !== undefined) out.sqlib = url('sqlib', j.sqlib)?.replace(/\/+$/, '');
  if (j.sqlibUi !== undefined) {
    const u = j.sqlibUi as Record<string, unknown>;
    if (!u || typeof u !== 'object' || Array.isArray(u)) problems.push('sqlibUi is not an object');
    else if (typeof u.url !== 'string' || !u.url) problems.push('sqlibUi.url is not a URL');
    else if (u.backend !== undefined && (typeof u.backend !== 'string' || !u.backend)) problems.push('sqlibUi.backend is not an IRI');
    else { const base = url('sqlibUi.url', u.url)?.replace(/\/+$/, ''); if (base) out.sqlibUi = { url: base, ...(u.backend ? { backend: u.backend as string } : {}) }; }
  }
  if (j.brand !== undefined) {
    const br = j.brand as Record<string, unknown>;
    if (!br || typeof br !== 'object' || Array.isArray(br)) problems.push('brand is not an object');
    else if (br.logo === false) out.brand = { logo: false };
    else if (br.logo !== undefined) { const logo = url('brand.logo', br.logo); if (logo) out.brand = { logo }; }
    else out.brand = {};
  }
  if (j.indexBuilder !== undefined) {
    const ib = j.indexBuilder as Record<string, unknown>;
    if (!ib || typeof ib !== 'object' || Array.isArray(ib)) problems.push('indexBuilder is not an object');
    else {
      const bundle = url('indexBuilder.bundle', ib.bundle);
      const config = ib.config === undefined ? undefined : url('indexBuilder.config', ib.config);
      if (ib.start !== undefined && ib.start !== 'empty' && ib.start !== 'config') problems.push('indexBuilder.start is not empty or config');
      let data: string[] | undefined;
      if (ib.data !== undefined) {
        if (!Array.isArray(ib.data) || !ib.data.length) problems.push('indexBuilder.data is not a list of URLs');
        else data = ib.data.map((d, i) => url(`indexBuilder.data[${i}]`, d)).filter((d): d is string => !!d);
      }
      if (bundle) out.indexBuilder = { bundle, ...(config ? { config } : {}), ...(ib.start === 'empty' ? { start: 'empty' as const } : {}), ...(data?.length ? { data } : {}) };
    }
  }
  if (j.site !== undefined) out.site = parseSite(j.site, fileUrl, problems);
  if (j.tours !== undefined) out.tours = parseTours(j.tours, url, problems);
  if (j.tutorials !== undefined) out.tutorials = parseTutorials(j.tutorials, url, problems);
  if (j.docs !== undefined) {
    const d = j.docs as Record<string, unknown>;
    if (!d || typeof d !== 'object' || Array.isArray(d)) problems.push('docs is not an object');
    else {
      out.docs = {};
      for (const [k, v] of Object.entries(d)) {
        if (v === '') { out.docs[k] = ''; continue; }
        const u = url(`docs.${k}`, v);
        if (u) out.docs[k] = u;
      }
    }
  }
  if (out.site && (out.site.libraries.length || out.site.tools.length || out.site.nav.some(n => n.library)) && !out.sqlib) problems.push('site libraries and tools need sqlib');
  const known = new Set(['endpoint', 'data', 'demo', 'start', 'labelCache', 'nav', 'lucene', 'sqlib', 'sqlibUi', 'site', 'docs', 'indexBuilder', 'brand', 'tours', 'tutorials']);
  for (const k of Object.keys(j)) if (!known.has(k)) problems.push(`unknown setting ${k}`);
  if (problems.length) throw new Error(problems.join('; '));
  return out;
}

export interface TourStep {
  title: string;
  /** A sentence, or a list of short points. */
  text: string | string[];
  /** A CSS selector of the element the step points at. Absent: a centred card. */
  target?: string;
  side?: 'left' | 'right' | 'top' | 'bottom';
  /** A link to read more. */
  doc?: string;
  /** An edit the step can make for the reader: the page that has the tour runs it (tour.ts `setTourHandler`). */
  do?: TourAction;
  /** A CSS selector that is on the page once the step's edit is made, by the reader or by `do`. */
  done?: string;
  /** An edit the page makes on arriving at the step, such as narrowing a list to what the step is about. */
  before?: TourAction;
}

/** A tour a page offers by name. */
/** A tour a page offers by name; `start` lists edits the page makes before the first step. */
export interface Tutorial { title: string; steps: TourStep[]; start?: TourAction[] }

/** An edit a tour step makes: `action` names it, the other keys are its arguments. */
export interface TourAction { action: string; [arg: string]: unknown }

const SIDES = ['left', 'right', 'top', 'bottom'];

function parseSteps(steps: unknown, at: string, url: (key: string, v: unknown) => string | undefined, problems: string[]): TourStep[] {
  if (!Array.isArray(steps)) { problems.push(`${at} is not a list of steps`); return []; }
  const out: TourStep[] = [];
  steps.forEach((raw, i) => {
    const here = `${at}[${i}]`;
    const s = raw as Record<string, unknown>;
    const text = Array.isArray(s?.text) && s.text.length && s.text.every(isText) ? s.text as string[] : isText(s?.text) ? s.text : undefined;
    if (!s || typeof s !== 'object' || !isText(s.title) || !text) { problems.push(`${here} needs title and text`); return; }
    const step: TourStep = { title: s.title, text };
    if (s.target !== undefined) { if (isText(s.target)) step.target = s.target; else problems.push(`${here}.target is not a selector`); }
    if (s.side !== undefined) { if (SIDES.includes(s.side as string)) step.side = s.side as TourStep['side']; else problems.push(`${here}.side is not one of ${SIDES.join(', ')}`); }
    if (s.doc !== undefined) { const d = url(`${here}.doc`, s.doc); if (d) step.doc = d; }
    if (s.do !== undefined) {
      const d = s.do as Record<string, unknown>;
      if (d && typeof d === 'object' && !Array.isArray(d) && isText(d.action)) step.do = d as TourAction;
      else problems.push(`${here}.do is not an object with an action`);
    }
    if (s.done !== undefined) { if (isText(s.done)) step.done = s.done; else problems.push(`${here}.done is not a selector`); }
    if (s.before !== undefined) {
      const bf = s.before as Record<string, unknown>;
      if (bf && typeof bf === 'object' && !Array.isArray(bf) && isText(bf.action)) step.before = bf as TourAction;
      else problems.push(`${here}.before is not an object with an action`);
    }
    out.push(step);
  });
  return out;
}

function parseTours(v: unknown, url: (key: string, v: unknown) => string | undefined, problems: string[]): Record<string, TourStep[]> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) { problems.push('tours is not an object'); return undefined; }
  const out: Record<string, TourStep[]> = {};
  for (const [path, steps] of Object.entries(v as Record<string, unknown>)) {
    if (!isPath(path)) { problems.push(`tours key ${path} is not a path starting with /`); continue; }
    out[path] = parseSteps(steps, `tours${path}`, url, problems);
  }
  return out;
}

function parseTutorials(v: unknown, url: (key: string, v: unknown) => string | undefined, problems: string[]): Record<string, Tutorial[]> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) { problems.push('tutorials is not an object'); return undefined; }
  const out: Record<string, Tutorial[]> = {};
  for (const [path, list] of Object.entries(v as Record<string, unknown>)) {
    if (!isPath(path)) { problems.push(`tutorials key ${path} is not a path starting with /`); continue; }
    if (!Array.isArray(list)) { problems.push(`tutorials${path} is not a list`); continue; }
    out[path] = [];
    list.forEach((raw, i) => {
      const t = raw as Record<string, unknown>;
      const at = `tutorials${path}[${i}]`;
      if (!t || typeof t !== 'object' || !isText(t.title)) { problems.push(`${at} needs a title`); return; }
      const tut: Tutorial = { title: t.title, steps: parseSteps(t.steps, `${at}.steps`, url, problems) };
      if (t.start !== undefined) {
        if (Array.isArray(t.start) && t.start.every(a => a && typeof a === 'object' && isText((a as Record<string, unknown>).action))) tut.start = t.start as TourAction[];
        else problems.push(`${at}.start is not a list of actions`);
      }
      out[path].push(tut);
    });
  }
  return out;
}

const isPath = (v: unknown): v is string => typeof v === 'string' && v.startsWith('/') && !v.startsWith('//');
const isText = (v: unknown): v is string => typeof v === 'string' && !!v.trim();

function parseSite(v: unknown, fileUrl: string, problems: string[]): Site | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) { problems.push('site is not an object'); return undefined; }
  const s = v as Record<string, unknown>;
  const site: Site = { title: '', nav: [], pages: {}, libraries: [], tools: [] };
  if (isText(s.title)) site.title = s.title; else problems.push('site.title is not text');
  if (s.sqlibUi !== undefined) { if (isText(s.sqlibUi)) site.sqlibUi = s.sqlibUi.replace(/\/+$/, ''); else problems.push('site.sqlibUi is not a path'); }
  if (s.browseNote !== undefined) {
    const n = s.browseNote as { text?: unknown; title?: unknown };
    if (isText(n?.text)) site.browseNote = { text: n.text, ...(isText(n.title) ? { title: n.title } : {}) };
    else problems.push('site.browseNote has no text');
  }
  if (Array.isArray(s.nav)) {
    s.nav.forEach((n, i) => {
      const l = n as Record<string, unknown>;
      if (!l || !isText(l.label) || !isText(l.href)) { problems.push(`site.nav[${i}] needs label and href`); return; }
      if (l.library !== undefined && !isText(l.library)) problems.push(`site.nav[${i}].library is not a slug`);
      site.nav.push({ label: l.label, href: l.href, ...(isText(l.library) ? { library: l.library } : {}) });
    });
  } else if (s.nav !== undefined) problems.push('site.nav is not a list');
  if (s.pages !== undefined) {
    const p = s.pages as Record<string, unknown>;
    if (!p || typeof p !== 'object' || Array.isArray(p)) problems.push('site.pages is not an object');
    else for (const [path, file] of Object.entries(p)) {
      if (!isPath(path)) problems.push(`site.pages key ${path} is not a path starting with /`);
      else if (!isText(file)) problems.push(`site.pages ${path} is not a file`);
      else site.pages[path] = new URL(file, fileUrl).href;
    }
  }
  if (s.libraries !== undefined) {
    const libs = Array.isArray(s.libraries) ? s.libraries.map(l => (isText(l) ? { slug: l } : l && typeof l === 'object' && isText((l as Record<string, unknown>).slug)
      ? { slug: (l as Record<string, string>).slug, ...(isText((l as Record<string, unknown>).label) ? { label: (l as Record<string, string>).label } : {}) } : undefined)) : [];
    if (Array.isArray(s.libraries) && libs.every(Boolean)) site.libraries = libs as Site['libraries'];
    else problems.push('site.libraries is not a list of slugs, or of { slug, label }');
  }
  if (s.tools !== undefined) {
    if (!Array.isArray(s.tools)) problems.push('site.tools is not a list');
    else s.tools.forEach((t, i) => {
      const o = t as Record<string, unknown>;
      const groups = Array.isArray(o?.groups) ? o.groups as Record<string, unknown>[] : [];
      const form = o?.form === 'text-index' ? 'text-index' as const : undefined;
      if (o?.form !== undefined && !form) { problems.push(`site.tools[${i}].form is not text-index`); return; }
      if (!o || !isPath(o.path) || !isText(o.title) || !isText(o.library) || (!form && !groups.length)
        || !groups.every(g => g && isText(g.label) && Array.isArray(g.tools) && g.tools.every(isText))) {
        problems.push(`site.tools[${i}] needs path, title, library and groups of tools, or a form`);
        return;
      }
      const actions = o.actions && typeof o.actions === 'object' && !Array.isArray(o.actions)
        ? Object.fromEntries(Object.entries(o.actions as Record<string, unknown>).filter((e): e is [string, string] => isText(e[1]))) : undefined;
      const opt = (k: string) => (isText(o[k]) ? { [k]: o[k] as string } : {});
      site.tools.push({
        path: o.path, title: o.title, library: o.library,
        groups: groups.map(g => ({ label: g.label as string, tools: g.tools as string[] })),
        ...opt('check'), ...opt('export'), ...opt('file'), ...opt('key'),
        ...(form ? { form } : {}), ...(actions ? { actions } : {}),
      });
    });
  }
  return site;
}

/** The canvas page's path: `/`, or `/canvas` when a site's home page has `/`. */
export const canvasPath = (d = current): string => (d?.site?.pages['/'] ? '/canvas' : '/');

/** The page sizes the Lucene page offers. */
export const PAGE_SIZES = [5, 10, 15, 20];

/** The files the deployment ships for the store in the page when `url` is the first of them, or `url` alone. */
export const shippedFiles = (url: string, d = current): string[] => (d?.data?.[0] === url ? d.data : [url]);

/**
 * The endpoint the deployment's Lucene settings are for: `lucene.endpoint`, or else `endpoint`.
 * Search in the page (a key starting `lucene-in:`, see runner.ts) reads the same indexes, so the
 * settings hold for it too.
 */
const luceneOf = (d = current): string | undefined => d?.lucene?.endpoint ?? d?.endpoint;
export const luceneEndpointOf = luceneOf;
const sameLucene = (endpoint: string | undefined, d = current) => !!endpoint && (/^lucene-(in|sparql):/.test(endpoint) ? !!d?.lucene?.config : luceneOf(d) === endpoint);

/** The deployment's hits per page for an endpoint's Lucene page, when it ships one. */
export const shippedPageSize = (endpoint: string, d = current): number | undefined => (sameLucene(endpoint, d) ? d?.lucene?.pageSize : undefined);

/** Whether the deployment opens an endpoint's Lucene page with the form's designer shown. */
export const shippedDesigner = (endpoint: string | undefined, d = current): boolean => sameLucene(endpoint, d) && d?.lucene?.designer === true;

/** The deployment's link beside an endpoint's index names on its Lucene page, when it ships one. */
export const shippedLink = (endpoint: string | undefined, d = current): { label: string; href: string } | undefined => (sameLucene(endpoint, d) ? d?.lucene?.link : undefined);

/** The routes `nav` may name. */
export const ROUTES = ['canvas', 'browse', 'list', 'resource', 'ontology', 'model', 'search', 'form', 'index-builder', 'views', 'open', 'styles'];

/**
 * The endpoint a deployment with `lucene.fixed` always searches: `lucene.endpoint`, else
 * `endpoint`. It does not depend on the source the stored state holds, so a fixed site keeps its
 * one search after the browser has stored another source.
 */
export const fixedLuceneEndpoint = (d = current): string | undefined => (d?.lucene?.fixed === true ? luceneOf(d) : undefined);

/** True when the deployment fixes the Jena-Lucene scope and indexes for this endpoint. */
export const fixedLucene = (endpoint: string | undefined, d = current): boolean => sameLucene(endpoint, d) && d?.lucene?.fixed === true;

/** The deployment's index names for an endpoint, when it ships them for that endpoint. */
export function shippedRoles(endpoint: string, d = current): { instance: string; reference?: string } | undefined {
  if (!d?.lucene || !sameLucene(endpoint, d)) return undefined;
  return { instance: d.lucene.instance, ...(d.lucene.reference ? { reference: d.lucene.reference } : {}) };
}

/** The deployment's search form for an endpoint's instance index, as JSON-LD, when it ships one for both. */
export function shippedForm(endpoint: string, index: string, d = current): unknown {
  const form = sameLucene(endpoint, d) ? d?.lucene?.form : undefined;
  return form && typeof form === 'object' && (form as { index?: unknown }).index === index ? form : undefined;
}

/** Sets the settings without reading a file, for tests. */
export const setDeployment = (d: Deployment | undefined) => { current = d; };

/**
 * Sets the top bar's mark from the deployment's `brand.logo`, then shows the brand, which the page
 * keeps hidden until then so that it does not move when the mark changes.
 */
export function applyBrand(d: Deployment | undefined) {
  const brand = document.querySelector<HTMLElement>('.topbar .brand');
  if (!brand) return;
  const logo = d?.brand?.logo;
  const mark = brand.querySelector('.mark');
  if (logo === false) { mark?.remove(); brand.classList.add('no-mark'); }
  else if (typeof logo === 'string' && mark) {
    const img = document.createElement('img');
    img.className = 'mark';
    img.src = logo;
    img.alt = '';
    mark.replaceWith(img);
  }
  brand.classList.remove('brand-pending');
}

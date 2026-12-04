import { html } from '@wrybill/render';
import type { Site } from './deployment.ts';
import { SqlibApi } from './sqlib-api.ts';
import { QUERIES_PATH, queryPath, showNotFound, showQueryList, showQueryPage } from './query-pages.ts';
import { showToolPage } from './tool-page.ts';
import { showIndexForm } from './index-form.ts';
import { appPath, currentPath, siteHref } from './base.ts';

/**
 * The app as one site, when the deployment's wrybill.json has `site` (deployment.ts). The top
 * bar shows the site's title and its links instead of the app's own, and the site adds pages:
 * the HTML pages the deployment ships, the sqlib query pages (query-pages.ts), the tool pages
 * (tool-page.ts), and Not found for any other path that is not one of the app's own pages.
 */

/** The app's own page paths (main.ts), which the site leaves to the app. */
const APP_PATHS = ['/open', '/browse', '/list', '/ontology', '/model', '/search', '/resource', '/form', '/index-builder', '/views', '/styles', '/canvas'];

export type SiteRoute =
  | { kind: 'page'; file: string }
  | { kind: 'queries' }
  | { kind: 'query'; slug: string; name: string }
  | { kind: 'tools'; index: number }
  | { kind: 'dev' }
  | { kind: 'not-found' };

/** What the site draws at an app path, or undefined when the app's own page is there. */
export function siteRoute(site: Site, path: string): SiteRoute | undefined {
  if (site.pages[path]) return { kind: 'page', file: site.pages[path] };
  if (path === QUERIES_PATH && site.libraries.length) return { kind: 'queries' };
  const q = queryPath(path);
  if (q && site.libraries.some(l => l.slug === q.slug)) return { kind: 'query', ...q };
  const t = site.tools.findIndex(p => p.path === path);
  if (t >= 0) return { kind: 'tools', index: t };
  if (path.startsWith('/dev/')) return { kind: 'dev' };
  if (APP_PATHS.includes(path)) return undefined;
  return { kind: 'not-found' };
}

/** The app's route name (deployment.ts `ROUTES`) for one of its own page paths, or undefined. */
export function appRoute(path: string): string | undefined {
  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/canvas') return 'canvas';
  return APP_PATHS.includes(p) ? p.slice(1) : undefined;
}

/**
 * Whether a site keeps one of the app's own pages. With `nav` set, a site keeps only the routes it
 * names; the others go to Home and links to them are hidden.
 */
export const keepsAppPath = (nav: string[] | undefined, path: string): boolean => {
  const r = appRoute(path);
  return !nav || !r || nav.includes(r);
};

/** Hides, now and as pages are drawn, each in-app link to a page the site does not keep. */
export function hideClosedLinks(nav: string[] | undefined) {
  if (!nav) return;
  const pass = (scope: ParentNode) => {
    for (const a of scope.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')) {
      const path = new URL(a.getAttribute('href')!, 'http://x').pathname;
      const hide = !keepsAppPath(nav, appPath(path));
      if (hide && !a.hidden) { a.hidden = true; a.dataset.closed = ''; }
    }
  };
  pass(document);
  new MutationObserver(records => { for (const r of records) for (const n of r.addedNodes) if (n instanceof Element) pass(n.parentNode ?? n); })
    .observe(document.body, { subtree: true, childList: true });
}

/** True when the app draws this path itself, so a link to it navigates in place. */
export function inApp(site: Site, href: string): boolean {
  if (!href.startsWith('/') || href.startsWith('//')) return false;
  const path = new URL(href, 'http://x').pathname.replace(/\/+$/, '') || '/';
  const r = siteRoute(site, path);
  return r === undefined || r.kind !== 'not-found';
}

/** The nav link a path belongs to: the one whose path is the longest prefix of it. */
export function currentLink(site: Site, path: string): number {
  // The canvas is Browse's other view of the same scheme (browse.ts viewSwitch): a link to either marks both.
  const view = (p: string) => (p === '/canvas' ? '/browse' : p);
  path = view(path);
  let best = -1, len = -1;
  site.nav.forEach((l, i) => {
    if (!l.href.startsWith('/')) return;
    const p = view(new URL(l.href, 'http://x').pathname.replace(/\/+$/, '') || '/');
    const hit = p === '/' ? path === '/' : path === p || path.startsWith(`${p}/`);
    if (hit && p.length > len) { best = i; len = p.length; }
  });
  return best;
}

let api: SqlibApi | undefined;
export const sqlibApi = (base?: string) => (base ? (api ??= new SqlibApi(base)) : undefined);

const LIBRARY_REF = /\{library:([^}]+)\}/;

/** A link with `{library:<slug>}` in its address, without the query parameter that holds it, until the id is known. */
export function withoutLibraryRef(href: string): string {
  if (!LIBRARY_REF.test(href)) return href;
  const [rest, hash = ''] = href.split('#');
  const [path, query = ''] = rest.split('?');
  const kept = query.split('&').filter(p => p && !LIBRARY_REF.test(p));
  return `${path}${kept.length ? `?${kept.join('&')}` : ''}${hash ? `#${hash}` : ''}`;
}

/** A link with `{library:<slug>}` in its address, with that library's id in its place. */
export const withLibraryId = (href: string, id: string) => href.replace(LIBRARY_REF, encodeURIComponent(id));

/**
 * Fills in each link under `root` whose address names a sqlib library by slug, `{library:<slug>}`,
 * with the library's id on the server, which differs between servers. Until then, and when the
 * server has no such library, the link goes without that query parameter.
 */
export function resolveLibraryLinks(root: ParentNode, api: SqlibApi | undefined) {
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a[data-library-href]')) {
    const href = a.dataset.libraryHref!;
    const slug = LIBRARY_REF.exec(href)?.[1];
    if (!slug || !api) continue;
    void api.library(slug).then(lib => { if (lib) a.setAttribute('href', withLibraryId(href, lib.id)); }).catch(() => undefined);
  }
}

/** Marks the links under `root` that name a library by slug, and sends them without it for now. */
function holdLibraryLinks(root: ParentNode) {
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a[href*="{library:"], a[href*="%7Blibrary:"]')) {
    const href = decodeURI(a.getAttribute('href')!);
    a.dataset.libraryHref = href;
    a.setAttribute('href', withoutLibraryRef(href));
  }
}

/** Replaces the top bar's brand and links with the site's. */
export function drawSiteBar(site: Site, sqlib: string | undefined) {
  const bar = document.querySelector<HTMLElement>('.topbar')!;
  bar.classList.add('site-bar');
  const brand = bar.querySelector<HTMLAnchorElement>('.brand')!;
  brand.lastChild!.textContent = site.title;
  brand.setAttribute('aria-label', site.title);
  const nav = bar.querySelector<HTMLElement>('.nav')!;
  const links = html`${site.nav.map((l, i) => html`<a href="${l.href}" data-site-link="${i}"${inApp(site, l.href) && html` data-nav`}${l.library && html` hidden`}>${l.label}</a>`)}`;
  // The app's own links stay, hidden, since the app keeps their addresses up to date.
  for (const a of nav.querySelectorAll<HTMLElement>('a[data-route]')) a.dataset.navOff = '';
  nav.insertAdjacentHTML('beforeend', String(links));
  nav.setAttribute('aria-label', 'Site');
  nav.dataset.part = 'site-nav';
  // On a narrow window the links are in a menu.
  const menu = document.createElement('details');
  menu.className = 'menu site-menu';
  menu.dataset.part = 'site-nav';
  menu.innerHTML = String(html`<summary class="btn" aria-label="Pages">Pages <svg class="i sm" aria-hidden="true"><use href="#i-chev"/></svg></summary><div class="menu-pop">${site.nav.map((l, i) => html`<a class="menu-row" href="${l.href}" data-site-link="${i}"${inApp(site, l.href) && html` data-nav`}${l.library && html` hidden`}>${l.label}</a>`)}</div>`);
  nav.after(menu);
  menu.addEventListener('click', e => { if ((e.target as Element).closest('a')) menu.open = false; });
  // The links fold into the menu whenever they do not fit beside the brand and the buttons.
  const fit = () => {
    bar.classList.remove('folded');
    if (nav.scrollWidth > nav.clientWidth + 1) bar.classList.add('folded');
  };
  const ro = new ResizeObserver(fit);
  ro.observe(bar);
  // The buttons on the right change width when dev mode adds its toggle.
  const right = bar.querySelector('.right');
  if (right) ro.observe(right);
  document.fonts?.ready.then(fit).catch(() => undefined);
  document.getElementById('data-btn')?.setAttribute('hidden', '');
  holdLibraryLinks(bar);
  resolveLibraryLinks(bar, sqlibApi(sqlib));
  // A link that needs a sqlib library shows once the server is known to have it.
  const gated = site.nav.map((l, i) => [l, i] as const).filter(([l]) => l.library);
  const s = sqlibApi(sqlib);
  if (s) for (const [l, i] of gated) {
    void s.library(l.library!).then(lib => {
      if (lib) for (const a of bar.querySelectorAll<HTMLElement>(`[data-site-link="${i}"]`)) a.hidden = false;
      fit();
    }).catch(() => undefined);
  }
}

/** A name a page gives itself, such as a query's, for the window title while its path is current. */
let named: { path: string; text: string } | undefined;

/** Names the current page in the window title, before the site's link and title. */
export function nameSitePage(site: Site, text: string) {
  const path = location.pathname;
  named = { path, text };
  markSiteLink(site, currentPath().replace(/\/+$/, '') || '/');
}

/** Marks the current link in the site's bar. */
export function markSiteLink(site: Site, path: string) {
  const i = currentLink(site, path);
  for (const a of document.querySelectorAll<HTMLAnchorElement>('.topbar [data-site-link]')) {
    if (Number(a.dataset.siteLink) === i) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const label = i >= 0 ? site.nav[i].label : undefined;
  const own = named?.path === location.pathname ? `${named.text} · ` : '';
  document.title = own + (label && path !== '/' ? `${label} · ${site.title}` : site.title);
}

const pageCache = new Map<string, Promise<string>>();

/** Draws a site route. `alive` is false once the visitor has moved to another page. */
export async function showSiteRoute(el: HTMLElement, site: Site, sqlib: string | undefined, route: SiteRoute, alive: () => boolean) {
  const s = sqlibApi(sqlib);
  if (route.kind === 'page') {
    let p = pageCache.get(route.file);
    if (!p) {
      p = fetch(route.file, { cache: 'no-cache' }).then(r => (r.ok ? r.text() : Promise.reject(new Error(`${r.status}`))));
      pageCache.set(route.file, p);
      p.catch(() => pageCache.delete(route.file));
    }
    let text: string;
    try { text = await p; } catch { if (alive()) showNotFound(el); return; }
    if (!alive()) return;
    // The deployment's own page, from beside the build: trusted as the build is.
    el.innerHTML = `<div class="doc site-doc site-page">${text}</div>`;
    holdLibraryLinks(el);
    resolveLibraryLinks(el, s);
    for (const a of el.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')) {
      if (inApp(site, a.getAttribute('href')!)) a.dataset.nav = '';
      a.setAttribute('href', siteHref(a.getAttribute('href')!));
    }
    // A link to a library that the server does not have is left out with its row.
    if (s) for (const row of el.querySelectorAll<HTMLElement>('[data-library]')) {
      row.hidden = true;
      void s.library(row.dataset.library!).then(lib => { row.hidden = !lib; }).catch(() => undefined);
    }
    return;
  }
  if (route.kind === 'queries' && s) return showQueryList(el, s, site.libraries, alive, site.sqlibUi);
  if (route.kind === 'query' && s) return showQueryPage(el, s, route.slug, route.name, alive, n => nameSitePage(site, n), site.libraries.find(l => l.slug === route.slug)?.label, site.sqlibUi);
  if (route.kind === 'tools' && s) {
    const t = site.tools[route.index];
    return t.form === 'text-index' ? showIndexForm(el, s, t, alive) : showToolPage(el, s, t, alive);
  }
  showNotFound(el);
}

/** A not-found page for a path no part of the app draws. */
export { showNotFound };

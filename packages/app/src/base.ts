/**
 * The path the app is served under, for a deployment beside other sites on one host, such as
 * `/wrybill/`. Vite's `base` option sets it at build time (`vite build --base /wrybill/`), and it
 * reaches the code as `import.meta.env.BASE_URL`. Served from the site root, it is `/` and these
 * functions change nothing.
 *
 * The rest of the app writes its own paths from the site root (`/search`, `/open`). These
 * functions translate between those app paths and the paths in the address bar.
 */

/** The base without its trailing slash: '' at the site root, else such as '/wrybill'. */
export const BASE = baseOf(import.meta.env.BASE_URL);

/**
 * The localStorage key for site data (views, recents, edited configurations, the open source),
 * scoped to this deployment's base path. Browsers share localStorage across one origin, so two
 * wrybill sites such as `/wrybill/` and `/jena-lucene-demo/` on one host would otherwise read
 * and overwrite each other's state. At the site root the key is unchanged, so a root site keeps
 * the state it stored before. Preferences (theme, palette, page size) are not scoped: a change
 * on one site applies to the others.
 */
export function siteKey(key: string, base = BASE): string {
  return base ? `${base}:${key}` : key;
}

export function baseOf(baseUrl: string | undefined): string {
  const b = (baseUrl ?? '/').replace(/\/+$/, '');
  return b === '.' ? '' : b;
}

/** The app path for an address-bar path: `/wrybill/search` becomes `/search`. */
export function appPath(pathname: string, base = BASE): string {
  if (!base) return pathname;
  if (pathname === base) return '/';
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : pathname;
}

/**
 * The address-bar path for an app path: `/search` becomes `/wrybill/search`. A path already under
 * the base, a relative path and a full URL are returned as they are.
 */
export function siteHref(path: string, base = BASE): string {
  if (!base || !path.startsWith('/') || path.startsWith('//')) return path;
  if (path === base || path.startsWith(`${base}/`) || path.startsWith(`${base}?`) || path.startsWith(`${base}#`)) return path;
  return `${base}${path}`;
}

/** The current app path, without the base. */
export const currentPath = () => appPath(location.pathname);

/**
 * Keeps the links under `root` pointing under the base. Pages write `href="/search"`; the click
 * handler in main.ts navigates in place, and this makes the same link right when it is opened in
 * a new tab, copied, or followed without the handler.
 */
export function keepLinksUnderBase(root: ParentNode & Node, base = BASE) {
  if (!base) return;
  const fix = (scope: ParentNode) => {
    for (const a of scope.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')) {
      const href = a.getAttribute('href')!;
      const fixed = siteHref(href, base);
      if (fixed !== href) a.setAttribute('href', fixed);
    }
  };
  fix(root);
  new MutationObserver(records => {
    for (const r of records) {
      if (r.type === 'attributes' && r.target instanceof HTMLAnchorElement) {
        const href = r.target.getAttribute('href');
        if (href) { const fixed = siteHref(href, base); if (fixed !== href) r.target.setAttribute('href', fixed); }
      }
      for (const n of r.addedNodes) {
        if (n instanceof HTMLAnchorElement && n.parentNode) fix(n.parentNode);
        else if (n instanceof Element) fix(n);
      }
    }
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['href'] });
}

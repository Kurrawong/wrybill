import { html, type SafeHtml } from '@wrybill/render';
import { currentPath, siteHref } from './base.ts';

/**
 * Dev mode: requirement marks on the screen, and a page of the requirements they serve.
 *
 * The server is in dev mode when it serves `dev/requirements.json` beside index.html; a server
 * that is not answers 404 for it, and for every `/dev/` path. The file is a copy of the project's
 * requirements, written by the deployment from its project record, never by hand:
 *
 * ```json
 * {
 *   "written": "2026-11-19T02:00:00Z", "project": "…",
 *   "requirements": [{ "slug": "…", "title": "…", "state": "…", "description": "…", "metWhen": "…", "checks": ["…"], "surface": "…" }],
 *   "marks": [{ "part": "query-page", "req": ["…"], "path": "/queries/x/y" }, { "req": ["…"], "path": "/" }]
 * }
 * ```
 *
 * A screen part carries `data-req="slug …"` itself, as a deployment's own pages do, or a
 * `data-part` name that a mark with that `part` gives slugs to, as the app's components do.
 * `path` is a page that shows the part, for the requirement page's links back. With the marks
 * shown, each marked part has a chip per requirement, named by the requirement's title, that
 * opens its entry on `/dev/requirements`. An entry links to each page that carries its mark, at
 * `<path>#req=<slug>`, which scrolls to the first marked part and outlines it, or at
 * `<path>#req=<slug>&part=<part>` for the part with that `data-part`.
 */

export interface Requirement {
  slug: string;
  title: string;
  state?: string;
  description?: string;
  metWhen?: string;
  checks?: string[];
  surface?: string;
}

export interface Mark { part?: string; req: string[]; path: string }

export interface DevData {
  written?: string;
  project?: string;
  requirements: Requirement[];
  marks: Mark[];
}

export const DEV_PAGE = '/dev/requirements';
const DEV_FILE = 'dev/requirements.json';
const SHOW_KEY = 'wrybill.dev.marks';

let data: DevData | undefined;
export const devData = () => data;

/** Reads the requirements copy when the server is in dev mode, and turns on the marks. */
export async function loadDev(base = import.meta.env.BASE_URL): Promise<DevData | undefined> {
  const url = new URL(`${base.replace(/\/*$/, '/')}${DEV_FILE}`, location.href).href;
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return undefined;
    data = parseDev(await res.json());
  } catch {
    return undefined;
  }
  startMarks();
  return data;
}

export function parseDev(j: unknown): DevData {
  const o = (j ?? {}) as Partial<DevData>;
  const requirements = Array.isArray(o.requirements) ? o.requirements.filter(r => r && typeof r.slug === 'string' && typeof r.title === 'string') : [];
  const marks = Array.isArray(o.marks) ? o.marks.filter(m => m && Array.isArray(m.req) && typeof m.path === 'string') : [];
  return { written: o.written, project: o.project, requirements, marks };
}

/** The slugs a `data-part` name gives, from the marks. */
export function slugsForPart(d: DevData, part: string): string[] {
  return [...new Set(d.marks.filter(m => m.part === part).flatMap(m => m.req))];
}

/** A Back link goes only to a path of this site. */
export const safeBack = (from: string | null): string | undefined => (from && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/dev/') ? from : undefined);

const showing = () => { try { return sessionStorage.getItem(SHOW_KEY) === '1'; } catch { return false; } };

function startMarks() {
  const d = data!;
  const title = new Map(d.requirements.map(r => [r.slug, r.title]));
  const right = document.querySelector('.topbar .right');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'btn sm dev-toggle';
  toggle.textContent = 'Marks';
  right?.prepend(toggle);
  const set = (on: boolean) => {
    toggle.setAttribute('aria-pressed', String(on));
    document.body.classList.toggle('show-marks', on);
    try { sessionStorage.setItem(SHOW_KEY, on ? '1' : '0'); } catch { /* kept for this page only */ }
    apply();
  };
  toggle.addEventListener('click', () => set(!document.body.classList.contains('show-marks')));

  // Marks the app's parts. The chips sit in a fixed layer over the page, each at the top left
  // of its part, so showing them moves nothing on the page.
  const layer = document.createElement('div');
  layer.className = 'req-layer';
  document.body.append(layer);
  const mark = () => {
    for (const el of document.querySelectorAll<HTMLElement>('[data-part]')) {
      const slugs = slugsForPart(d, el.dataset.part!);
      // The element's own marks, as first seen, before any from its part, which can change.
      el.dataset.reqOwn ??= el.dataset.req ?? '';
      const own = el.dataset.reqOwn.split(/\s+/).filter(Boolean);
      const all = [...new Set([...own, ...slugs])];
      if (all.join(' ') !== (el.dataset.req ?? '')) { if (all.length) el.dataset.req = all.join(' '); else delete el.dataset.req; }
    }
  };
  let frame = 0;
  const place = () => {
    frame = 0;
    const on = document.body.classList.contains('show-marks');
    if (!on) { layer.replaceChildren(); return; }
    const from = currentPath() + location.search;
    const parts = [...document.querySelectorAll<HTMLElement>('[data-req]')].filter(el => el.offsetParent !== null || getComputedStyle(el).position === 'fixed');
    const html_ = parts.map(el => {
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight || r.width === 0) return '';
      // Above the part where there is room; below a part at the top of the window, such as the nav.
      const top = r.top >= 20 ? r.top - 18 : Math.max(0, r.bottom + 2), left = Math.max(0, r.left);
      return String(html`<span class="req-chips" style="${`top:${top}px;left:${left}px;max-width:${Math.max(120, Math.min(r.width, innerWidth - left))}px`}">${el.dataset.req!.split(/\s+/).filter(Boolean).map(slug => {
        const t = title.get(slug) ?? slug;
        return html`<a class="req-chip" href="${siteHref(`${DEV_PAGE}?from=${encodeURIComponent(from)}#${slug}`)}" data-nav title="${t}" aria-label="${t}">${t}</a>`;
      })}</span>`);
    }).join('');
    if (layer.innerHTML === html_) return;
    layer.innerHTML = html_;
    // A chip that would cover an earlier one moves down below it.
    const placed: DOMRect[] = [];
    for (const c of layer.querySelectorAll<HTMLElement>('.req-chips')) {
      let r = c.getBoundingClientRect();
      for (const p of placed) {
        if (r.left < p.right && p.left < r.right && r.top < p.bottom && p.top < r.bottom) {
          c.style.top = `${p.bottom + 2}px`;
          r = c.getBoundingClientRect();
        }
      }
      placed.push(r);
    }
  };
  const apply = () => {
    mark();
    if (!frame) frame = requestAnimationFrame(place);
  };
  addEventListener('scroll', apply, { capture: true, passive: true });
  addEventListener('resize', apply);
  // The layer's own changes are not page changes.
  new MutationObserver(records => { if (records.some(r => !layer.contains(r.target))) apply(); }).observe(document.body, { subtree: true, childList: true });
  set(showing());
}

let seek = 0;

/** After each route: scrolls to and outlines the part that `#req=<slug>` names, once it is drawn. */
export function devRouted() {
  const m = /^#req=([^&]+)(?:&part=([^&]+))?$/.exec(location.hash);
  const n = ++seek;
  document.querySelector('.req-target')?.classList.remove('req-target');
  if (!m) return;
  const slug = decodeURIComponent(m[1]);
  const part = m[2] && decodeURIComponent(m[2]);
  const started = Date.now();
  const find = () => {
    if (n !== seek) return;
    const el = [...document.querySelectorAll<HTMLElement>('[data-req]')].find(e => e.dataset.req!.split(/\s+/).includes(slug) && (!part || e.dataset.part === part) && e.offsetParent !== null);
    if (el) { el.classList.add('req-target'); el.scrollIntoView({ block: 'center' }); return; }
    if (Date.now() - started < 5000) setTimeout(find, 100);
  };
  find();
}

const when = (iso?: string) => {
  if (!iso) return '';
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : t.toLocaleString();
};

/** Text with its `backticked` spans as code, the one mark-up the project record uses. */
export const withCode = (text: string): SafeHtml => html`${text.split('`').map((part, i) => (i % 2 ? html`<code>${part}</code>` : part))}`;

export function showDevPage(el: HTMLElement) {
  const d = data!;
  const back = safeBack(new URLSearchParams(location.search).get('from'));
  const marked = (slug: string) => {
    const seen = new Set<string>();
    return d.marks.filter(m => m.req.includes(slug)).filter(m => { const k = m.path + (m.part ?? ''); if (seen.has(k)) return false; seen.add(k); return true; });
  };
  el.innerHTML = String(html`<div class="doc site-doc dev-page" data-part="dev-requirements">
    <header class="doc-head">
      ${back && html`<a class="eyebrow" href="${siteHref(back)}" data-nav>Back</a>`}
      <h1>Requirements</h1>
      <div class="meta">${d.project ?? ''}${d.written && ` · written ${when(d.written)}`}</div>
    </header>
    ${d.requirements.map(r => {
      const marks = marked(r.slug);
      return html`<article class="req-entry" id="${r.slug}" tabindex="-1" aria-labelledby="${r.slug}-h">
        <h2 id="${r.slug}-h">${r.title}</h2>
        <div class="meta">${r.slug}${r.state && ` · ${r.state}`}</div>
        ${r.metWhen && html`<p class="prose"><strong>Met when</strong> ${withCode(r.metWhen)}</p>`}
        ${r.description && html`<details><summary>Asked</summary><p class="prose">${withCode(r.description)}</p></details>`}
        <h3 class="section-h">Marked on</h3>
        ${marks.length
          ? html`<ul class="req-marks">${marks.map(m => html`<li><a href="${siteHref(`${m.path}#req=${r.slug}${m.part ? `&part=${m.part}` : ''}`)}" data-nav class="mono">${m.path}</a>${m.part && html` <span class="muted">${m.part}</span>`}</li>`)}</ul>`
          : html`<p class="muted">${r.surface ?? 'No screen'}</p>`}
        ${r.checks?.length && html`<h3 class="section-h">Checks</h3><ul>${r.checks.map(c => html`<li class="mono">${c}</li>`)}</ul>`}
      </article>`;
    })}
  </div>`);
  const target = location.hash.slice(1) && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (target) { target.scrollIntoView({ block: 'start' }); target.focus({ preventScroll: true }); }
}

/**
 * Page tours: a short walkthrough of a page, one step at a time. Each step points at an element
 * with a spotlight and a card beside it, with Back, Next and End tour. A site lists the steps per
 * page in wrybill.json (`tours`, deployment.ts).
 *
 * A tour starts on a visitor's first visit to its page, and again from the help menu's "Tour of
 * this page". Skip or Done marks it seen in localStorage, under a key that includes a hash of the
 * steps, so a site that changes its tour shows it again. A step whose element is not on the page,
 * or has no size, is passed over. The highlighted element stays usable while its step shows.
 *
 * A step can change the page: `before` on arriving at it, and `do` when the reader presses Next,
 * unless the reader has made that change already (`done`). Tutorials are tours a page starts from
 * its own buttons.
 */
import type { TourAction, TourStep, Tutorial } from './deployment.ts';
import { siteKey } from './base.ts';

export type { TourAction, TourStep, Tutorial };
export type Side = 'left' | 'right' | 'top' | 'bottom' | 'center';
export interface Rect { x: number; y: number; w: number; h: number }

/** Space between the element and the card. */
const GAP = 14;
/** Space kept between the card and the window's edge. */
const MARGIN = 10;
/** Space around the element inside the spotlight. */
const PAD = 6;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** The tour of an app path, if the site has one. */
export function tourFor(tours: Record<string, TourStep[]> | undefined, path: string): TourStep[] | undefined {
  if (!tours) return undefined;
  const p = path.replace(/\/+$/, '') || '/';
  return tours[p]?.length ? tours[p] : undefined;
}

/** The localStorage key that records a tour as seen: its path and a hash of its steps. */
export function tourKey(path: string, steps: TourStep[]): string {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(steps)) { h ^= c.codePointAt(0)!; h = Math.imul(h, 0x01000193) >>> 0; }
  return siteKey(`wrybill:tour:${path}:${h.toString(16)}`);
}

/**
 * Where a card of size bw × bh goes beside `target` in a vw × vh window. A step's own side wins
 * when the card fits there. Otherwise the card opens towards the middle of the window: right of
 * an element on the left half, left of one on the right half, then below, then above. When no
 * side has room, or there is no element, the card is centred.
 */
export function bubblePlacement(target: Rect | null, vw: number, vh: number, bw: number, bh: number, preferred?: TourStep['side']): { x: number; y: number; side: Side } {
  const centre = { x: Math.round((vw - bw) / 2), y: Math.round((vh - bh) / 2), side: 'center' as Side };
  if (!target) return centre;
  const cx = target.x + target.w / 2, cy = target.y + target.h / 2;
  const at = (side: Side) => {
    switch (side) {
      case 'right': return { x: target.x + target.w + GAP, y: clamp(cy - bh / 2, MARGIN, vh - MARGIN - bh), side };
      case 'left': return { x: target.x - GAP - bw, y: clamp(cy - bh / 2, MARGIN, vh - MARGIN - bh), side };
      case 'bottom': return { x: clamp(cx - bw / 2, MARGIN, vw - MARGIN - bw), y: target.y + target.h + GAP, side };
      default: return { x: clamp(cx - bw / 2, MARGIN, vw - MARGIN - bw), y: target.y - GAP - bh, side };
    }
  };
  const fits = (p: { x: number; y: number }) => p.x >= MARGIN && p.x + bw <= vw - MARGIN && p.y >= MARGIN && p.y + bh <= vh - MARGIN;
  const order: Side[] = cx < vw / 2 ? ['right', 'left', 'bottom', 'top'] : ['left', 'right', 'bottom', 'top'];
  if (preferred) order.unshift(preferred);
  for (const side of order) {
    const p = at(side);
    if (fits(p)) return { x: Math.round(p.x), y: Math.round(p.y), side };
  }
  return centre;
}

// ---------- the overlay ----------

/** How long a step waits for its element, which an earlier step's edit may still be drawing, before it is passed over. */
const ELEMENT_WAIT = 4000;

interface Run {
  steps: TourStep[];
  /** The app path whose page runs the steps' edits. */
  path: string;
  key: string;
  i: number;
  dir: 1 | -1;
  /** When the current step began waiting for its element. */
  waiting?: number;
  /** A step's edit is running. */
  doing: boolean;
  /** A step has been drawn. A tour that ends before any is drawn is not recorded as seen. */
  shown: boolean;
  els: { wrap: HTMLElement; shade: HTMLElement; spot: HTMLElement; card: HTMLElement };
  observer: MutationObserver;
}
let run: Run | undefined;
let routeSeq = 0;
/** The page that runs tour steps' edits, by app path. */
const handlers = new Map<string, (a: TourAction) => Promise<void>>();

/** Lets the page at `path` make tour steps' edits (a step's `do`); undefined removes it. */
export function setTourHandler(path: string, h: ((a: TourAction) => Promise<void>) | undefined) {
  const p = path.replace(/\/+$/, '') || '/';
  if (h) handlers.set(p, h); else handlers.delete(p);
}
const handler = () => (run ? handlers.get(run.path.replace(/\/+$/, '') || '/') : undefined);

const seen = (key: string) => { try { return localStorage.getItem(key) === '1'; } catch { return true; } };
/**
 * Forgets that the tour of the page at `path` was seen, so it starts again on that page; main.ts
 * calls it when the page is reloaded.
 */
export function forgetTour(path: string) {
  const prefix = siteKey(`wrybill:tour:${path.replace(/\/+$/, '') || '/'}:`);
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k); } catch { /* storage unavailable */ }
}
const markSeen = (key: string) => { try { localStorage.setItem(key, '1'); } catch { /* storage unavailable: the tour may show again */ } };

function element(selector: string | undefined): Element | null {
  if (!selector) return null;
  try { return document.querySelector(selector); } catch { return null; }
}

/** The element a step points at, when it is on the page with a size. */
function present(step: TourStep): Element | null {
  const el = element(step.target);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? el : null;
}

/** Whether a step's edit shows on the page. */
const isDone = (step: TourStep) => !!step.done && !!element(step.done);

const html = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Looks for a waiting step's element until it is drawn or the wait is over, then draws the step again. */
function poll(step: TourStep) {
  setTimeout(() => {
    if (!run || run.steps[run.i] !== step || run.waiting === undefined) return;
    if (present(step) || performance.now() - run.waiting >= ELEMENT_WAIT) draw(); else poll(step);
  }, 150);
}

function draw() {
  if (!run) return;
  const { steps, els } = run;
  // A tour that edits the page counts every step, since its elements appear as it goes.
  const building = steps.some(s => s.do);
  if (run.i < 0) { run.i = 0; run.dir = 1; }
  if (run.i >= steps.length) return endTour(run.shown);
  const cur = steps[run.i];
  if (cur.target && !present(cur)) {
    run.waiting ??= performance.now();
    // In a tour that edits the page, an earlier edit may still be drawing the element: look again
    // for a while. A step whose own edit draws its element shows centred until then.
    const more = building && performance.now() - run.waiting < ELEMENT_WAIT;
    if (more) poll(cur);
    else if (!cur.do) {
      // Pass over a step whose element is missing, in the direction of travel.
      run.waiting = undefined;
      if (run.dir < 0 && run.i === 0) run.dir = 1;
      run.i += run.dir;
      return draw();
    }
  } else run.waiting = undefined;
  const step = steps[run.i];
  const el = present(step);
  // An element near or past the window's edge comes to the middle, so it and the card beside it are in view.
  if (el) {
    const r = el.getBoundingClientRect();
    const edge = Math.min(120, window.innerHeight / 5);
    if (r.top < edge || r.bottom > window.innerHeight - edge) el.scrollIntoView({ block: r.height > window.innerHeight - 2 * edge ? 'start' : 'center', inline: 'nearest' });
  }
  // A step whose `before` action draws its element counts while the element is still missing.
  const counts = (s: TourStep) => !s.target || !!s.before || !!present(s);
  const shown = building ? steps : steps.filter(counts);
  const n = shown.indexOf(step) + 1;
  const last = run.i === steps.length - 1 || (!building && !steps.slice(run.i + 1).some(counts));
  // Next makes the step's edit when it is not made yet, then goes on.
  const canDo = !!step.do && !!handler() && !isDone(step);
  els.card.innerHTML = `
    <div class="tour-count">${n} / ${shown.length}</div>
    <h2 class="tour-title" id="tour-title">${html(step.title)}</h2>
    ${Array.isArray(step.text) ? `<ul class="tour-text">${step.text.map(t => `<li>${html(t)}</li>`).join('')}</ul>` : `<p class="tour-text">${html(step.text)}</p>`}
    <div class="tour-acts">
      ${step.doc ? `<a class="link tour-doc" href="${html(step.doc)}" target="_blank" rel="noopener">Docs</a>` : ''}
      <button type="button" class="link tour-skip" data-tour="skip">${last ? 'Close' : 'End tour'}</button>
      <span class="spacer"></span>
      ${n > 1 ? '<button type="button" class="btn sm" data-tour="back">Back</button>' : ''}
      <button type="button" class="btn sm primary" data-tour="next"${run.doing ? ' disabled' : ''}>${run.doing ? 'Working…' : last ? 'Done' : 'Next'}</button>
    </div>`;
  place();
  run.shown = true;
  els.card.dataset.edit = canDo ? '1' : '';
  els.card.querySelector<HTMLButtonElement>('[data-tour="next"]')?.focus({ preventScroll: true });
}

/** Moves the spotlight and the card to the current step's element. */
function place() {
  if (!run) return;
  const { els, steps } = run;
  const el = present(steps[run.i]);
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  let rect: Rect | null = null;
  if (el) {
    const r = el.getBoundingClientRect();
    rect = { x: Math.max(0, r.left - PAD), y: Math.max(0, r.top - PAD), w: Math.min(vw, r.width + 2 * PAD), h: Math.min(vh, r.height + 2 * PAD) };
  }
  // The shade dims the window with the element's rectangle cut out, so the element shows and
  // takes clicks; the spot draws a ring round the cut.
  els.shade.style.clipPath = rect ? `path(evenodd, 'M0 0H${vw}V${vh}H0Z M${rect.x} ${rect.y}h${rect.w}v${rect.h}h${-rect.w}Z')` : '';
  els.spot.hidden = !rect;
  if (rect) Object.assign(els.spot.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
  const b = els.card.getBoundingClientRect();
  const p = bubblePlacement(rect, vw, vh, b.width, b.height, steps[run.i].side);
  Object.assign(els.card.style, { left: `${p.x}px`, top: `${p.y}px` });
  els.card.dataset.side = p.side;
}

function onKey(e: KeyboardEvent) {
  if (!run) return;
  if (e.key === 'Escape') { e.preventDefault(); endTour(true); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
}

/** Next: the step's edit when it is not made yet, then the next step. */
function next() {
  if (run?.els.card.dataset.edit) void doStep(); else move(1);
}

function move(dir: 1 | -1) {
  if (!run || run.doing) return;
  run.dir = dir;
  run.i += dir;
  run.waiting = undefined;
  if (dir < 0 && run.i < 0) run.i = 0;
  void arrive();
}

/** Draws the current step, after the page makes the step's `before` edit. */
async function arrive() {
  if (!run) return;
  const step = run.steps[run.i], h = handler();
  if (step?.before && h) {
    run.doing = true;
    try { await h(step.before); } catch (e) { console.warn(`Tour: ${step.before.action}: ${(e as Error).message}`); }
    if (!run) return;
    run.doing = false;
  }
  draw();
}

/** Makes the current step's edit, then goes on to the next step. */
async function doStep() {
  const h = handler();
  if (!run || run.doing || !h) return;
  const step = run.steps[run.i];
  if (!step.do) return;
  run.doing = true;
  draw();
  try { await h(step.do); } catch (e) { console.warn(`Tour: ${step.do.action}: ${(e as Error).message}`); }
  if (!run) return;
  run.doing = false;
  if (run.steps[run.i] === step) move(1);
}

const onResize = () => place();

/**
 * Starts a tour of `steps` on the page at `path`; `key` records it as seen when it ends. The page
 * first makes the `start` edits, such as clearing what a tutorial builds.
 */
export async function startTour(steps: TourStep[], key: string, path = location.pathname, start: TourAction[] = []) {
  endTour(false);
  const h = handlers.get(path.replace(/\/+$/, '') || '/');
  for (const a of start) {
    try { await h?.(a); } catch (e) { console.warn(`Tour: ${a.action}: ${(e as Error).message}`); }
  }
  const wrap = document.createElement('div');
  wrap.className = 'tour';
  const shade = document.createElement('div');
  shade.className = 'tour-shade';
  const spot = document.createElement('div');
  spot.className = 'tour-spot';
  const card = document.createElement('div');
  card.className = 'tour-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'tour-title');
  wrap.append(shade, spot, card);
  document.body.append(wrap);
  card.addEventListener('click', e => {
    const act = (e.target as Element).closest<HTMLElement>('[data-tour]')?.dataset.tour;
    if (act === 'next') next();
    else if (act === 'back') move(-1);
    else if (act === 'skip') endTour(true);
  });
  // The page redraws as the reader or a step edits it: follow the element, and offer Next once a step's edit shows.
  let queued = false;
  const observer = new MutationObserver(muts => {
    if (queued || muts.every(m => wrap.contains(m.target))) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!run || run.doing) return;
      const step = run.steps[run.i];
      if (step.do && card.dataset.edit && isDone(step)) draw(); else place();
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
  run = { steps, path, key, i: 0, dir: 1, doing: false, shown: false, els: { wrap, shade, spot, card }, observer };
  document.addEventListener('keydown', onKey, true);
  addEventListener('resize', onResize);
  addEventListener('scroll', onResize, true);
  void arrive();
}

/** Ends the running tour, if any; `done` records it as seen. */
export function endTour(done: boolean) {
  if (!run) return;
  if (done) markSeen(run.key);
  run.observer.disconnect();
  run.els.wrap.remove();
  run = undefined;
  document.removeEventListener('keydown', onKey, true);
  removeEventListener('resize', onResize);
  removeEventListener('scroll', onResize, true);
}

/**
 * Called after each route change. Shows the help menu's "Tour of this page" when the page has a
 * tour, and starts the tour on a first visit once its first element is drawn. Pages draw after
 * they fetch data, which on a first visit with nothing cached can take many seconds, so it waits
 * up to `wait` ms for one, and starts anyway after that. It watches
 * the page for the element and starts in the same task that draws it, so a first step's `before`
 * edit is made before the browser paints the page without it.
 */
export function tourRouted(tours: Record<string, TourStep[]> | undefined, path: string, wait = 30000) {
  const seq = ++routeSeq;
  endTour(false);
  const steps = tourFor(tours, path);
  const btn = document.getElementById('tour-btn');
  if (btn) {
    btn.hidden = !steps;
    btn.onclick = steps ? () => { btn.closest('details')?.removeAttribute('open'); void startTour(steps, tourKey(path, steps), path); } : null;
  }
  if (!steps) return;
  const key = tourKey(path, steps);
  if (seen(key)) return;
  const first = steps.find(s => s.target);
  let started = false;
  const go = () => {
    if (started) return;
    started = true;
    watch.disconnect();
    clearTimeout(timer);
    if (seq === routeSeq) void startTour(steps, key, path);
  };
  const watch = new MutationObserver(() => {
    if (seq !== routeSeq) { watch.disconnect(); clearTimeout(timer); return; }
    if (first && present(first)) go();
  });
  const timer = setTimeout(go, wait);
  if (!first || present(first)) { go(); return; }
  watch.observe(document.body, { childList: true, subtree: true });
}

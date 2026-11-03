
import type { DesignKind } from '@wrybill/core';

/**
 * Saved designs, kept in this browser's localStorage: scheme views, resource queries and search
 * designs. A saved design is its query plus where it applies; the query, with its settings line,
 * defines what is fetched and shown (see @wrybill/core design.ts).
 */

export interface SavedView {
  id: string;
  name: string;
  /** What the design is for. Absent on views saved before resource and search designs existed: a scheme view. */
  kind?: DesignKind;
  /** The key of the source the view reads (see runner.ts): an endpoint URL, `sqlib:`, or `page:` or `url:` for Turtle in the page. */
  endpoint: string;
  /** The scheme a scheme view is for; '' for a resource or search design, which applies to the whole source. */
  scheme: string;
  /** The scheme's label when the view was saved, for listing views without contacting the endpoint. */
  schemeLabel?: string;
  query: string;
  saved: string;
  /** The sqlib query the view was saved as, when it has been. */
  sqlibQuery?: string;
}

const KEY = 'wrybill:views';

export function loadViews(): SavedView[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

function store(views: SavedView[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(views)); return true; } catch { return false; }
}

/** Saves a new view, or replaces the one with the same id. Returns false when storage is unavailable. */
export function saveView(view: Omit<SavedView, 'id' | 'saved'> & { id?: string }): SavedView | undefined {
  const views = loadViews();
  const saved: SavedView = { ...view, id: view.id ?? crypto.randomUUID(), saved: new Date().toISOString() };
  const i = views.findIndex(v => v.id === saved.id);
  if (i >= 0) views[i] = saved; else views.push(saved);
  return store(views) ? saved : undefined;
}

export function deleteView(id: string): void {
  store(loadViews().filter(v => v.id !== id));
}

export interface ViewsFile { wrybill: 'views'; version: 1; views: SavedView[] }

export const exportViews = (views = loadViews()): ViewsFile => ({ wrybill: 'views', version: 1, views });

/**
 * Adds the views in an exported file, replacing saved views with the same id. Returns how many
 * were imported, or throws when the file is not a wrybill views file.
 */
export function importViews(file: unknown): number {
  const f = file as Partial<ViewsFile>;
  if (!f || f.wrybill !== 'views' || f.version !== 1 || !Array.isArray(f.views)) throw new Error('Not a wrybill views file');
  const ok = f.views.filter(v => v && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.endpoint === 'string'
    && typeof v.scheme === 'string' && typeof v.query === 'string');
  const views = loadViews().filter(v => !ok.some(n => n.id === v.id));
  if (!store([...views, ...ok.map(v => ({ ...v, saved: typeof v.saved === 'string' ? v.saved : new Date().toISOString() }))])) throw new Error('Storage unavailable');
  return ok.length;
}

export const kindOfView = (v: SavedView): DesignKind => v.kind ?? 'scheme';

export const viewsFor = (endpoint: string, scheme: string) =>
  loadViews().filter(v => kindOfView(v) === 'scheme' && v.endpoint === endpoint && v.scheme === scheme).sort((a, b) => a.name.localeCompare(b.name));

/** Saved resource or search designs for a source. */
export const designsFor = (endpoint: string, kind: Exclude<DesignKind, 'scheme'>) =>
  loadViews().filter(v => kindOfView(v) === kind && v.endpoint === endpoint).sort((a, b) => a.name.localeCompare(b.name));

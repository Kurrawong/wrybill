
import { readViewSettings, type DesignKind } from '@wrybill/core';
import { siteKey } from './base.ts';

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
  /** The page the view was first saved from: canvas, browse, list, resource, search or form. Absent on older views. */
  createdIn?: ViewPage;
}

export type ViewPage = 'canvas' | 'browse' | 'list' | 'resource' | 'search' | 'form';

/** The pages each kind of view draws, in the order the Views page lists them. */
export const PAGES_OF_KIND: Record<DesignKind, ViewPage[]> = {
  scheme: ['canvas', 'browse', 'list'], resource: ['resource'], search: ['search'], form: ['form'],
};

/** The page a view was saved from; for a view saved before this was recorded, the first page of its kind. */
export const createdIn = (v: SavedView): ViewPage => v.createdIn ?? PAGES_OF_KIND[kindOfView(v)][0];

const KEY = siteKey('wrybill:views');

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
  const i = views.findIndex(v => v.id === view.id);
  // A new version of a view keeps the page it was first saved from.
  const saved: SavedView = { ...view, createdIn: (i >= 0 ? views[i].createdIn : undefined) ?? view.createdIn, id: view.id ?? crypto.randomUUID(), saved: new Date().toISOString() };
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

/** Which resources a scheme-kind view is about: a scheme's concepts or a class's instances. */
export const membersOf = (v: SavedView): 'scheme' | 'type' => readViewSettings(v.query)?.members ?? 'scheme';

/**
 * The saved views that can draw a scheme or a class, from any source: scheme views for a scheme,
 * class views for a class. The query takes the scheme or class as its ?scheme or ?class parameter,
 * so a view saved for one applies to any other. Views saved for this one come first.
 */
export function viewsFor(item: { kind: 'scheme' | 'class'; iri: string }): SavedView[] {
  const members = item.kind === 'class' ? 'type' : 'scheme';
  const own = (v: SavedView) => (v.scheme === item.iri ? 0 : 1);
  return loadViews().filter(v => kindOfView(v) === 'scheme' && membersOf(v) === members)
    .sort((a, b) => own(a) - own(b) || a.name.localeCompare(b.name));
}

/** Saved resource or search designs, from any source. */
export const designsFor = (kind: Exclude<DesignKind, 'scheme'>) =>
  loadViews().filter(v => kindOfView(v) === kind).sort((a, b) => a.name.localeCompare(b.name));

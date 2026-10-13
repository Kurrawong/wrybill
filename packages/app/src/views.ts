import { buildViewQuery, type Field, type Role } from '@wrybill/core';

/**
 * Saved views, kept in this browser's localStorage. A saved view is its query plus where it
 * applies; the query alone defines what is fetched and shown (see @wrybill/core view.ts).
 */

export interface SavedView {
  id: string;
  name: string;
  endpoint: string;
  scheme: string;
  /** The scheme's label when the view was saved, for listing views without contacting the endpoint. */
  schemeLabel?: string;
  query: string;
  saved: string;
}

const KEY = 'wrybill:views';

/**
 * A view saved before views were SELECT queries carries its settings as JSON in a
 * `# wrybill-view` comment on a CONSTRUCT query; it is rebuilt as a SELECT from those settings.
 */
function upgrade(v: SavedView): SavedView {
  const m = v.query.match(/^# wrybill-view (\{.*\})$/m);
  if (!m) return v;
  try {
    const old = JSON.parse(m[1]) as { roles?: Record<string, Role>; required?: string[] };
    const fields: Field[] = Object.entries(old.roles ?? {}).filter(([, r]) => r !== 'ignore')
      .map(([p, r]) => ({ path: [p], role: r as Field['role'], ...(old.required?.includes(p) ? { required: true } : {}) }));
    return { ...v, query: buildViewQuery({ fields }) };
  } catch { return v; }
}

export function loadViews(): SavedView[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.map(upgrade) : [];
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

export const viewsFor = (endpoint: string, scheme: string) =>
  loadViews().filter(v => v.endpoint === endpoint && v.scheme === scheme).sort((a, b) => a.name.localeCompare(b.name));

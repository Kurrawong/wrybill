/**
 * Saved views, kept in this browser's localStorage. A saved view is its query plus where it
 * applies; the query alone defines what is fetched and shown (see @wrybill/core view.ts).
 */

export interface SavedView {
  id: string;
  name: string;
  endpoint: string;
  scheme: string;
  query: string;
  saved: string;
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

export const viewsFor = (endpoint: string, scheme: string) =>
  loadViews().filter(v => v.endpoint === endpoint && v.scheme === scheme).sort((a, b) => a.name.localeCompare(b.name));

/**
 * Recently opened data, kept in this browser. An entry names a source the Open screen can load
 * again: a bundled example, a URL, an endpoint and scheme, or Turtle that was pasted or opened
 * from a file. Pasted text is kept with the entry when it is small enough.
 */

export type RecentKind = 'example' | 'text' | 'url' | 'endpoint';

export interface Recent {
  kind: RecentKind;
  /** The example id, the URL, or the endpoint. */
  ref: string;
  /** For an endpoint, the scheme opened. */
  scheme?: string;
  label: string;
  /** A short line: "49 concepts" or "19 classes". */
  note: string;
  /** Pasted or opened Turtle, when under TEXT_LIMIT. */
  text?: string;
  at: string;
}

const KEY = 'wrybill:recent';
const LIMIT = 8;
const TEXT_LIMIT = 400_000;

export function loadRecent(): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

const same = (a: Recent, b: Recent) => a.kind === b.kind && a.ref === b.ref && (a.scheme ?? '') === (b.scheme ?? '');

export function noteRecent(entry: Omit<Recent, 'at'>): void {
  const e: Recent = { ...entry, at: new Date().toISOString() };
  if (e.text && e.text.length > TEXT_LIMIT) delete e.text;
  const list = [e, ...loadRecent().filter(r => !same(r, e))].slice(0, LIMIT);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage unavailable or full */ }
}

export function forgetRecent(entry: Recent): void {
  try { localStorage.setItem(KEY, JSON.stringify(loadRecent().filter(r => !same(r, entry)))); } catch { /* storage unavailable */ }
}

/** "today", "yesterday", "3 days ago", or the date. */
export function whenText(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 14 ? `${days} days ago` : new Date(iso).toLocaleDateString();
}

/**
 * Designed queries: SPARQL that wrybill writes from settings chosen in a designer, never typed.
 *
 * The settings travel with the text, as one comment line at the top: `# wrybill-design: {json}`.
 * They are the source; the rest of the text is what `generate` makes of them. A query read back
 * is pristine when generating from its settings gives its text again, and only a pristine query
 * opens in a designer. A query changed by hand, in a sqlib library for example, still runs, but
 * the designer will not open it, so settings and text cannot drift apart.
 *
 * Every value a designed query needs at run time (the scheme, the resource, the search text, a
 * page size) is a sqlib parameter, as in the named queries. Only what the designer chose, such as
 * a list of properties or a weight, is written into the text, and it changes only when the design
 * is saved again.
 */

export type DesignKind = 'scheme' | 'resource' | 'search' | 'form';

const MARK = '# wrybill-design: ';

/**
 * The text with its settings as the first line. `v` is the settings version: 1 unless the
 * settings use something an earlier wrybill cannot read (a view's paths and focus pattern are 2).
 */
export function withDesign(kind: DesignKind, settings: unknown, text: string, v: 1 | 2 = 1): string {
  return `${MARK}${JSON.stringify({ kind, v, settings })}\n${text}`;
}

/** The settings a designed query carries, or undefined when it carries none or they cannot be read. */
export function readDesign<T>(query: string, kind: DesignKind): T | undefined {
  const line = query.split('\n', 1)[0];
  if (!line.startsWith(MARK)) return undefined;
  try {
    const d = JSON.parse(line.slice(MARK.length)) as { kind?: string; v?: number; settings?: T };
    return d.kind === kind && (d.v === 1 || d.v === 2) ? d.settings : undefined;
  } catch { return undefined; }
}

/** Whether `query` is exactly what `generate` makes of the settings it carries. */
export function isPristine<T>(query: string, kind: DesignKind, generate: (settings: T) => string): boolean {
  const s = readDesign<T>(query, kind);
  return s !== undefined && generate(s) === query;
}

/** An IRI written into query text. Throws on characters a SPARQL IRIREF cannot hold. */
export function iriText(s: string): string {
  if (/[\s<>"{}|^`\\]/.test(s)) throw new Error(`Not a usable IRI: ${s}`);
  return `<${s}>`;
}

/**
 * A number written into query text as an xsd:double (`0.6E0`), rounded to four decimals.
 * Scores are doubles: xsd:decimal division can fail in a store with fixed decimal precision,
 * and doubles are what a score needs.
 */
export function numText(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Not a usable number: ${n}`);
  const r = Math.round(n * 10_000) / 10_000;
  return `${Number.isInteger(r) ? `${r}.0` : String(r)}E0`;
}

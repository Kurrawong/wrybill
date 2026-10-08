/**
 * Parameter substitution following sqlib's conventions, so the same query text runs here against
 * any SPARQL endpoint and, unchanged, as a stored query in sqlib.
 *
 * - A table parameter is a `VALUES` clause whose only row is all `UNDEF`, such as
 *   `VALUES ?scheme { UNDEF }` or `VALUES (?a ?b) { (UNDEF UNDEF) }`. It is matched to an argument
 *   by its variable names. A parameter with no argument stays all-UNDEF, which constrains nothing.
 * - A named number is `LIMIT 000n` or `OFFSET 000n`; its name is the digits after `000`.
 *   Without a value, the literal in the query is used.
 *
 * sqlib substitutes inside a parsed query; this works on the text, so it is only meant for
 * queries written for it (no parameter-shaped text inside comments or string literals).
 */

export type Term =
  | { type: 'uri'; value: string }
  | { type: 'literal'; value: string; lang?: string; datatype?: string };

/** One table argument: rows of terms keyed by variable name (without `?`). A missing key is UNDEF. */
export interface TableArgument {
  vars: string[];
  rows: Record<string, Term | undefined>[];
}

export interface Parameters {
  tables?: TableArgument[];
  limits?: Record<string, number>;
  offsets?: Record<string, number>;
}

const VALUES_SLOT = /VALUES\s+(\?\w+|\(\s*(?:\?\w+\s*)+\))\s*\{\s*(UNDEF|\(\s*(?:UNDEF\s*)+\))\s*\}/gi;

export function termToSparql(t: Term | undefined): string {
  if (!t) return 'UNDEF';
  if (t.type === 'uri') {
    if (/[\s<>"{}|^`\\]/.test(t.value)) throw new Error(`Not a usable IRI: ${t.value}`);
    return `<${t.value}>`;
  }
  const s = '"' + t.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r') + '"';
  if (t.lang) return `${s}@${t.lang}`;
  if (t.datatype) return `${s}^^<${t.datatype}>`;
  return s;
}

const iri = (value: string): Term => ({ type: 'uri', value });
const lit = (value: string): Term => ({ type: 'literal', value });

/** Shorthand for a one-variable table argument. */
export const table = (name: string, values: (string | Term)[], kind: 'uri' | 'literal' = 'uri'): TableArgument => ({
  vars: [name],
  rows: values.map(v => ({ [name]: typeof v === 'string' ? (kind === 'uri' ? iri(v) : lit(v)) : v })),
});

export function substitute(query: string, params: Parameters = {}): string {
  const tables = params.tables ?? [];
  let q = query.replace(VALUES_SLOT, (whole, head: string) => {
    const vars = head.replace(/[()]/g, ' ').trim().split(/\s+/).map(v => v.slice(1));
    const arg = tables.find(a => a.vars.length === vars.length && vars.every(v => a.vars.includes(v)));
    if (!arg) return whole;
    const single = !head.startsWith('(');
    const rows = arg.rows.map(r => {
      const cells = vars.map(v => termToSparql(r[v]));
      return single ? cells[0] : `(${cells.join(' ')})`;
    });
    return `VALUES ${head} { ${rows.join(' ')} }`;
  });
  const num = (kind: 'LIMIT' | 'OFFSET', values: Record<string, number> = {}) =>
    (q = q.replace(new RegExp(`\\b${kind}\\s+000(\\d+)\\b`, 'gi'), (whole, name: string) => {
      const v = values[name];
      if (v === undefined) return `${kind} ${Number(name)}`;
      if (!Number.isInteger(v) || v < 0) throw new Error(`${kind} ${name} must be a non-negative integer`);
      return `${kind} ${v}`;
    }));
  num('LIMIT', params.limits);
  num('OFFSET', params.offsets);
  return q;
}

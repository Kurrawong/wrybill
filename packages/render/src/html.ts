/**
 * HTML built from tagged templates, escaped by default.
 *
 * Every value interpolated into `html` is escaped, so text from a SPARQL endpoint or a Turtle
 * file cannot add markup or attributes. Markup is added only through another `html` template
 * or, deliberately, through `unsafe`. The result is a plain string, so the same render
 * function produces a page in the browser and in Node.
 */

const SAFE = Symbol('wrybill.safeHtml');

export interface SafeHtml {
  readonly [SAFE]: true;
  readonly value: string;
  toString(): string;
}

const safe = (value: string): SafeHtml => ({ [SAFE]: true, value, toString: () => value });

export const isSafeHtml = (v: unknown): v is SafeHtml => typeof v === 'object' && v !== null && SAFE in v;

/** Escapes text for use in element content and in double-quoted attribute values. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

type Value = SafeHtml | string | number | boolean | null | undefined | Value[];

function render(v: Value): string {
  if (v === null || v === undefined || v === false) return '';
  if (Array.isArray(v)) return v.map(render).join('');
  if (isSafeHtml(v)) return v.value;
  return escapeHtml(String(v));
}

/**
 * `html\`<a href="${iri}">${label}</a>\`` escapes `iri` and `label`. Arrays are joined; null,
 * undefined and false render nothing, so `${cond && html\`…\`}` works.
 */
export function html(strings: TemplateStringsArray, ...values: Value[]): SafeHtml {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return safe(out);
}

/** Markup that is already trusted, such as an SVG produced by renderSVG. Never pass endpoint data here. */
export const unsafe = (markup: string): SafeHtml => safe(markup);

/**
 * A URL for an href or src attribute. Only http(s), mailto and relative URLs pass; anything
 * else (javascript:, data:, vbscript:) becomes "#", because escaping alone does not stop a
 * javascript: URL from running when clicked.
 */
export function url(u: string): string {
  const t = u.trim();
  if (/^(https?:|mailto:)/i.test(t) || /^[/?#.]/.test(t) || !/^[a-z][a-z0-9+.-]*:/i.test(t)) return t;
  return '#';
}

import { hashTemplateText, type ExportBundle, type ExportedQuery, type ExportedQueryType } from '@sparql-query-lib/runtime';
export { verifyBundleIntegrity, type ExportBundle } from '@sparql-query-lib/runtime';
import { findPageParameters, findSlots } from './params.ts';

/**
 * Builds a sqlib export bundle from wrybill's query texts, for `@sparql-query-lib/runtime`.
 *
 * sqlib's own export (`GET /libraries/:id/export-bundle`) compiles each stored query with a
 * SPARQL parser and records the spans of its parameter slots. This finds the same spans with
 * the patterns in params.ts, which is enough for queries written to those conventions. A bundle
 * exported from a sqlib library holding these queries under the same names can replace this one.
 */
export async function buildBundle(queries: Record<string, string>, library = { id: 'urn:wrybill:queries', name: 'wrybill' }): Promise<ExportBundle> {
  const out: Record<string, ExportedQuery> = {};
  for (const [name, text] of Object.entries(queries)) {
    const slots = findSlots(text);
    const pages = findPageParameters(text);
    out[name] = {
      template: { text, slots, prefixes: prefixesOf(text) },
      queryType: queryTypeOf(text),
      limitParameters: pages.filter(p => p.kind === 'limit').map(p => p.name),
      offsetParameters: pages.filter(p => p.kind === 'offset').map(p => p.name),
      pageParameters: pages,
      inferredInputs: slots.map(s => s.vars),
      textHash: await hashTemplateText(text),
    };
  }
  return { version: 1, library, queries: out };
}

function prefixesOf(text: string): [string, string][] {
  return [...text.matchAll(/^\s*PREFIX\s+([\w-]*):\s*<([^>]*)>/gim)].map(m => [m[1], m[2]]);
}

function queryTypeOf(text: string): ExportedQueryType {
  const body = text.replace(/^\s*(PREFIX\s+[\w-]*:\s*<[^>]*>|BASE\s+<[^>]*>|#.*)\s*$/gim, '');
  const kw = /\b(SELECT|CONSTRUCT|DESCRIBE|ASK)\b/i.exec(body)?.[1].toUpperCase();
  if (!kw) throw new Error('Not a SELECT, CONSTRUCT, DESCRIBE or ASK query');
  return kw as ExportedQueryType;
}

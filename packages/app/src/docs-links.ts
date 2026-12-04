import { html, type SafeHtml } from '@wrybill/render';
import { deployment } from './deployment.ts';

/**
 * Links from controls to documentation. A deployment maps a control's key to a URL in its
 * wrybill.json (`docs`); each mapped control shows a small link icon beside it, and an unmapped
 * one shows nothing. The keys the app uses:
 *
 * | Key | Control |
 * | --- | --- |
 * | `lucene.match` | Matches, on the Jena-Lucene result cards and in the card designer |
 * | `lucene.defaultFields` | The search box's field choice, on the page and in the designer |
 * | `lucene.facet.flat` | A list of terms with counts |
 * | `lucene.facet.range` | A range with a histogram |
 * | `lucene.facet.hierarchy` | A list of terms under their parents |
 * | `lucene.sort` | The sort menu |
 * | `lucene.paging` | The pager |
 * | `lucene.source.distinct`, `lucene.source.ref`, `lucene.source.query`, `lucene.source.schemes` | The designer's value source for a list, by kind; without a URL here, the app's own (value-sources.ts) |
 * | `lucene.refField` | The designer's reference-index field; without a URL here, the app's own |
 * | `lucene.typeahead` | The designer's typeahead field for a lookup; without a URL here, the app's own |
 * | `index.flags` | The index builder's field flags (facetable, sortable, stored and the rest) |
 * | `index.analyzer`, `index.queryAnalyzer`, `index.normalizer` | The index builder's analyzer settings for a field |
 * | `index.overview` | The index builder's introduction: its last point links here as Full documentation |
 * | `lucene.overview` | The Jena-Lucene search page's introduction: its last point links here as Full documentation |
 *
 * A URL of "" leaves the control without a link.
 */

export const DOC_KEYS = ['lucene.match', 'lucene.defaultFields', 'lucene.facet.flat', 'lucene.facet.range', 'lucene.facet.hierarchy', 'lucene.sort', 'lucene.paging', 'index.flags', 'index.analyzer', 'index.queryAnalyzer', 'index.normalizer', 'index.overview', 'lucene.overview'] as const;
export type DocKey = typeof DOC_KEYS[number];

/** The deployment's URL for a control, `fallback` when it maps none, or undefined when it maps "". */
export function docUrl(key: string, fallback?: string, docs = deployment()?.docs): string | undefined {
  const url = docs?.[key];
  return url === '' ? undefined : url ?? fallback;
}

/** The link icon for a control, named for its tooltip and screen readers, or nothing when the deployment maps no URL. */
export function docLink(key: DocKey, name: string, docs = deployment()?.docs): SafeHtml | '' {
  const url = docs?.[key];
  if (!url) return '';
  const label = `${name} docs`;
  return html`<a class="doc-link" href="${url}" target="_blank" rel="noopener" title="${label}" aria-label="${label}" data-doc="${key}"><svg class="i sm" aria-hidden="true"><use href="#i-doc"/></svg></a>`;
}

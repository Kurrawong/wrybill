import { html, type SafeHtml } from '@wrybill/render';

/** A facet value's count as a bar, its length relative to the largest count in the facet (app.css .facet-bar). */
export const countBar = (n: number, most: number): SafeHtml =>
  html`<span class="facet-bar" aria-hidden="true"><i style="${`width:${Math.round((n / Math.max(1, most)) * 100)}%`}"></i></span>`;

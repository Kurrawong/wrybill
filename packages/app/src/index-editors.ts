import { html } from '@wrybill/render';
import { docLink } from './docs-links.ts';
import { FIELD_FLAGS, FIELD_TYPES, IDX, compactIri, expandIri, type Field } from './index-definition.ts';

/**
 * Editors shared by the Index configuration pages: the index-config form (index-form.ts), which
 * runs the library's tools on a sqlib server, and the index builder (index-builder.ts), which runs
 * them in the page. Each editor is HTML for a form; the page that shows it reads the form back
 * with the matching `read…` function and runs `put-field` its own way.
 */

export interface FieldEditorOptions {
  /** Values for a new field, by put-field parameter, such as a library example's arguments. */
  example?: Record<string, string[]>;
  /** How IRIs are shown. */
  compact?: (iri: string) => string;
  /** The class of an analyzer node; `Field.analyzer` and the like hold the node. */
  analyzerClass?: (node: string) => string | undefined;
  /** The submit button's tooltip. */
  tip?: string;
  /** The submit button's label. Default: Save field for a field, else Add field. */
  submit?: string;
  /** Offers Cancel on a new field too. */
  cancel?: boolean;
  /** For a new field: fields that already exist, any of which the editor can choose instead. */
  existing?: { iri: string; name: string; type: string }[];
  /** The existing field chosen at first. */
  chosen?: string;
  /** More starts open unless false. */
  moreOpen?: boolean;
}

/** The flags most fields set; the others (stored, indexed, multi-valued, literal metadata) are defaults or inferred, and sit under More. */
const MAIN_FLAGS = ['facetable', 'sortable', 'defaultSearch'];

/** The field editor: name, type, the main idx: flags, and under More the other flags, the field's IRI and analyzers. */
export function fieldEditor(f: Field | undefined, o: FieldEditorOptions = {}) {
  const ex = o.example ?? {};
  const first = (k: string) => ex[k]?.[0] ?? '';
  const c = o.compact ?? ((iri: string) => compactIri(iri));
  const analyzer = (node: string | undefined) => (node ? c(o.analyzerClass?.(node) ?? node) : '');
  const flag = ([k, l, dflt]: [string, string, boolean]) => {
    const on = f ? f.flags[k] ?? dflt : (ex[k]?.[0] ? ex[k][0] === 'true' : dflt);
    return html`<label class="ix-check" title="${`idx:${k}`}"><input type="checkbox" name="${k}"${on && html` checked`}> ${l}</label>`;
  };
  return html`
    <form class="ix-form" data-form="field" novalidate>
      ${!f && !!o.existing?.length && html`<label class="ix-f"><span>Field</span><select name="existingField">
        <option value="">New field</option>
        ${o.existing.map(e => html`<option value="${e.iri}"${e.iri === o.chosen && html` selected`}>${e.name} · ${e.type}</option>`)}
      </select></label>`}
      <div class="ix-new"${!f && !!o.chosen && html` hidden`}>
      <div class="ix-row">
        <label class="ix-f"><span>Name</span><input name="fieldName" value="${f?.name ?? first('fieldName')}" required autocomplete="off" spellcheck="false"></label>
        <label class="ix-f"><span>Type</span><select name="fieldType">${FIELD_TYPES.map(([k, l]) => html`<option value="${k}"${(f?.type ?? (first('fieldType').replace(IDX, '') || 'TextField')) === k && html` selected`}>${l}</option>`)}</select></label>
      </div>
      <div class="ix-flags">${FIELD_FLAGS.filter(([k]) => MAIN_FLAGS.includes(k)).map(flag)}${docLink('index.flags', 'Field properties')}</div>
      <details class="ix-more"${o.moreOpen !== false && html` open`}><summary>More</summary>
        <div class="ix-flags">${FIELD_FLAGS.filter(([k]) => !MAIN_FLAGS.includes(k)).map(flag)}${docLink('index.flags', 'Field properties')}</div>
        <label class="ix-f"><span title="The field's IRI. Empty: field: and the name">IRI</span><input name="field" value="${f?.iri ?? ''}" placeholder="field:name" autocomplete="off" spellcheck="false"></label>
        <label class="ix-f"><span title="idx:analyzer">Analyzer${docLink('index.analyzer', 'Analyzers')}</span><input name="analyzer" value="${analyzer(f?.analyzer)}" autocomplete="off" spellcheck="false"></label>
        <label class="ix-f"><span title="idx:queryAnalyzer">Query analyzer${docLink('index.queryAnalyzer', 'Query analyzer')}</span><input name="queryAnalyzer" value="${analyzer(f?.queryAnalyzer)}" autocomplete="off" spellcheck="false"></label>
        <label class="ix-f"><span title="idx:normalizer">Normalizer${docLink('index.normalizer', 'Normalizer')}</span><input name="normalizer" value="${analyzer(f?.normalizer)}" autocomplete="off" spellcheck="false"></label>
      </details>
      </div>
      <div class="ix-actions"><button class="btn" type="submit"${o.tip && html` title="${o.tip}"`}>${o.submit ?? (f ? 'Save field' : 'Add field')}</button>${(f || o.cancel) && html`<button class="link" type="button" data-cancel-field>Cancel</button>`}<span class="ix-status" role="status"></span></div>
    </form>`;
}

export interface FieldEdit {
  /** The IRI typed under More, expanded; undefined when left empty. */
  iri?: string;
  name: string;
  type: string;
  /** Every flag as ticked. */
  flags: Record<string, boolean>;
  /** The flags that differ from the fork's default, which put-field is sent so the definition states only those. */
  differing: Record<string, boolean>;
  analyzer?: string;
  queryAnalyzer?: string;
  normalizer?: string;
}

/** Reads a form drawn by `fieldEditor`, expanding prefixed names with `prefixes` when given. */
export function readFieldEditor(form: HTMLFormElement, prefixes?: Record<string, string>): FieldEdit {
  const v = (n: string) => (form.elements.namedItem(n) as HTMLInputElement | null)?.value.trim() ?? '';
  const on = (n: string) => (form.elements.namedItem(n) as HTMLInputElement | null)?.checked ?? false;
  const x = (s: string) => (s ? (prefixes ? expandIri(s, prefixes) : expandIri(s)) : undefined);
  const flags = Object.fromEntries(FIELD_FLAGS.map(([k]) => [k, on(k)]));
  return {
    iri: x(v('field')), name: v('fieldName'), type: v('fieldType'), flags,
    differing: Object.fromEntries(FIELD_FLAGS.filter(([k, , d]) => flags[k] !== d).map(([k]) => [k, flags[k]])),
    analyzer: x(v('analyzer')), queryAnalyzer: x(v('queryAnalyzer')), normalizer: x(v('normalizer')),
  };
}

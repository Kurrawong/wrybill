import { QUERIES, compact, referrersQuery, resourceDesignOf, resourceQuery, resourceRunPlan, type ResourceDesign } from '@wrybill/core';
import { html, nothing } from 'lit-html';
import { closeDesigner, openDesigner, redrawDesigner, type DesignerSpec } from './designer.ts';
import { labelsFor } from './labels.ts';
import { deleteView, designsFor, saveView } from './views.ts';

/**
 * The resource page's designer: which of a resource's properties the page reads, how deep it
 * follows blank nodes, whether it reads inbound references, or DESCRIBE instead. Each change puts
 * the design in use, unsaved, and the page redraws with it after a short wait.
 */

export interface ResourceDesignContext {
  /** The source key designs are saved against. */
  endpoint: string;
  iri: string;
  /** The resource's label, or its IRI. */
  subject: string;
  lang: string;
  prefixes: Record<string, string>;
  /** Milliseconds to wait after a change before the page reads again. */
  delay: number;
  /** The resource's own properties, as the default query reads them. */
  predicates(): Promise<string[]>;
  active(): { id: string; query: string } | undefined;
  use(id: string, query?: string): void;
  /** Reads and draws the page again with the design in use. */
  redraw(): void;
  /** Shows whether the designer is open on the page's Design button. */
  pressed(open: boolean): void;
}

const IRI = /^[A-Za-z][A-Za-z0-9+.-]*:[^\s<>"{}|^`\\]+$/;

let ctx: ResourceDesignContext | undefined;
let spec: DesignerSpec | undefined;
let design: ResourceDesign = resourceDesignOf().design;
/** The saved design in use whose text the designer did not write, while it is in use. */
let editedId: string | undefined;
/** Whether a control has changed since the design in use was loaded; until then the pane shows what the page runs. */
let touched = false;
let name = '';
/** The resource's own properties, and their labels, for the property list. */
let known: string[] = [];
let knownFor = '';
let labels = new Map<string, string>();
/** Properties added by IRI in this designer, kept as the page moves between resources. */
let added: string[] = [];
let addError = '';
let timer: ReturnType<typeof setTimeout> | undefined;

export const resourceDesignerOpen = () => !!spec;

export function openResourceDesigner(c: ResourceDesignContext) {
  ctx = c;
  added = [];
  addError = '';
  startFrom(c.active());
  spec = makeSpec();
  openDesigner(spec);
  c.pressed(true);
  loadKnown();
}

export function closeResourceDesigner() {
  if (spec) closeDesigner();
}

/** Points the open designer at the page as last drawn: another resource, or the same one redrawn. */
export function retargetResourceDesigner(c: ResourceDesignContext) {
  if (!spec) return;
  const otherSource = ctx?.endpoint !== c.endpoint;
  ctx = c;
  if (otherSource) { added = []; startFrom(c.active()); }
  c.pressed(true);
  loadKnown();
  redrawDesigner();
}

function startFrom(active: { id: string; query: string } | undefined) {
  touched = false;
  const s = resourceDesignOf(active?.query);
  design = s.design;
  editedId = s.edited ? active?.id : undefined;
  name = active && active.id !== 'unsaved' ? designsFor(ctx!.endpoint, 'resource').find(v => v.id === active.id)?.name ?? '' : '';
}

function loadKnown() {
  const c = ctx!;
  const key = `${c.endpoint} ${c.iri}`;
  if (key === knownFor) return;
  knownFor = key;
  known = [];
  void c.predicates().then(async ps => {
    if (knownFor !== key) return;
    known = ps;
    redrawDesigner();
    const ls = await labelsFor(c.endpoint, ps, c.lang);
    if (knownFor !== key) return;
    labels = new Map([...labels, ...ls]);
    redrawDesigner();
  }, () => { /* the page shows the error */ });
}

/** Every property the list offers, in the order shown: the resource's, those added, then any others the design names. */
const shownProps = () => [...new Set([...known, ...added, ...design.list])];

/** Applies a change: the designer at once, the design in use, and the page after the source's delay. */
function change(patch: Partial<ResourceDesign>) {
  touched = true;
  const c = ctx;
  if (!c) return;
  design = { ...design, ...patch };
  let query: string;
  try { query = resourceQuery(design); } catch { redrawDesigner(); return; }
  c.use('unsaved', query);
  redrawDesigner();
  clearTimeout(timer);
  timer = setTimeout(() => c.redraw(), c.delay);
}

function redrawNow() {
  clearTimeout(timer);
  ctx?.redraw();
}

const seg = <T extends string | number>(label: string, choices: [T, string, string?][], current: T, set: (v: T) => void) => html`
  <div class="seg" role="group" aria-label=${label}>${choices.map(([v, text, title]) => html`
    <button type="button" aria-pressed=${String(v === current)} title=${title ?? nothing} @click=${() => { if (v !== current) set(v); }}>${text}</button>`)}
  </div>`;

function toggle(p: string, on: boolean) {
  const ticked = new Set(design.list);
  if (on) ticked.add(p); else ticked.delete(p);
  change({ list: shownProps().filter(x => ticked.has(x)) });
}

function add(e: Event) {
  e.preventDefault();
  const input = (e.currentTarget as HTMLFormElement).elements.namedItem('iri') as HTMLInputElement;
  const iri = input.value.trim();
  if (!iri) return;
  if (!IRI.test(iri)) { addError = 'Not an IRI'; redrawDesigner(); return; }
  addError = '';
  input.value = '';
  if (!added.includes(iri)) added = [...added, iri];
  if (ctx) void labelsFor(ctx.endpoint, [iri], ctx.lang).then(ls => { labels = new Map([...labels, ...ls]); redrawDesigner(); });
  toggle(iri, true);
}

function propertyList() {
  const ticked = new Set(design.list);
  const prefixes = ctx?.prefixes ?? {};
  return html`
    <div class="dz-plist">${shownProps().map(p => {
      const curie = compact(p, prefixes) ?? p;
      const label = labels.get(p);
      return html`<label title=${p}>
        <input type="checkbox" .checked=${ticked.has(p)} @change=${(e: Event) => toggle(p, (e.target as HTMLInputElement).checked)}>
        <span>${label ? html`${label}<span class="mono">${curie}</span>` : html`<span class="mono">${curie}</span>`}</span>
      </label>`;
    })}</div>
    <form class="dz-add" @submit=${add}>
      <input type="text" name="iri" placeholder="Property IRI" aria-label="Property IRI" autocomplete="off" spellcheck="false"
        aria-invalid=${addError ? 'true' : 'false'} @input=${() => { if (addError) { addError = ''; redrawDesigner(); } }}>
      <button class="btn sm" type="submit">Add</button>
    </form>
    ${addError ? html`<span class="meta error" role="status">${addError}</span>` : nothing}`;
}

function controls() {
  const describe = design.form === 'describe';
  const current = ctx?.active()?.id;
  return html`
    ${editedId && editedId === current ? html`<span class="tag" title="Its text is not what its settings generate. The controls start from the default.">edited outside wrybill</span>` : nothing}
    <fieldset class="dz-group"><legend class="eyebrow">Form</legend>
      ${seg<ResourceDesign['form']>('Form', [['triples', 'Triples', 'SELECT the triples chosen below'], ['describe', 'Describe', 'The store decides what DESCRIBE returns, blank nodes included']], design.form, form => change({ form }))}
    </fieldset>
    ${describe ? nothing : html`<fieldset class="dz-group"><legend class="eyebrow">Properties</legend>
      ${seg<ResourceDesign['props']>('Properties', [['all', 'All'], ['only', 'Only', 'Only the ticked properties'], ['except', 'All except', 'Every property but the ticked ones']], design.props, props => change({ props }))}
      ${design.props === 'all' ? nothing : propertyList()}
    </fieldset>
    <fieldset class="dz-group"><legend class="eyebrow" title="Levels of blank nodes read under the resource">Blank nodes</legend>
      ${seg('Blank node depth', [0, 1, 2, 3].map(n => [n, String(n)] as [number, string]), design.depth, depth => change({ depth }))}
    </fieldset>`}
    <fieldset class="dz-group">
      <label class="dz-row"><span title="Resources whose triples have this resource as object">Inbound references</span>
        <input type="checkbox" .checked=${design.inbound} @change=${(e: Event) => change({ inbound: (e.target as HTMLInputElement).checked })}></label>
    </fieldset>`;
}

function makeSpec(): DesignerSpec {
  const s: DesignerSpec = {
    title: 'Resource query',
    get subject() { return ctx?.subject; },
    controls,
    queries() {
      // Until a control changes, the pane shows what the page runs: the named queries for the
      // default, or the saved text, which may have been edited outside wrybill.
      const active = ctx?.active();
      if (!touched && !active) return [
        { label: 'Resource', text: QUERIES['wrybill-resource'], title: 'The named query wrybill-resource. Parameter: ?resource' },
        { label: 'Inbound', text: QUERIES['wrybill-referrers'], title: 'The named query wrybill-referrers' },
      ];
      if (!touched && active && editedId === active.id) {
        const plan = resourceRunPlan(active.query);
        return [
          { label: 'Resource', text: active.query, title: 'As saved; edited outside wrybill' },
          ...(plan.inbound ? [{ label: 'Inbound', text: QUERIES['wrybill-referrers'], title: 'The named query wrybill-referrers' }] : []),
        ];
      }
      const inbound = referrersQuery(design);
      return [
        { label: 'Resource', text: resourceQuery(design), title: 'Parameter: ?resource' },
        ...(inbound ? [{ label: 'Inbound', text: inbound, title: 'The named query wrybill-referrers' }] : []),
      ];
    },
    prefixes: () => ctx?.prefixes ?? {},
    saved: () => (ctx ? designsFor(ctx.endpoint, 'resource').map(v => ({ id: v.id, name: v.name })) : []),
    current: () => ctx?.active()?.id,
    name: () => name,
    setName(n) { name = n; },
    choose(id) {
      if (!ctx || id === 'unsaved') return;
      ctx.use(id);
      startFrom(ctx.active());
      redrawDesigner();
      redrawNow();
    },
    save() {
      const c = ctx;
      const n = name.trim();
      if (!c) return '';
      if (!n) return 'Name required';
      let query: string;
      try { query = resourceQuery(design); } catch (e) { return (e as Error).message; }
      const existing = designsFor(c.endpoint, 'resource').find(v => v.name === n);
      const saved = saveView({ id: existing?.id, name: n, kind: 'resource', endpoint: c.endpoint, scheme: '', query });
      if (!saved) return 'Storage unavailable';
      c.use(saved.id);
      editedId = undefined;
      redrawNow();
      return 'Saved';
    },
    remove(id) {
      const c = ctx;
      if (!c) return;
      // The designer offers Delete only for the design in use; the page returns to the default.
      deleteView(id);
      c.use('');
      startFrom(undefined);
      redrawNow();
    },
    closed() {
      clearTimeout(timer);
      if (spec === s) spec = undefined;
      ctx?.pressed(false);
    },
  };
  return s;
}

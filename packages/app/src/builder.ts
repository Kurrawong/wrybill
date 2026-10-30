import {
  SparqlError, buildViewQuery, compact, defaultRole, profileScheme, readViewSettings, rolesFor, wellKnownPrefixes,
  type Field, type Profile, type Role, type ViewSettings,
} from '@wrybill/core';
import { runnerFor, sourceInfo } from './runner.ts';
import { html, render, nothing } from 'lit-html';
import { deleteView, saveView, viewsFor, type SavedView } from './views.ts';

const ROLE_LABEL: Record<Role, string> = {
  structure: 'Structure', label: 'Label', hierarchy: 'Hierarchy', link: 'Link',
  card: 'Card', details: 'Details', search: 'Search only', ignore: 'Ignore',
};
const ROLE_TIP: Record<Role, string> = {
  structure: 'Always fetched: type and scheme membership',
  label: 'Used as the label, in the order prefLabel, rdfs:label, schema:name, dcterms:title',
  hierarchy: 'Places concepts under their broader concepts',
  link: 'Drawn as a link between cards',
  card: 'Shown on the card',
  details: 'Shown in the details panel',
  search: 'Searched by the filter, not shown',
  ignore: 'Not fetched',
};

export interface BuilderTarget {
  /** The key of the source to profile (see runner.ts). */
  endpoint: string;
  /** The source's name, when it is Turtle in the page. */
  sourceName?: string;
  scheme: string;
  schemeLabel: string;
  /** The view to edit; a new one when absent. */
  view?: SavedView;
}

export interface BuilderHooks {
  /** Open the scheme in the canvas with this query; `saved` when it was saved first. */
  open(query: string, saved?: SavedView): void;
  close(): void;
}

interface State {
  target: BuilderTarget;
  profile?: Profile;
  error?: string;
  settings: BuilderSettings;
  savedId?: string;
  message?: string;
}

/** What the builder edits: one-step fields as a role per property, and two-step fields kept as they were read. */
interface BuilderSettings {
  name: string;
  roles: Record<string, Role>;
  required: string[];
  nested: Field[];
}

function fromView(name: string, view: ViewSettings): BuilderSettings {
  const one = view.fields.filter(f => f.path.length === 1);
  return {
    name,
    roles: Object.fromEntries(one.map(f => [f.path[0], f.role])),
    required: one.filter(f => f.required).map(f => f.path[0]),
    nested: view.fields.filter(f => f.path.length === 2),
  };
}

function toView(s: BuilderSettings): ViewSettings {
  const one: Field[] = Object.entries(s.roles).filter(([, r]) => r !== 'ignore')
    .map(([p, r]) => ({ path: [p], role: r as Field['role'], ...(s.required.includes(p) ? { required: true } : {}) }));
  return { fields: [...one, ...s.nested] };
}

let state: State | undefined;
let root: HTMLElement;
let hooks: BuilderHooks;
let inflight: AbortController | undefined;

const prefixes = wellKnownPrefixes();
const short = (iri: string) => compact(iri, prefixes) ?? iri;
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

export async function openBuilder(el: HTMLElement, target: BuilderTarget, h: BuilderHooks) {
  root = el;
  hooks = h;
  const existing = target.view && readViewSettings(target.view.query);
  state = {
    target,
    settings: existing ? fromView(target.view!.name, existing) : { name: '', roles: {}, required: [], nested: [] },
    savedId: existing ? target.view!.id : undefined,
  };
  draw();
  inflight?.abort();
  inflight = new AbortController();
  try {
    const profile = await profileScheme(runnerFor(target.endpoint), target.scheme, 1000, inflight.signal);
    if (!state || state.target !== target) return;
    state.profile = profile;
    // A saved view fetches only what it lists, so a property it does not mention is ignored;
    // in a new view each property starts with its default role.
    for (const p of profile.properties) {
      const options = rolesFor(p.property);
      state.settings.roles[p.property] ??= existing && options.includes('ignore') ? 'ignore' : options[0];
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError' || !state) return;
    state.error = e instanceof SparqlError ? e.message : String(e);
  }
  draw();
}

export function closeBuilder() {
  inflight?.abort();
  state = undefined;
  if (root) render(nothing, root);
}

function setRole(p: string, role: Role) {
  state!.settings.roles[p] = role;
  if (role === 'ignore') state!.settings.required = state!.settings.required.filter(r => r !== p);
  state!.message = undefined;
  draw();
}

function setRequired(p: string, on: boolean) {
  const req = state!.settings.required.filter(r => r !== p);
  state!.settings.required = on ? [...req, p] : req;
  state!.message = undefined;
  draw();
}

function save(): SavedView | undefined {
  const s = state!;
  const name = s.settings.name.trim();
  if (!name) { s.message = 'Name required'; draw(); return; }
  const saved = saveView({
    id: s.savedId, name, endpoint: s.target.endpoint, scheme: s.target.scheme, schemeLabel: s.target.schemeLabel,
    query: buildViewQuery(toView(s.settings)),
  });
  if (!saved) { s.message = 'Not saved: storage unavailable'; draw(); return; }
  s.savedId = saved.id;
  s.message = 'Saved';
  draw();
  return saved;
}

function row(p: Profile['properties'][number], sampled: number) {
  const s = state!.settings;
  const role = s.roles[p.property] ?? defaultRole(p.property);
  const options = rolesFor(p.property);
  const required = s.required.includes(p.property);
  const missing = sampled - p.concepts;
  return html`<tr class=${role === 'ignore' ? 'off' : ''}>
    <td class="prop" title=${p.property}>${short(p.property)}</td>
    <td class="cov"><span class="bar"><i style=${`width:${pct(p.concepts, sampled)}%`}></i></span><span class="pc">${pct(p.concepts, sampled)}%</span></td>
    <td class="num" title=${`${p.concepts} concepts, ${p.values} values`}>${p.values > p.concepts ? `${p.values} on ${p.concepts}` : p.concepts}</td>
    <td><div class="kinds">${p.kinds.map(k => html`<span class="tag" title=${k}>${short(k)}</span>`)}</div></td>
    <td>${options.length === 1
      ? html`<span class="fixed" title=${ROLE_TIP[role]}>${ROLE_LABEL[role]}</span>`
      : html`<select aria-label=${`Role of ${short(p.property)}`} @change=${(e: Event) => setRole(p.property, (e.target as HTMLSelectElement).value as Role)}>
          ${options.map(o => html`<option value=${o} ?selected=${o === role} title=${ROLE_TIP[o]}>${ROLE_LABEL[o]}</option>`)}
        </select>`}</td>
    <td class="req"><label title="Mark concepts that lack this property">
      <input type="checkbox" .checked=${required} ?disabled=${role === 'ignore' || role === 'structure'}
        @change=${(e: Event) => setRequired(p.property, (e.target as HTMLInputElement).checked)}>
      ${required && missing > 0 ? html`<span class="pill warn">${missing} missing</span>` : nothing}
    </label></td>
  </tr>`;
}

function draw() {
  const s = state;
  if (!s || !root) return;
  const { profile } = s;
  const query = buildViewQuery(toView(s.settings));
  const saved = viewsFor(s.target.endpoint, s.target.scheme);
  render(html`
    <header class="b-head">
      <button class="btn" @click=${() => hooks.close()}>Back to canvas</button>
      <div class="b-title">
        <div class="eyebrow">View builder</div>
        <h1>${s.target.schemeLabel}</h1>
        <div class="meta">${profile
          ? `${profile.sampled >= profile.sampleSize ? `First ${profile.sampled}` : profile.sampled} concepts · ${profile.properties.length} properties · ${sourceInfo(s.target.endpoint, s.target.sourceName).name}`
          : s.error ? '' : `Profiling ${sourceInfo(s.target.endpoint, s.target.sourceName).name}…`}</div>
      </div>
    </header>
    <div class="b-body">
      <section class="b-main">
        ${s.error ? html`<p class="b-error">${s.error}</p>` : nothing}
        ${profile ? html`<table class="table props">
          <thead><tr>
            <th>Property</th><th>Coverage</th><th title="Concepts with a value, or values on concepts">Concepts</th>
            <th>Value types</th><th>Role</th><th>Required</th>
          </tr></thead>
          <tbody>${profile.properties.map(p => row(p, profile.sampled))}</tbody>
        </table>` : nothing}
      </section>
      <aside class="b-side card">
        <label class="field-stack"><span>Name</span>
          <input type="text" .value=${s.settings.name} placeholder="Provenance and dates"
            @input=${(e: Event) => { s.settings.name = (e.target as HTMLInputElement).value; s.message = undefined; draw(); }}>
        </label>
        <div class="b-actions">
          <button class="btn primary" ?disabled=${!profile} @click=${() => save()}>${s.savedId ? 'Save changes' : 'Save view'}</button>
          <button class="btn" ?disabled=${!profile} @click=${() => { const v = s.settings.name.trim() ? save() : undefined; hooks.open(v?.query ?? query, v); }}>Open in canvas</button>
        </div>
        ${s.message ? html`<p class="b-msg" role="status">${s.message}</p>` : nothing}
        ${saved.length ? html`<div class="b-saved">
          <div class="eyebrow">Saved for this scheme</div>
          ${saved.map(v => html`<div class="saved-row">
            <span class=${v.id === s.savedId ? 'current' : ''}>${v.name}</span>
            <button class="link" title="Delete this view" @click=${() => { deleteView(v.id); if (s.savedId === v.id) s.savedId = undefined; draw(); }}>Delete</button>
          </div>`)}
        </div>` : nothing}
        <details class="b-query"><summary>Query</summary><pre>${query}</pre></details>
      </aside>
    </div>`, root);
}

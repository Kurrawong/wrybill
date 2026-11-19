import { html } from '@wrybill/render';
import { toReadableTurtle } from '@wrybill/core';
import type { ToolPage } from './deployment.ts';
import type { Args, QueryDetail, RunResult, SqlibApi } from './sqlib-api.ts';
import { downloadTurtle } from './tool-ui.ts';
import {
  DEFINITION_PREFIXES, FIELD_FLAGS, FIELD_TYPES, IDX, compactIri, expandIri, generatedDirectories, generatedIndexIri, pathText, readDefinition,
  type Field, type IndexDefinition,
} from './index-definition.ts';

/**
 * A form for a SHACL-mode Jena text index definition, run on a sqlib library whose tools edit it
 * (a `site.tools` entry with `"form": "text-index"`). It reads top to bottom: the index's
 * settings, its shapes, its fields and the bindings that feed each field from a path on a shape.
 * Each list shows the definition as the library exports it, with Remove beside each entry; the
 * check and the Turtle sit beside the form. Each button runs one of the library's tools by name;
 * `actions` in the entry renames a tool, and each button's tooltip names the tool it runs.
 *
 * The tools and the parameters the form sends, as index-config in jena-lucene-demo defines them:
 * put-index (index, directory, indexId, storeValues), add-shape (index, shape, targetClass),
 * add-target-class (shape, targetClass), remove-shape (shape), put-field (field, fieldName,
 * fieldType, the idx: flags, analyzer, queryAnalyzer, normalizer), remove-field (field),
 * bind-field (shape, field, path1..3, inverse1..3, self), unbind-field (shape, field),
 * check-definition (index), export-definition (index) and export-assembler (index, serviceName,
 * location, dataFile, buildOnStartup).
 *
 * The index's name is its text:indexId. Its IRI, its Lucene directory and the TDB2 directory are
 * generated from the name (`urn:index:<slug>`, generatedDirectories) and follow it as it is typed,
 * until one is edited to something else; a value that differs from the generated one is kept, so
 * the definition itself records that it was edited. New indexes default to disk; "mem" and an
 * in-memory dataset remain options.
 *
 * The lists are read from export-definition. The Turtle beside the form, and its download, is
 * export-assembler's: a whole Fuseki configuration to run with `fuseki-server --config`, with the
 * service, the text dataset over a TDB2 or in-memory dataset, and the definition. Its settings
 * are kept in the address (`service`, `store=mem`, `tdb` when edited, `data`, `build`). A library without
 * export-assembler shows and downloads the definition alone.
 */

export const TEXT_INDEX_ACTIONS = {
  putIndex: 'put-index', addShape: 'add-shape', addTargetClass: 'add-target-class', removeShape: 'remove-shape',
  putField: 'put-field', removeField: 'remove-field', bindField: 'bind-field', unbindField: 'unbind-field',
  check: 'check-definition', export: 'export-definition', assembler: 'export-assembler',
} as const;
type Action = keyof typeof TEXT_INDEX_ACTIONS;

const FIELD_NS = 'urn:jena:lucene:field#';
const loadingHtml = html`<p class="empty">Loading…</p>`;

export async function showIndexForm(el: HTMLElement, api: SqlibApi, page: ToolPage, alive: () => boolean) {
  el.innerHTML = String(html`<div class="doc site-doc"><header class="doc-head"><h1>${page.title}</h1></header>${loadingHtml}</div>`);
  const lib = await api.library(page.library).catch(() => undefined);
  if (!alive()) return;
  if (!lib) {
    el.innerHTML = String(html`<div class="doc site-doc" data-part="tool-page"><header class="doc-head"><h1>${page.title}</h1></header><p class="empty">Not on this server</p></div>`);
    return;
  }
  const names: Record<Action, string> = { ...TEXT_INDEX_ACTIONS, ...(page.actions ?? {}) };
  const details = new Map<Action, QueryDetail>();
  await Promise.all((Object.keys(names) as Action[]).map(async a => { const d = await api.query(page.library, names[a]); if (d) details.set(a, d); }));
  const example = async (a: Action): Promise<Args> => (details.get(a) ? api.exampleArgs(details.get(a)!) : {});
  const [exIndex, exShape, exField, exBind, exAsm] = await Promise.all([example('putIndex'), example('addShape'), example('putField'), example('bindField'), example('assembler')]);
  if (!alive()) return;

  const first = (a: Args, k: string) => a[k]?.[0] ?? '';
  let indexIri = new URLSearchParams(location.search).get('index') || first(exIndex, 'index') || first(exShape, 'index');
  let def: IndexDefinition = { iri: indexIri, exists: false, shapes: [], fields: [] };
  let turtle = '';
  // The configuration's settings, from the address, else the library's example.
  const sp = new URLSearchParams(location.search);
  const conf = {
    service: sp.get('service') ?? first(exAsm, 'serviceName'),
    mem: sp.get('store') === 'mem',
    // Empty: generated from the index's name when the configuration is read.
    tdb: sp.get('tdb') ?? first(exAsm, 'location'),
    data: sp.get('data') ?? first(exAsm, 'dataFile'),
    build: (sp.get('build') ?? first(exAsm, 'buildOnStartup') ?? 'true') !== 'false',
  };
  const whole = () => details.has('assembler');
  // The TDB2 directory: the one set in the address, else the one generated from the index's name.
  const tdbDir = () => conf.tdb || generatedDirectories(def.indexId ?? '').tdb;
  // Fields saved during this visit that no binding uses yet: the export leaves them out.
  const unbound = new Map<string, Field>();

  const run = async (a: Action, args: Record<string, string | boolean | undefined>): Promise<RunResult> => {
    const d = details.get(a);
    if (!d) return { kind: 'error', message: `The library has no ${names[a]} tool` };
    const sent: Args = {};
    for (const [k, v] of Object.entries(args)) if (v !== undefined && v !== '') sent[k] = [String(v)];
    return api.run(page.library, d, sent);
  };
  const tip = (a: Action) => `Runs ${names[a]}`;
  const c = (iri: string) => compactIri(iri);

  const fieldsAll = () => [...def.fields, ...[...unbound.values()].filter(f => !def.fields.some(x => x.iri === f.iri))];

  const typeLabel = (t: string) => FIELD_TYPES.find(([k]) => k === t)?.[1] ?? t;
  // The library's example fills the first field only; after that a new field starts empty.
  const fieldForm = (f?: Field, ex: Args = fieldsAll().length ? {} : exField) => html`
    <form class="ix-form" data-form="field" novalidate>
      <div class="ix-row">
        <label class="ix-f"><span>Name</span><input name="fieldName" value="${f?.name ?? first(ex, 'fieldName')}" required autocomplete="off" spellcheck="false"></label>
        <label class="ix-f"><span>Type</span><select name="fieldType">${FIELD_TYPES.map(([k, l]) => html`<option value="${k}"${(f?.type ?? (first(ex, 'fieldType').replace(IDX, '') || 'TextField')) === k && html` selected`}>${l}</option>`)}</select></label>
      </div>
      <div class="ix-flags">${FIELD_FLAGS.map(([k, l, dflt]) => {
        const on = f ? f.flags[k] ?? dflt : (ex[k]?.[0] ? ex[k][0] === 'true' : dflt);
        return html`<label class="ix-check" title="${`idx:${k}`}"><input type="checkbox" name="${k}"${on && html` checked`}> ${l}</label>`;
      })}</div>
      <details class="ix-more"><summary>More</summary>
        <label class="ix-f"><span title="The field's IRI. Empty: field: and the name">IRI</span><input name="field" value="${f?.iri ?? ''}" placeholder="field:name" autocomplete="off" spellcheck="false"></label>
        <label class="ix-f"><span title="idx:analyzer">Analyzer</span><input name="analyzer" value="${f?.analyzer ? c(f.analyzer) : ''}" autocomplete="off" spellcheck="false"></label>
        <label class="ix-f"><span title="idx:queryAnalyzer">Query analyzer</span><input name="queryAnalyzer" value="${f?.queryAnalyzer ? c(f.queryAnalyzer) : ''}" autocomplete="off" spellcheck="false"></label>
        <label class="ix-f"><span title="idx:normalizer">Normalizer</span><input name="normalizer" value="${f?.normalizer ? c(f.normalizer) : ''}" autocomplete="off" spellcheck="false"></label>
      </details>
      <div class="ix-actions"><button class="btn" type="submit" title="${tip('putField')}">${f ? 'Save field' : 'Add field'}</button>${f && html`<button class="link" type="button" data-cancel-field>Cancel</button>`}<span class="ix-status" role="status"></span></div>
    </form>`;

  const draw = () => {
    const fields = fieldsAll();
    const name = def.indexId ?? (def.exists ? '' : first(exIndex, 'indexId'));
    const directory = def.directory ?? (first(exIndex, 'directory') || generatedDirectories(name).lucene);
    const luceneMem = directory === 'mem';
    typedName = undefined;
    const bindings = def.shapes.flatMap(s => s.occurrences.map(o => ({ shape: s.iri, o })));
    const fieldName = (iri: string) => fields.find(f => f.iri === iri)?.name || c(iri);
    el.innerHTML = String(html`<div class="doc site-doc ix" data-part="tool-page">
      <header class="doc-head">
        <h1>${page.title}</h1>
      </header>
      <div class="ix-grid">
        <div class="ix-main" data-part="tool-forms">
          <section class="ix-section" aria-labelledby="ix-h-index">
            <h2 id="ix-h-index">Index</h2>
            <form class="ix-form" data-form="index" novalidate>
              <label class="ix-f"><span title="text:indexId: the name queries use to pick this index">Name</span><input name="indexId" value="${name}" required autocomplete="off" spellcheck="false"></label>
              <label class="ix-f ix-sub"><span title="The text:TextIndexShacl resource. Follows the name until edited">IRI</span><input class="mono" name="index" value="${indexIri}" required autocomplete="off" spellcheck="false"></label>
              <div class="ix-row">
                <label class="ix-f ix-narrow"><span title="text:directory">Lucene index</span><select name="luceneStore"><option value="disk"${!luceneMem && html` selected`}>On disk</option><option value="mem"${luceneMem && html` selected`}>In memory</option></select></label>
                <label class="ix-f"><span title="text:directory: a path on the Fuseki host. Follows the name until edited">Directory</span><input class="mono" name="directory" value="${luceneMem ? '' : directory}"${luceneMem && html` disabled`} required autocomplete="off" spellcheck="false"></label>
              </div>
              <label class="ix-check" title="text:storeValues"><input type="checkbox" name="storeValues"${(def.storeValues ?? first(exIndex, 'storeValues') === 'true') && html` checked`}> Store values</label>
              <div class="ix-actions"><button class="btn" type="submit" title="${tip('putIndex')}">${def.exists ? 'Save' : 'Create'}</button><span class="ix-status" role="status"></span></div>
            </form>
          </section>

          <section class="ix-section" aria-labelledby="ix-h-shapes">
            <h2 id="ix-h-shapes">Shapes</h2>
            ${def.shapes.length ? html`<ul class="ix-list">${def.shapes.map(s => html`<li>
              <div class="ix-item"><span class="mono" title="${s.iri}">${c(s.iri)}</span><span class="muted">${s.targetClasses.map(c).join(', ')}</span></div>
              <button class="link danger" type="button" data-remove-shape="${s.iri}" title="${tip('removeShape')}">Remove</button>
            </li>`)}</ul>` : html`<p class="muted">None</p>`}
            <form class="ix-form" data-form="shape" novalidate>
              <div class="ix-row">
                <label class="ix-f"><span title="sh:targetClass: the class whose instances become documents">Target nodes</span><input name="targetClass" value="${def.shapes.length ? '' : c(first(exShape, 'targetClass'))}" placeholder="e.g. a class of object to index" required autocomplete="off" spellcheck="false"></label>
                <label class="ix-f"><span title="The shape's IRI">Shape</span><input name="shape" value="${def.shapes.length ? '' : c(first(exShape, 'shape'))}" required autocomplete="off" spellcheck="false"></label>
              </div>
              <div class="ix-actions"><button class="btn" type="submit" title="${tip('addShape')}">Add shape</button><span class="ix-status" role="status"></span></div>
            </form>
            ${def.shapes.length > 0 && html`<details class="ix-more"><summary>More target nodes</summary>
              <form class="ix-form" data-form="target" novalidate>
                <div class="ix-row">
                  <label class="ix-f"><span>Shape</span><select name="shape">${def.shapes.map(s => html`<option value="${s.iri}">${c(s.iri)}</option>`)}</select></label>
                  <label class="ix-f"><span title="sh:targetClass">Target nodes</span><input name="targetClass" placeholder="e.g. a class of object to index" required autocomplete="off" spellcheck="false"></label>
                </div>
                <div class="ix-actions"><button class="btn" type="submit" title="${tip('addTargetClass')}">Add</button><span class="ix-status" role="status"></span></div>
              </form>
            </details>`}
          </section>

          <section class="ix-section" aria-labelledby="ix-h-fields">
            <h2 id="ix-h-fields">Fields</h2>
            ${fields.length ? html`<ul class="ix-list">${fields.map(f => html`<li>
              <div class="ix-item"><span class="mono" title="${f.iri}">${f.name || c(f.iri)}</span><span class="muted">${typeLabel(f.type)}</span>
                <span class="ix-tags">${FIELD_FLAGS.filter(([k, , d]) => (f.flags[k] ?? d) && k !== 'indexed' && k !== 'stored').map(([k, l]) => html`<span class="tag" title="${`idx:${k}`}">${l.toLowerCase()}</span>`)}${f.flags.indexed === false && html`<span class="tag">not indexed</span>`}${f.flags.stored === false && html`<span class="tag">not stored</span>`}${!def.fields.some(x => x.iri === f.iri) && html`<span class="tag" title="No binding feeds this field">not bound</span>`}</span>
              </div>
              <span class="ix-acts"><button class="link" type="button" data-edit-field="${f.iri}">Edit</button><button class="link danger" type="button" data-remove-field="${f.iri}" title="${tip('removeField')}">Remove</button></span>
            </li>`)}</ul>` : html`<p class="muted">None</p>`}
            <div data-field-form>${fieldForm()}</div>
          </section>

          <section class="ix-section" aria-labelledby="ix-h-bind">
            <h2 id="ix-h-bind">Bindings</h2>
            ${bindings.length ? html`<ul class="ix-list">${bindings.map(({ shape, o }) => html`<li>
              <div class="ix-item"><span class="mono">${fieldName(o.field)}</span><span class="muted">← ${pathText(o)}</span><span class="muted" title="${shape}">on ${c(shape)}</span></div>
              <button class="link danger" type="button" data-unbind="${shape}" data-field="${o.field}" title="${tip('unbindField')}">Remove</button>
            </li>`)}</ul>` : html`<p class="muted">None</p>`}
            <form class="ix-form" data-form="bind" novalidate>
              <div class="ix-row">
                <label class="ix-f"><span>Shape</span><select name="shape" required>${def.shapes.map(s => html`<option value="${s.iri}">${c(s.iri)}</option>`)}</select></label>
                <label class="ix-f"><span>Field</span><select name="field" required>${fields.map(f => html`<option value="${f.iri}">${f.name || c(f.iri)}</option>`)}</select></label>
              </div>
              <fieldset class="ix-path"><legend title="sh:path: one to three predicate steps, each forward or inverse">Path</legend>
                ${[1, 2, 3].map(n => html`<div class="ix-step">
                  <input name="${`path${n}`}" aria-label="${`Step ${n}`}" placeholder="${n === 1 ? 'rdfs:label' : ''}" value="${!bindings.length && first(exBind, `path${n}`) ? c(first(exBind, `path${n}`)) : ''}" autocomplete="off" spellcheck="false">
                  <label class="ix-check" title="sh:inversePath"><input type="checkbox" name="${`inverse${n}`}"> Inverse</label>
                </div>`)}
                <label class="ix-check" title="idx:self: the entity's own IRI, with no path"><input type="checkbox" name="self"> The entity itself</label>
              </fieldset>
              <div class="ix-actions"><button class="btn" type="submit" title="${tip('bindField')}"${(!def.shapes.length || !fields.length) && html` disabled`}>Add binding</button><span class="ix-status" role="status"></span></div>
            </form>
          </section>
        </div>
        <aside class="ix-side">
          <section class="ix-check-panel" data-part="tool-check" aria-labelledby="ix-h-check">
            <div class="tp-head"><h2 id="ix-h-check">Check</h2><span class="tp-verdict" role="status"></span></div>
            <div id="ix-check"></div>
          </section>
          <section data-part="tool-export" aria-labelledby="ix-h-ttl">
            <div class="tp-head"><h2 id="ix-h-ttl" title="${whole() ? 'A whole Fuseki configuration, to run with fuseki-server --config' : 'The index definition'}">${whole() ? 'Fuseki configuration' : 'Turtle'}</h2><button class="btn sm" type="button" id="ix-download"${!turtle && html` disabled`} title="${tip(whole() ? 'assembler' : 'export')}">Download</button></div>
            ${whole() && html`<form class="ix-form ix-conf" data-form="conf" novalidate>
              <label class="ix-f"><span title="fuseki:name: the first segment of the service's URLs, as in /books/query">Service</span><input name="service" value="${conf.service}" required autocomplete="off" spellcheck="false"></label>
              <div class="ix-row">
                <label class="ix-f ix-narrow"><span title="The dataset the index is built from">Dataset</span><select name="store"><option value="tdb"${!conf.mem && html` selected`}>TDB2</option><option value="mem"${conf.mem && html` selected`}>In memory</option></select></label>
                ${conf.mem
                  ? html`<label class="ix-f"><span title="ja:data: an RDF file the in-memory dataset loads at start">Data file</span><input class="mono" name="data" value="${conf.data}" placeholder="file:///data/books.ttl" autocomplete="off" spellcheck="false"></label>`
                  : html`<label class="ix-f"><span title="tdb2:location: the TDB2 database directory on the Fuseki host. Follows the index name until edited">Directory</span><input class="mono" name="tdb" value="${tdbDir()}" required autocomplete="off" spellcheck="false"></label>`}
              </div>
              <div class="ix-actions"><label class="ix-check" title="text:buildOnStartup"><input type="checkbox" name="build"${conf.build && html` checked`}> Build the index at start</label><button class="btn sm" type="submit" title="${tip('assembler')}">Update</button></div>
            </form>`}
            ${turtle ? html`<pre class="tf-code">${turtle}</pre>` : html`<p class="muted">None</p>`}
          </section>
        </aside>
      </div>
    </div>`);
  };

  const readExport = async () => {
    const x = await run('export', { index: indexIri });
    turtle = '';
    def = { iri: indexIri, exists: false, shapes: [], fields: [] };
    if (x.kind === 'turtle' && x.text.trim()) {
      const { parseQuads } = await import('@wrybill/core/n3');
      const quads = parseQuads(x.text);
      def = readDefinition(quads, indexIri);
      turtle = toReadableTurtle(quads, DEFINITION_PREFIXES);
      for (const f of def.fields) unbound.delete(f.iri);
    }
    if (def.exists && whole()) await readConfig();
  };
  // The whole Fuseki configuration around the definition, for the panel and the download.
  const readConfig = async () => {
    const r = await run('assembler', { index: indexIri, serviceName: conf.service, location: conf.mem ? undefined : tdbDir() || undefined, dataFile: conf.mem ? conf.data || undefined : undefined, buildOnStartup: conf.build });
    if (r.kind === 'turtle' && r.text.trim()) {
      const { parseQuads } = await import('@wrybill/core/n3');
      turtle = toReadableTurtle(parseQuads(r.text), DEFINITION_PREFIXES);
    } else turtle = '';
  };
  const readCheck = async () => {
    const box = el.querySelector<HTMLElement>('#ix-check');
    const verdict = el.querySelector<HTMLElement>('.tp-verdict');
    if (!box || !verdict) return;
    if (!def.exists) { verdict.textContent = ''; box.innerHTML = String(html`<p class="muted">No index</p>`); return; }
    const r = await run('check', { index: indexIri });
    if (!alive()) return;
    if (r.kind !== 'select') { box.innerHTML = String(html`<p class="error">${r.kind === 'error' ? r.message : 'Check failed'}</p>`); return; }
    const rows = r.result.rows;
    verdict.textContent = rows.length ? `${rows.length} ${rows.length === 1 ? 'problem' : 'problems'}` : 'Passes';
    verdict.className = `tp-verdict ${rows.length ? 'bad' : 'good'}`;
    box.innerHTML = rows.length ? String(html`<ul class="ix-problems">${rows.map(row => html`<li><span>${row.detail?.value ?? row.rule?.value ?? ''}</span>${row.focus && html` <span class="mono muted" title="${row.focus.value}">${c(row.focus.value)}</span>`}<span class="muted" title="The rule's name in check-definition"> · ${row.rule?.value ?? ''}</span></li>`)}</ul>`) : '';
  };
  const refresh = async (focus?: string) => {
    await readExport();
    if (!alive()) return;
    draw();
    void readCheck();
    if (focus) el.querySelector<HTMLElement>(focus)?.focus();
  };

  const status = (form: Element, r: RunResult, ok: string) => {
    const s = form.querySelector<HTMLElement>('.ix-status');
    if (!s) return;
    s.className = `ix-status${r.kind === 'update' ? '' : ' bad'}`;
    s.textContent = r.kind === 'update' ? ok : r.kind === 'refused' ? r.messages.join(' ') : r.kind === 'error' ? r.message : '';
  };
  // A message that outlives the redraw after a change: the redraw writes it into the same form again.
  const after = async (formName: string, r: RunResult, ok: string) => {
    if (r.kind === 'update') await refresh();
    const form = el.querySelector(`[data-form="${formName}"]`);
    if (form) status(form, r, ok);
  };

  el.onsubmit = async e => {
    const form = (e.target as Element).closest<HTMLFormElement>('form[data-form]');
    if (!form) return;
    e.preventDefault();
    const v = (n: string) => (form.elements.namedItem(n) as HTMLInputElement | null)?.value.trim() ?? '';
    const on = (n: string) => (form.elements.namedItem(n) as HTMLInputElement | null)?.checked ?? false;
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (button) button.disabled = true;
    const kind = form.dataset.form!;
    try {
      if (kind === 'conf') {
        const mem = v('store') === 'mem';
        // A directory equal to the generated one is not kept, so it follows the name.
        const tdb = mem ? conf.tdb : v('tdb') === generatedDirectories(def.indexId ?? '').tdb ? '' : v('tdb');
        Object.assign(conf, { service: v('service'), mem, tdb, data: mem ? v('data') : conf.data, build: on('build') });
        const u = new URL(location.href);
        const set = (k: string, val: string) => (val ? u.searchParams.set(k, val) : u.searchParams.delete(k));
        set('service', conf.service); set('store', conf.mem ? 'mem' : ''); set('tdb', conf.tdb); set('data', conf.data); set('build', conf.build ? '' : 'false');
        if (u.href !== location.href) history.replaceState(null, '', u);
        await readConfig();
        draw();
        void readCheck();
      } else if (kind === 'index') {
        // Another IRI is another index: the page moves to it, and Create makes it.
        const iri = expandIri(v('index'));
        if (iri !== indexIri) {
          indexIri = iri;
          const u = new URL(location.href);
          u.searchParams.set('index', indexIri);
          history.pushState(null, '', u);
          unbound.clear();
        }
        const directory = v('luceneStore') === 'mem' ? 'mem' : v('directory');
        await after('index', await run('putIndex', { index: indexIri, directory, indexId: v('indexId'), storeValues: on('storeValues') }), 'Saved');
      } else if (kind === 'shape') {
        await after('shape', await run('addShape', { index: indexIri, shape: expandIri(v('shape')), targetClass: expandIri(v('targetClass')) }), 'Added');
      } else if (kind === 'target') {
        await after('shape', await run('addTargetClass', { shape: v('shape'), targetClass: expandIri(v('targetClass')) }), 'Class added');
      } else if (kind === 'field') {
        const name = v('fieldName');
        const iri = v('field') ? expandIri(v('field')) : `${FIELD_NS}${name}`;
        const flags = Object.fromEntries(FIELD_FLAGS.map(([k]) => [k, on(k)]));
        // A flag at the fork's default is left out, so the definition states only what differs.
        const differing = Object.fromEntries(FIELD_FLAGS.filter(([k, , d]) => flags[k] !== d).map(([k]) => [k, flags[k]]));
        const isNew = !fieldsAll().some(f => f.iri === iri);
        const r = await run('putField', {
          field: iri, fieldName: name, fieldType: IDX + v('fieldType'), ...differing,
          analyzer: v('analyzer') && expandIri(v('analyzer')), queryAnalyzer: v('queryAnalyzer') && expandIri(v('queryAnalyzer')), normalizer: v('normalizer') && expandIri(v('normalizer')),
        });
        if (r.kind === 'update') unbound.set(iri, { iri, name, type: v('fieldType'), flags });
        await after('field', r, isNew ? 'Added' : 'Saved');
      } else if (kind === 'bind') {
        const args: Record<string, string | boolean> = { shape: v('shape'), field: v('field') };
        if (on('self')) args.self = true;
        else for (const n of [1, 2, 3]) if (v(`path${n}`)) { args[`path${n}`] = expandIri(v(`path${n}`)); args[`inverse${n}`] = on(`inverse${n}`); }
        await after('bind', await run('bindField', args), 'Added');
      }
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  };
  // The IRI and the directories follow the name while each still holds the value generated from it.
  let typedName: string | undefined;
  el.oninput = e => {
    const t = e.target as HTMLInputElement;
    const form = t.closest<HTMLFormElement>('form[data-form="index"]');
    if (!form) return;
    const box = (n: string) => form.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement;
    if (t.name === 'luceneStore') {
      const dir = box('directory') as HTMLInputElement;
      dir.disabled = t.value === 'mem';
      dir.value = dir.disabled ? '' : generatedDirectories(box('indexId').value).lucene;
      return;
    }
    if (t.name !== 'indexId') return;
    const before = typedName ?? (def.indexId ?? form.querySelector<HTMLInputElement>('input[name="indexId"]')!.defaultValue);
    typedName = t.value;
    const iri = box('index'), dir = box('directory') as HTMLInputElement;
    if (iri.value === generatedIndexIri(before) || !iri.value) iri.value = generatedIndexIri(t.value);
    if (!dir.disabled && (dir.value === generatedDirectories(before).lucene || !dir.value)) dir.value = generatedDirectories(t.value).lucene;
  };
  el.onclick = async e => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b) return;
    if (b.id === 'ix-download') { if (turtle) downloadTurtle(turtle, page.file ?? (whole() ? 'config.ttl' : 'index-definition.ttl')); return; }
    if (b.dataset.editField) {
      const f = fieldsAll().find(x => x.iri === b.dataset.editField);
      const box = el.querySelector<HTMLElement>('[data-field-form]');
      if (f && box) { box.innerHTML = String(fieldForm(f)); box.querySelector<HTMLInputElement>('input[name="fieldName"]')?.focus(); }
      return;
    }
    if ('cancelField' in b.dataset) { draw(); void readCheck(); return; }
    const report = (r: RunResult, form: string) => after(form, r, 'Removed');
    if (b.dataset.removeShape) await report(await run('removeShape', { shape: b.dataset.removeShape }), 'shape');
    else if (b.dataset.removeField) {
      const iri = b.dataset.removeField;
      const r = await run('removeField', { field: iri });
      if (r.kind === 'update') unbound.delete(iri);
      await report(r, 'field');
    } else if (b.dataset.unbind) await report(await run('unbindField', { shape: b.dataset.unbind, field: b.dataset.field! }), 'bind');
  };
  await refresh();
}

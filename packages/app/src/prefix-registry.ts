import { html } from '@wrybill/render';
import { abbreviate, addMappings, conflicts, defaultMappings, effectivePrefixes, normaliseNamespace, validMapping, type PrefixMapping } from '@wrybill/core';
import { siteKey } from './base.ts';

/**
 * The prefix registry, kept in this browser (`wrybill.prefixes`), and the Abbreviate switch
 * (`wrybill.prefixes.abbreviate`, on by default). Pages show an IRI with `iriLink`: its prefixed
 * name when a prefix in force fits and Abbreviate is on, else the whole IRI, as a link to the IRI
 * with the IRI on hover. `showPrefixes` opens the registry. A `prefixeschange` event on window
 * says the registry or the switch changed, so a page can redraw.
 */

const KEY = siteKey('wrybill.prefixes');
const ABBR_KEY = 'wrybill.prefixes.abbreviate';

let registry: PrefixMapping[] | undefined;
let effective: Record<string, string> | undefined;

function read(): PrefixMapping[] {
  if (registry) return registry;
  let saved: PrefixMapping[] = [];
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { /* blocked or unreadable: start from the defaults */ }
  // The defaults are merged in on load, so a built-in prefix added later appears in an older registry.
  return (registry = addMappings(Array.isArray(saved) ? saved : [], defaultMappings()));
}

function write(next: PrefixMapping[]) {
  registry = next;
  effective = undefined;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* the registry stays for this page */ }
  dispatchEvent(new Event('prefixeschange'));
}

export const mappings = (): PrefixMapping[] => read();

/** The prefixes in force, as prefix → namespace. */
export const prefixes = (): Record<string, string> => (effective ??= effectivePrefixes(read()));

/** The Abbreviate switch, read from storage once and then kept here. */
let abbr: boolean | undefined;

export function abbreviating(): boolean {
  if (abbr === undefined) { try { abbr = localStorage.getItem(ABBR_KEY) !== 'false'; } catch { abbr = true; } }
  return abbr;
}

export function setAbbreviating(on: boolean) {
  abbr = on;
  try { localStorage.setItem(ABBR_KEY, String(on)); } catch { /* per page only */ }
  dispatchEvent(new Event('prefixeschange'));
}

/** Registers the prefixes a document declares, such as a Turtle file or an uploaded config.ttl. */
export function registerFrom(declared: Record<string, string>, from: string) {
  const add = Object.entries(declared).filter(([p]) => p).map(([prefix, namespace]) => ({ prefix, namespace, enabled: true, source: 'data' as const, from }));
  const next = addMappings(read(), add);
  if (next.length !== read().length) write(next);
}

/** An IRI as shown: its prefixed name when one is in force and Abbreviate is on, else the IRI. */
export const compact = (iri: string): string => {
  if (!abbreviating()) return iri;
  // A page draws the same IRIs again on every redraw: each name is worked out once per set of prefixes.
  const p = prefixes();
  if (namesFor !== p) { namesFor = p; names = new Map(); }
  let n = names.get(iri);
  if (n === undefined) names.set(iri, (n = abbreviate(iri, p) || iri));
  return n;
};
let names = new Map<string, string>();
let namesFor: Record<string, string> | undefined;

/** An IRI as a link to itself, with the IRI on hover; `text` replaces the shown name, such as a label. */
export const iriLink = (iri: string, text?: string) =>
  html`<a class="iri-link" href="${iri}" title="${iri}" target="_blank" rel="noopener">${text ?? compact(iri)}</a>`;

const SOURCE_LABEL: Record<string, string> = { default: 'Built in', data: 'From data', user: 'Added' };

/** Opens the registry: each mapping with its switch and source, an add row, and the Abbreviate switch. */
export function showPrefixes() {
  document.querySelector('dialog.prefix-dialog')?.remove();
  const d = document.createElement('dialog');
  d.className = 'prefix-dialog';
  document.body.append(d);
  const draw = () => {
    const bad = new Set(conflicts(read()));
    const rows = [...read()].sort((a, b) => a.prefix.localeCompare(b.prefix));
    d.innerHTML = String(html`<form method="dialog" class="pd">
      <header class="pd-head"><h2>Prefixes</h2>
        <label class="ix-check"><input type="checkbox" data-abbr${abbreviating() && html` checked`}> Abbreviate</label>
        <button class="link" value="close" aria-label="Close">Close</button>
      </header>
      <table class="pd-table"><thead><tr><th></th><th>Prefix</th><th>Namespace</th><th>Source</th><th></th></tr></thead><tbody>
        ${rows.map(m => { const i = read().indexOf(m); return html`<tr${bad.has(m) && html` class="pd-conflict" title="Conflicts with another mapping"`}>
          <td><input type="checkbox" aria-label="${`Use ${m.prefix}`}" data-on="${i}"${m.enabled && html` checked`}></td>
          <td class="mono">${m.prefix}</td><td class="mono pd-ns">${m.namespace}</td>
          <td class="muted" title="${m.from ?? ''}">${SOURCE_LABEL[m.source] ?? m.source}</td>
          <td>${m.source !== 'default' && html`<button type="button" class="link danger" data-del="${i}">Remove</button>`}</td>
        </tr>`; })}
      </tbody></table>
      <div class="pd-add">
        <input class="mono" name="prefix" aria-label="Prefix" size="8" autocomplete="off" spellcheck="false">
        <input class="mono" name="namespace" aria-label="Namespace" autocomplete="off" spellcheck="false">
        <button type="button" class="btn" data-add>Add</button>
      </div>
    </form>`);
  };
  d.onchange = e => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.abbr !== undefined) { setAbbreviating(t.checked); return; }
    if (t.dataset.on !== undefined) { const r = [...read()]; r[Number(t.dataset.on)] = { ...r[Number(t.dataset.on)], enabled: t.checked }; write(r); draw(); }
  };
  d.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.dataset.del !== undefined) { write(read().filter((_, i) => i !== Number(b.dataset.del))); draw(); }
    if (b.dataset.add !== undefined) {
      const f = d.querySelector('form')!;
      const prefix = (f.elements.namedItem('prefix') as HTMLInputElement).value.trim();
      const namespace = normaliseNamespace((f.elements.namedItem('namespace') as HTMLInputElement).value);
      if (!validMapping(prefix, namespace)) { (f.elements.namedItem(prefix ? 'namespace' : 'prefix') as HTMLInputElement).focus(); return; }
      write(addMappings(read(), [{ prefix, namespace, enabled: true, source: 'user' }]));
      draw();
    }
  };
  d.onclose = () => d.remove();
  draw();
  d.showModal();
}

/** For tests: forget the registry read from storage. */
export const resetPrefixes = () => { registry = undefined; effective = undefined; };

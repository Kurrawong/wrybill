import type { DefinitionApi, Row } from '@wrybill/core';
import { FIELD_FLAGS, IDX, type Field, type Hierarchy, type IndexDefinition, type Nested, type Occurrence, type Shape, type Step } from './index-definition.ts';

/**
 * The index definitions a definition store holds, read with the index-config library's
 * definition-* queries and put together from their rows. The page draws the builder from these
 * definitions; it does not walk the store's triples.
 */

/** The rows of each definition-* query, by the part of the definition they describe. */
export interface DefinitionRows {
  indexes: Row[];
  shapes: Row[];
  occurrences: Row[];
  nested: Row[];
  hierarchies: Row[];
  fields: Row[];
}

/** The Fuseki service name and TDB2 location of the configuration (definition-service). */
export interface ServiceSettings { name?: string; location?: string }

export const DEFINITION_QUERIES: Record<keyof DefinitionRows, string> = {
  indexes: 'definition-indexes', shapes: 'definition-shapes', occurrences: 'definition-occurrences',
  nested: 'definition-nested', hierarchies: 'definition-hierarchies', fields: 'definition-fields',
};

export async function readDefinitionRows(store: DefinitionApi): Promise<DefinitionRows> {
  const parts = Object.keys(DEFINITION_QUERIES) as (keyof DefinitionRows)[];
  const rows = await Promise.all(parts.map(p => store.select(DEFINITION_QUERIES[p])));
  return Object.fromEntries(parts.map((p, i) => [p, rows[i]])) as unknown as DefinitionRows;
}

/** Every SHACL-mode index the store holds, in the order definition-indexes gives. */
export async function readDefinitions(store: DefinitionApi): Promise<IndexDefinition[]> {
  return definitionsFromRows(await readDefinitionRows(store));
}

export async function readService(store: DefinitionApi): Promise<ServiceSettings> {
  const r = (await store.select('definition-service'))[0];
  return { name: r?.name?.value, location: r?.location?.value };
}

const v = (r: Row, k: string) => r[k]?.value;
const bool = (r: Row, k: string) => (r[k] ? r[k]!.value === 'true' : undefined);
const num = (r: Row, k: string) => Number(r[k]?.value ?? 0);

/** Rows grouped by one column, keeping the rows' order. */
function groupBy(rows: Row[], k: string): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const r of rows) {
    const key = v(r, k);
    if (key === undefined) continue;
    const l = out.get(key);
    if (l) l.push(r); else out.set(key, [r]);
  }
  return out;
}

/** The distinct values of a column, ordered by `position`. */
const ordered = (rows: Row[], k: string): string[] => {
  const seen = new Map<number, string>();
  for (const r of rows) if (r[k] && !seen.has(num(r, 'position'))) seen.set(num(r, 'position'), r[k]!.value);
  return [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([, x]) => x);
};

/** A path's steps from rows with `position`, `step` and `inverse`. */
const steps = (rows: Row[]): Step[] => {
  const seen = new Map<number, Step>();
  for (const r of rows) if (r.step && !seen.has(num(r, 'position'))) seen.set(num(r, 'position'), { iri: r.step.value, inverse: bool(r, 'inverse') === true });
  return [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s);
};

export function definitionsFromRows(rows: DefinitionRows): IndexDefinition[] {
  const occurrencesBy = new Map<string, Occurrence[]>();
  for (const [owner, ownerRows] of groupBy(rows.occurrences, 'owner')) {
    occurrencesBy.set(owner, [...groupBy(ownerRows, 'occurrence').values()].map(occRows => {
      const field = v(occRows[0], 'field') ?? '';
      if (occRows.some(r => r.alternative)) return { field, path: [], self: false, alternatives: ordered(occRows, 'alternative') };
      return { field, path: steps(occRows), self: bool(occRows[0], 'self') === true };
    }));
  }
  const hierarchiesBy = new Map<string, Hierarchy[]>();
  for (const [owner, ownerRows] of groupBy(rows.hierarchies, 'owner')) {
    hierarchiesBy.set(owner, [...groupBy(ownerRows, 'hierarchy').values()].map(hRows => {
      const dimension = v(hRows[0], 'dimension');
      return { ...(dimension ? { dimension } : {}), levels: ordered(hRows, 'level') };
    }));
  }
  const nestedBy = new Map<string, Nested[]>();
  for (const [shape, shapeRows] of groupBy(rows.nested, 'shape')) {
    nestedBy.set(shape, [...groupBy(shapeRows, 'nested').entries()].map(([iri, nRows]) => ({
      iri, joinPath: steps(nRows), occurrences: occurrencesBy.get(iri) ?? [], hierarchies: hierarchiesBy.get(iri) ?? [],
    })));
  }
  const fields: Field[] = rows.fields.map(r => {
    const flags: Field['flags'] = {};
    for (const [f] of FIELD_FLAGS) flags[f] = bool(r, f);
    return {
      iri: v(r, 'field')!, name: v(r, 'name') ?? '', type: (v(r, 'type') ?? IDX + 'TextField').replace(IDX, ''), flags,
      analyzer: v(r, 'analyzer'), queryAnalyzer: v(r, 'queryAnalyzer'), normalizer: v(r, 'normalizer'),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const shapesBy = groupBy(rows.shapes, 'index');
  return rows.indexes.map(r => {
    const iri = v(r, 'index')!;
    const shapeRows = shapesBy.get(iri) ?? [];
    const shapes: Shape[] = [...groupBy(shapeRows, 'shape').entries()]
      .sort((a, b) => num(a[1][0], 'position') - num(b[1][0], 'position'))
      .map(([shape, sRows]) => ({
        iri: shape,
        targetClasses: sRows.flatMap(x => (x.targetClass ? [x.targetClass.value] : [])),
        occurrences: occurrencesBy.get(shape) ?? [],
        hierarchies: hierarchiesBy.get(shape) ?? [],
        nested: nestedBy.get(shape) ?? [],
      }));
    return { iri, exists: true, directory: v(r, 'directory'), indexId: v(r, 'indexId'), storeValues: bool(r, 'storeValues'), shapes, fields };
  });
}

/** The class of each analyzer node the fields name, such as text:EdgeNGramAnalyzer, from definition-fields. */
export function analyzerClasses(rows: DefinitionRows): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows.fields) {
    for (const k of ['analyzer', 'queryAnalyzer', 'normalizer']) {
      const node = v(r, k), cls = v(r, `${k}Class`);
      if (node && cls && !out.has(node)) out.set(node, cls);
    }
  }
  return out;
}

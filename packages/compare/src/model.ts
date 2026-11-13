/**
 * The data a comparison view reads: observations, each placed by one value per dimension and
 * carrying numeric measures. It is the shape of an RDF Data Cube data set (qb:Observation with
 * its dimension and measure properties) read into memory, and holds nothing specific to any
 * one kind of result: benchmark timings, test scores and survey counts all fit.
 */

/** One value of a dimension. `href` links the value to where it is defined. */
export interface DimensionValue {
  value: string;
  label: string;
  href?: string;
  /** Position when the dimension is listed; values without one sort by label. */
  order?: number;
  /** A CSS colour for this value wherever it is drawn as a series or a column; otherwise one by position. */
  colour?: string;
}

export interface Dimension {
  key: string;
  label: string;
  values: DimensionValue[];
}

export interface Measure {
  key: string;
  label: string;
  /** Shown after a number, such as "ms". */
  unit?: string;
  /** Which way is better, for marking the best cell in a row. Omitted when neither is. */
  better?: 'lower' | 'higher';
  /** Digits after the decimal point when shown. */
  digits?: number;
}

export interface Observation {
  /** Dimension key to dimension value. */
  at: Record<string, string>;
  /** Measure key to number; null when the observation has no value, such as a failed run. */
  values: Record<string, number | null>;
  /** Where the observation is recorded, for a link from a drill-down. */
  href?: string;
}

export interface Comparison {
  dimensions: Dimension[];
  measures: Measure[];
  observations: Observation[];
}

export const dimension = (c: Comparison, key: string): Dimension => {
  const d = c.dimensions.find(x => x.key === key);
  if (!d) throw new Error(`No dimension ${key}`);
  return d;
};

export const measure = (c: Comparison, key: string): Measure => {
  const m = c.measures.find(x => x.key === key);
  if (!m) throw new Error(`No measure ${key}`);
  return m;
};

/** The dimension's values in display order. */
export const ordered = (d: Dimension): DimensionValue[] =>
  [...d.values].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.label.localeCompare(b.label));

/** The observations whose dimension values match every entry of `where`. */
export const select = (c: Comparison, where: Record<string, string | undefined>): Observation[] =>
  c.observations.filter(o => Object.entries(where).every(([k, v]) => v === undefined || o.at[k] === v));

/** Observations grouped by the values of the given dimensions, keyed by those values joined with a tab. */
export function groupBy(observations: Observation[], keys: string[]): Map<string, Observation[]> {
  const groups = new Map<string, Observation[]>();
  for (const o of observations) {
    const k = keys.map(key => o.at[key] ?? '').join('\t');
    const list = groups.get(k);
    if (list) list.push(o); else groups.set(k, [o]);
  }
  return groups;
}

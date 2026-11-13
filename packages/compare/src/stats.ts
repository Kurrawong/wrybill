/** Summary statistics over the numbers of one group of observations. Failures (null) are counted, not averaged. */

export type Statistic = 'median' | 'p90' | 'p95' | 'p99' | 'mean' | 'min' | 'max' | 'count' | 'failures';

export const STATISTICS: { key: Statistic; label: string }[] = [
  { key: 'median', label: 'Median' },
  { key: 'p95', label: 'p95' },
  { key: 'p90', label: 'p90' },
  { key: 'p99', label: 'p99' },
  { key: 'mean', label: 'Mean' },
  { key: 'min', label: 'Min' },
  { key: 'max', label: 'Max' },
  { key: 'count', label: 'Count' },
  { key: 'failures', label: 'Failures' },
];

/**
 * The q-quantile by nearest rank: the smallest value with at least q of the values at or
 * below it. Undefined for no values.
 */
export function quantile(values: number[], q: number): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(q * sorted.length));
  return sorted[rank - 1];
}

export function statistic(values: (number | null)[], s: Statistic): number | undefined {
  const ok = values.filter((v): v is number => v !== null && Number.isFinite(v));
  switch (s) {
    case 'count': return values.length;
    case 'failures': return values.length - ok.length;
    case 'median': return quantile(ok, 0.5);
    case 'p90': return quantile(ok, 0.9);
    case 'p95': return quantile(ok, 0.95);
    case 'p99': return quantile(ok, 0.99);
    case 'mean': return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : undefined;
    case 'min': return ok.length ? Math.min(...ok) : undefined;
    case 'max': return ok.length ? Math.max(...ok) : undefined;
  }
}

/** Minimum, quartiles and maximum, for a box plot. */
export function fiveNumbers(values: number[]): [number, number, number, number, number] | undefined {
  if (!values.length) return undefined;
  return [Math.min(...values), quantile(values, 0.25)!, quantile(values, 0.5)!, quantile(values, 0.75)!, Math.max(...values)];
}

export function formatNumber(n: number | undefined, digits = 1): string {
  if (n === undefined) return '–';
  if (Math.abs(n) >= 1000) return Math.round(n).toLocaleString('en');
  return n.toFixed(digits);
}

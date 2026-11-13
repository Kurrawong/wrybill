import { describe, expect, it } from 'vitest';
import { groupBy, matrixData, quantile, select, statistic, type Comparison } from '@wrybill/compare';

const c: Comparison = {
  dimensions: [
    { key: 'task', label: 'Task', values: [{ value: 't1', label: 'T1', order: 0 }, { value: 't2', label: 'T2', order: 1 }] },
    { key: 'store', label: 'Store', values: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
  ],
  measures: [{ key: 'ms', label: 'Duration', unit: 'ms', better: 'lower' }],
  observations: [
    { at: { task: 't1', store: 'a' }, values: { ms: 10 } },
    { at: { task: 't1', store: 'a' }, values: { ms: 30 } },
    { at: { task: 't1', store: 'b' }, values: { ms: 40 } },
    { at: { task: 't2', store: 'b' }, values: { ms: null } },
  ],
};

describe('statistics', () => {
  it('takes quantiles by nearest rank', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2);
    expect(quantile([1, 2, 3, 4], 0.95)).toBe(4);
    expect(quantile([], 0.5)).toBeUndefined();
  });
  it('counts failures and leaves them out of the median', () => {
    expect(statistic([5, null, 7], 'failures')).toBe(1);
    expect(statistic([5, null, 7], 'median')).toBe(5);
  });
});

describe('model', () => {
  it('selects and groups by dimension values', () => {
    expect(select(c, { store: 'a' })).toHaveLength(2);
    expect([...groupBy(c.observations, ['task']).keys()]).toEqual(['t1', 't2']);
  });
});

describe('matrix', () => {
  it('marks the best cell in a row and gives the others their ratio to it', () => {
    const [t1, t2] = matrixData(c, { rows: 'task', cols: 'store', measure: 'ms', statistic: 'median' });
    expect(t1.cells.map(x => [x.value, x.best, x.ratio])).toEqual([[10, true, undefined], [40, false, 4]]);
    expect(t2.cells.map(x => x.value)).toEqual([undefined, undefined]);
  });
});

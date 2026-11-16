import { html, svg, nothing, type TemplateResult } from 'lit-html';
import { dimension, measure, ordered, select, type Comparison, type DimensionValue } from './model.ts';
import { fiveNumbers, formatNumber, statistic, type Statistic } from './stats.ts';

/** Width for a chart's row labels: enough for the longest at 11px, within limits. */
const labelWidth = (labels: string[]): number => Math.min(280, Math.max(60, 16 + 6.4 * Math.max(0, ...labels.map(l => l.length))));

const link = (v: DimensionValue | undefined, fallback: string): TemplateResult =>
  v?.href ? html`<a href=${v.href}>${v.label}</a>` : html`${v?.label ?? fallback}`;

/** The colour token for the i-th series, cycling through wrybill's categorical palette. */
export const seriesColour = (i: number): string => `var(--wb-b${i % 8})`;

/** A value's own colour, or the palette colour for its position. */
const colourOf = (v: DimensionValue, i: number): string => v.colour ?? seriesColour(i);

const swatch = (colour: string): TemplateResult => html`<span class="wb-cmp-swatch" style=${`background:${colour}`}></span>`;

export interface MatrixOptions {
  rows: string;
  cols: string;
  measure: string;
  statistic: Statistic;
  /** Fixed values for the other dimensions. */
  where?: Record<string, string | undefined>;
  /** A link for a cell, such as to a page about that row and column. */
  cellHref?: (row: string, col: string) => string | undefined;
  /** More content under a cell's number. */
  cellNote?: (row: string, col: string) => TemplateResult | typeof nothing;
  /** More columns after the compared ones, one cell per row. */
  extra?: { label: string; title?: string; cell: (row: string) => TemplateResult | string }[];
  /** Tint each cell by how far it is from the best in its row, on a log scale up to `heat` times worse. */
  heat?: number;
  /** Show each cell's ratio to the best in its row (default true). */
  ratio?: boolean;
}

export interface MatrixCell {
  col: DimensionValue;
  value: number | undefined;
  /** True for the best defined value in the row, when the measure says which way is better and the row has more than one value. */
  best: boolean;
  /** How many times worse than the row's best, for cells that are not the best. */
  ratio: number | undefined;
}

/** The numbers of a matrix: for each row value, a cell per column value. */
export function matrixData(c: Comparison, o: Pick<MatrixOptions, 'rows' | 'cols' | 'measure' | 'statistic' | 'where'>):
  { row: DimensionValue; cells: MatrixCell[] }[] {
  const cols = ordered(dimension(c, o.cols));
  const m = measure(c, o.measure);
  const base = select(c, o.where ?? {});
  return ordered(dimension(c, o.rows)).map(row => {
    const values = cols.map(col => statistic(
      base.filter(x => x.at[o.rows] === row.value && x.at[o.cols] === col.value).map(x => x.values[o.measure] ?? null), o.statistic));
    const defined = values.filter((v): v is number => v !== undefined);
    const best = !m.better || defined.length < 2 ? undefined : m.better === 'lower' ? Math.min(...defined) : Math.max(...defined);
    return {
      row,
      cells: cols.map((col, i) => {
        const v = values[i];
        const isBest = best !== undefined && v === best;
        const ratio = best !== undefined && v !== undefined && !isBest && best !== 0 && v !== 0
          ? (m.better === 'lower' ? v / best : best / v) : undefined;
        return { col, value: v, best: isBest, ratio };
      }),
    };
  });
}

/**
 * A table with one dimension's values as rows and another's as columns. Each cell holds a
 * statistic of a measure over the observations at that row and column. When the measure says
 * which way is better, the best cell in each row is marked and the others show their ratio to it.
 */
export function matrix(c: Comparison, o: MatrixOptions): TemplateResult {
  const cols = ordered(dimension(c, o.cols));
  const m = measure(c, o.measure);
  const tint = (ratio: number | undefined) => {
    if (!o.heat || ratio === undefined) return '';
    const t = Math.min(1, Math.log(ratio) / Math.log(o.heat));
    return `background: color-mix(in srgb, var(--wb-warn) ${Math.round(t * 28)}%, transparent)`;
  };
  return html`<table class="wb-cmp-matrix">
    <thead><tr><th scope="col"></th>${cols.map((col, i) => html`<th scope="col">${col.colour ? swatch(colourOf(col, i)) : nothing}${link(col, col.value)}</th>`)}
      ${(o.extra ?? []).map(e => html`<th scope="col" class="wb-cmp-extra" title=${e.title ?? nothing}>${e.label}</th>`)}</tr></thead>
    <tbody>${matrixData(c, o).map(({ row, cells }) => html`<tr><th scope="row">${link(row, row.value)}</th>${cells.map(cell => {
      const href = o.cellHref?.(row.value, cell.col.value);
      const number = html`${formatNumber(cell.value, m.digits)}${cell.value !== undefined && m.unit ? html`<span class="wb-cmp-unit"> ${m.unit}</span>` : nothing}`;
      return html`<td class=${cell.best ? 'wb-cmp-best' : ''} style=${cell.best ? '' : tint(cell.ratio)}>
        ${href ? html`<a href=${href}>${number}</a>` : number}
        ${cell.ratio !== undefined && o.ratio !== false ? html`<span class="wb-cmp-ratio" title="Relative to the best in this row">×${formatNumber(cell.ratio, cell.ratio < 10 ? 1 : 0)}</span>` : nothing}
        ${o.cellNote ? o.cellNote(row.value, cell.col.value) : nothing}</td>`;
    })}${(o.extra ?? []).map(e => html`<td class="wb-cmp-extra">${e.cell(row.value)}</td>`)}</tr>`)}</tbody></table>`;
}

export interface DistributionOptions {
  /** One row of the chart per value of this dimension. */
  group: string;
  /** One colour per value of this dimension, drawn side by side within a row. */
  series?: string;
  measure: string;
  where?: Record<string, string | undefined>;
  /** Log scale, for values that span orders of magnitude. */
  log?: boolean;
}

/**
 * The spread of a measure: for each group (and series within it) a box from the first to the
 * third quartile, a line at the median, whiskers to the minimum and maximum, and a dot per
 * observation.
 */
export function distribution(c: Comparison, o: DistributionOptions): TemplateResult {
  const groups = ordered(dimension(c, o.group));
  const series = o.series ? ordered(dimension(c, o.series)) : [{ value: '', label: '' }];
  const m = measure(c, o.measure);
  const base = select(c, o.where ?? {});
  const rows = groups.flatMap(g => series.map((s, si) => ({
    g, s, si,
    values: base.filter(x => x.at[o.group] === g.value && (!o.series || x.at[o.series] === s.value))
      .map(x => x.values[o.measure]).filter((v): v is number => v !== null && v !== undefined),
  }))).filter(r => r.values.length);
  const all = rows.flatMap(r => r.values);
  if (!all.length) return html`<p class="wb-cmp-empty">–</p>`;
  const lo = o.log ? Math.max(Math.min(...all), 1e-3) : 0;
  const hi = Math.max(...all) * 1.05 || 1;
  const width = 720, left = labelWidth(groups.map(g => g.label)), right = 16, rowH = 14, gap = 6, top = 8;
  const scale = (v: number) => {
    const t = o.log ? (Math.log10(Math.max(v, lo)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo) || 1) : (v - lo) / (hi - lo);
    return left + t * (width - left - right);
  };
  let y = top;
  const marks = groups.map(g => {
    const own = rows.filter(r => r.g.value === g.value);
    if (!own.length) return nothing;
    const y0 = y;
    const parts = own.map(r => {
      const cy = y + rowH / 2;
      y += rowH;
      const [mn, q1, med, q3, mx] = fiveNumbers(r.values)!;
      const colour = o.series ? colourOf(r.s as DimensionValue, r.si) : (r.g.colour ?? seriesColour(0));
      return svg`<g><title>${r.g.label}${r.s.label ? ` · ${r.s.label}` : ''}: median ${formatNumber(med, m.digits)}${m.unit ? ` ${m.unit}` : ''}, n=${r.values.length}</title>
        <line x1=${scale(mn)} x2=${scale(mx)} y1=${cy} y2=${cy} stroke=${colour} stroke-width="1" />
        <rect x=${scale(q1)} y=${cy - 5} width=${Math.max(1, scale(q3) - scale(q1))} height="10" fill=${colour} fill-opacity="0.25" stroke=${colour} />
        <line x1=${scale(med)} x2=${scale(med)} y1=${cy - 6} y2=${cy + 6} stroke=${colour} stroke-width="2" />
        ${r.values.map(v => svg`<circle cx=${scale(v)} cy=${cy} r="1.6" fill=${colour} fill-opacity="0.6" />`)}</g>`;
    });
    y += gap;
    return svg`<text x=${left - 8} y=${y0 + (own.length * rowH) / 2 + 4} text-anchor="end" class="wb-cmp-axis">${g.label}</text>${parts}`;
  });
  const ticks = o.log
    ? Array.from({ length: Math.floor(Math.log10(hi)) - Math.ceil(Math.log10(lo)) + 1 }, (_, i) => 10 ** (Math.ceil(Math.log10(lo)) + i))
    : Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const height = y + 22;
  return html`<figure class="wb-cmp-chart">
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label=${`${m.label} by ${dimension(c, o.group).label}`}>
      ${ticks.map(t => svg`<line x1=${scale(t)} x2=${scale(t)} y1=${top} y2=${height - 18} class="wb-cmp-grid" />
        <text x=${scale(t)} y=${height - 4} text-anchor="middle" class="wb-cmp-axis">${formatNumber(t, t < 1 ? 2 : 0)}</text>`)}
      ${marks}
    </svg>
    ${o.series ? legend(series) : nothing}
    <figcaption>${m.label}${m.unit ? ` (${m.unit}${o.log ? ', log scale' : ''})` : ''}</figcaption>
  </figure>`;
}

export interface BarsOptions {
  group: string;
  series: string;
  measure: string;
  statistic: Statistic;
  where?: Record<string, string | undefined>;
  log?: boolean;
}

/** Horizontal bars of a statistic, one bar per series value, grouped by another dimension's values. */
export function bars(c: Comparison, o: BarsOptions): TemplateResult {
  const series = ordered(dimension(c, o.series));
  const m = measure(c, o.measure);
  const base = select(c, o.where ?? {});
  const v = (g: string, s: string) =>
    statistic(base.filter(x => x.at[o.group] === g && x.at[o.series] === s).map(x => x.values[o.measure] ?? null), o.statistic);
  const groups = ordered(dimension(c, o.group)).filter(g => series.some(s => v(g.value, s.value) !== undefined));
  const values = groups.flatMap(g => series.map(s => v(g.value, s.value))).filter((x): x is number => x !== undefined);
  if (!values.length) return html`<p class="wb-cmp-empty">–</p>`;
  const hi = Math.max(...values) * 1.1 || 1;
  const lo = o.log ? Math.max(Math.min(...values) / 2, 1e-3) : 0;
  const width = 720, left = labelWidth(groups.map(g => g.label)), right = 70, barH = 10, gap = 8;
  const scale = (x: number) => o.log
    ? (Math.log10(Math.max(x, lo)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo) || 1) * (width - left - right)
    : (x / hi) * (width - left - right);
  let y = 4;
  // A group takes one slot per series that has a value, so its label sits beside the bars drawn.
  const marks = groups.map(g => {
    const y0 = y;
    const own = series.map((s, si) => ({ s, si, x: v(g.value, s.value) })).filter((r): r is { s: DimensionValue; si: number; x: number } => r.x !== undefined);
    const parts = own.map(({ s, si, x }) => {
      const yy = y;
      y += barH + 2;
      return svg`<g><title>${g.label} · ${s.label}: ${formatNumber(x, m.digits)}${m.unit ? ` ${m.unit}` : ''}</title>
        <rect x=${left} y=${yy} width=${Math.max(1, scale(x))} height=${barH} rx="2" fill=${colourOf(s, si)} />
        <text x=${left + scale(x) + 4} y=${yy + barH - 1} class="wb-cmp-axis wb-cmp-value">${formatNumber(x, m.digits)}</text></g>`;
    });
    y += gap;
    return svg`<text x=${left - 8} y=${y0 + (own.length * (barH + 2) - 2) / 2 + 4} text-anchor="end" class="wb-cmp-axis">${g.label}</text>${parts}`;
  });
  return html`<figure class="wb-cmp-chart">
    <svg viewBox="0 0 ${width} ${y}" role="img" aria-label=${`${m.label} by ${dimension(c, o.group).label}`}>${marks}</svg>
    ${legend(series)}
    <figcaption>${m.label}, ${o.statistic}${m.unit ? ` (${m.unit}${o.log ? ', log scale' : ''})` : ''}</figcaption>
  </figure>`;
}

const legend = (series: DimensionValue[]): TemplateResult =>
  html`<ul class="wb-cmp-legend">${series.map((s, i) => html`<li>${swatch(colourOf(s, i))}${link(s, s.value)}</li>`)}</ul>`;

export interface TextItem {
  title: string;
  /** Short facts about the item, shown after the title and outside its link. */
  meta?: string;
  href?: string;
  text: string;
}

export interface SideBySideOptions {
  /**
   * Draws one item's text, such as a code editor or highlighted markup. A DOM node may be
   * returned; reuse the same node for the same text to keep its state across redraws.
   * Without it the text is a plain `pre` block.
   */
  renderText?: (item: TextItem) => unknown;
}

/** Columns of text blocks side by side, such as the queries each system needs for the same task. */
export function sideBySide(columns: { label: string; href?: string; items: TextItem[] }[], options: SideBySideOptions = {}): TemplateResult {
  return html`<div class="wb-cmp-columns" style=${`--wb-cmp-cols:${columns.length}`}>${columns.map(col => html`
    <section>
      <h3>${col.href ? html`<a href=${col.href}>${col.label}</a>` : col.label} <span class="wb-cmp-count">${col.items.length}</span></h3>
      ${col.items.map(item => html`<details open>
        <summary>${item.href ? html`<a href=${item.href}>${item.title}</a>` : item.title}${item.meta ? html`<span class="wb-cmp-meta">${item.meta}</span>` : nothing}</summary>
        ${options.renderText ? options.renderText(item) : html`<pre><code>${item.text}</code></pre>`}</details>`)}
    </section>`)}</div>`;
}

/**
 * One select per dimension. `state` holds the chosen value per dimension (undefined for all);
 * `onChange` receives the new state.
 */
export function filters(c: Comparison, keys: string[], state: Record<string, string | undefined>,
  onChange: (next: Record<string, string | undefined>) => void, allLabel = 'All'): TemplateResult {
  return html`<div class="wb-cmp-filters">${keys.map(k => {
    const d = dimension(c, k);
    return html`<label>${d.label}
      <select @change=${(e: Event) => onChange({ ...state, [k]: (e.target as HTMLSelectElement).value || undefined })}>
        ${d.values.length > 1 || !state[k] ? html`<option value="" ?selected=${!state[k]}>${allLabel}</option>` : nothing}
        ${ordered(d).map(v => html`<option value=${v.value} ?selected=${state[k] === v.value}>${v.label}</option>`)}
      </select></label>`;
  })}</div>`;
}

/** Reads filter state from URL search parameters named after the dimension keys. */
export const readState = (params: URLSearchParams, keys: string[]): Record<string, string | undefined> =>
  Object.fromEntries(keys.map(k => [k, params.get(k) ?? undefined]));

/** Writes filter state to URL search parameters, leaving out dimensions set to all. */
export function writeState(params: URLSearchParams, state: Record<string, string | undefined>): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [k, v] of Object.entries(state)) {
    if (v === undefined) next.delete(k); else next.set(k, v);
  }
  return next;
}

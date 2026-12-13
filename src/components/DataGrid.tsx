import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DATE_OPS, NUMBER_FILTER_HELP, compareValues, emptyFilter, isActive, matches, summarizeQty,
  type ColumnType, type DateOp, type FilterValue, type QtyValue,
} from '../lib/grid';
import { formatDate } from '../lib/format';
import { formatQty } from '../lib/quantity';
import { allocateWidths, type ColumnNeed } from '../lib/columnWidths';

export interface Column<T> {
  id: string;
  header: string;
  /** Decides the filter: text contains, number / qty compare, date on / from / until. */
  type: ColumnType;
  /** The value filtered and sorted on. Dates as ISO strings. */
  value: (row: T) => string | number | null | undefined;
  /** What the cell shows; defaults to the value. */
  render?: (row: T) => ReactNode;
  className?: string;
  /**
   * Not used for sizing any more: every column's width follows its widest
   * text (see allocateWidths). Kept so the column lists need not change.
   */
  width?: number;
  /** qty columns: the quantity with its unit, for the Kg total (sheets weighed). */
  qty?: (row: T) => QtyValue;
  /** Count each key once in the total, e.g. an item's stock shown on several lines. */
  distinctBy?: (row: T) => string | number;
  /** number columns: add up in the summary. */
  sum?: boolean;
  /** False for action columns: no filter, no sort. */
  filterable?: boolean;
}

interface Props<T> {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string | undefined;
  /** Client-side paging with these page sizes; none = every row. */
  pageSizes?: number[];
  emptyText?: string;
  /** What a row is called in the count, e.g. "line". */
  noun?: string;
  /** Hide the summary row (it is on by default). */
  noSummary?: boolean;
  /** Hide the filter row, for one-row grids. */
  noFilters?: boolean;
  /** Show at most this many rows; the rest scroll inside the grid, under its fixed header and totals. */
  maxRows?: number;
  /**
   * The columns (by id) a narrow screen, such as a tablet held upright, shows;
   * a link above the grid shows the rest. None: every column, always.
   */
  uprightColumns?: string[];
}

type Sort = { id: string; dir: 1 | -1 } | null;

/** Narrower than this (a tablet held upright, a phone), a grid with upright columns shows only those. */
const UPRIGHT_WIDTH = 900;

/**
 * The table every tab uses. Every column is always visible: the window width
 * is shared in proportion to each column's widest text and long text wraps
 * (see allocateWidths), and
 * its header and filter row stay at the top while the page scrolls. A filter
 * under each header matches its data type, a header click sorts, and the
 * totals row gives the row count and, for quantity columns, the total in Kg
 * (sheets weighed in; Nos, Ltr, Mtr and other units left out). Filters and
 * totals always cover every matching row, not just the page.
 */
export function DataGrid<T>({ rows, columns, rowKey, onRowClick, rowClassName, pageSizes, emptyText, noun = 'row', noSummary, noFilters, maxRows, uprightColumns }: Props<T>) {
  const [filters, setFilters] = useState<Record<string, FilterValue>>({});
  const [sort, setSort] = useState<Sort>(null);
  const [pageSize, setPageSize] = useState(pageSizes?.[0] ?? Infinity);
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const active = columns.filter((c) => isActive(filters[c.id]));
    let out = active.length ? rows.filter((r) => active.every((c) => matches(c.value(r), filters[c.id]!))) : rows;
    if (sort) {
      const col = columns.find((c) => c.id === sort.id);
      if (col) out = [...out].sort((a, b) => sort.dir * compareValues(col.value(a), col.value(b)));
    }
    return out;
  }, [rows, columns, filters, sort]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  useEffect(() => setPage(1), [filters, pageSize, rows]);
  const current = Math.min(page, pages);
  const shown = Number.isFinite(pageSize) ? filtered.slice((current - 1) * pageSize, current * pageSize) : filtered;
  const anyFilter = columns.some((c) => isActive(filters[c.id]));

  // Every column is visible: the grid's width is shared between the columns
  // in proportion to each one's widest text (all matching rows, not just the
  // page, so widths do not jump between pages), and long text wraps.
  const boxRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const check = () => setBoxWidth(box.clientWidth);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  // A tablet held upright (or a phone): only the main columns, unless asked for all.
  const [showAll, setShowAll] = useState(false);
  const narrow = boxWidth > 0 && boxWidth < UPRIGHT_WIDTH;
  const visible = useMemo(() => {
    if (!narrow || showAll || !uprightColumns?.length) return columns;
    const keep = new Set(uprightColumns);
    const out = columns.filter((c) => keep.has(c.id));
    return out.length ? out : columns;
  }, [narrow, showAll, uprightColumns, columns]);
  const hiddenCount = narrow && uprightColumns?.length ? columns.length - columns.filter((c) => uprightColumns.includes(c.id)).length : 0;

  const [widths, setWidths] = useState<number[] | null>(null);
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table || !boxWidth) return;
    setWidths(allocateWidths(measureColumns(table, visible, filtered), boxWidth));
  }, [boxWidth, visible, filtered]);

  // maxRows: the scroll box is as tall as the header, maxRows body rows and the totals.
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!maxRows || !table) return;
    const rowH = table.tBodies[0]?.rows[0]?.offsetHeight || 20;
    setMaxHeight((table.tHead?.offsetHeight ?? 0) + rowH * maxRows + (table.tFoot?.offsetHeight ?? 0) + 1);
  }, [maxRows, shown.length, visible, noSummary, noFilters, widths]);

  const setFilter = (id: string, f: FilterValue) => setFilters((s) => ({ ...s, [id]: f }));
  const toggleSort = (id: string) =>
    setSort((s) => (s?.id !== id ? { id, dir: 1 } : s.dir === 1 ? { id, dir: -1 } : null));

  return (
    <div className="data-grid">
      {anyFilter && (
        <div className="filter-note">
          {columns.filter((c) => isActive(filters[c.id])).map((c) => c.header).join(', ')} filtered.{' '}
          <button type="button" className="btn btn-small btn-ghost link" onClick={() => setFilters({})}>Clear filters</button>
        </div>
      )}
      {hiddenCount > 0 && (
        <div className="filter-note">
          {showAll ? `All ${columns.length} columns.` : `Main ${visible.length} of ${columns.length} columns.`}{' '}
          <button type="button" className="btn btn-small btn-ghost link" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show fewer columns' : 'Show all columns'}
          </button>
        </div>
      )}
      <div
        ref={boxRef}
        className={maxRows ? 'grid-scroll' : undefined}
        style={maxRows ? { maxHeight } : undefined}
      >
        <table ref={tableRef} className={`erp-grid${onRowClick ? ' clickable' : ''}`}>
          {widths && widths.length === visible.length && (
            <colgroup>
              {visible.map((c, i) => <col key={c.id} style={{ width: `${((widths[i]! / boxWidth) * 100).toFixed(3)}%` }} />)}
            </colgroup>
          )}
          <thead>
            <tr>
              {visible.map((c) => {
                const sortable = c.filterable !== false;
                const dir = sort?.id === c.id ? sort.dir : 0;
                return (
                  <th
                    key={c.id}
                    className={[isNumeric(c.type) ? 'num' : '', sortable ? 'sortable' : ''].join(' ').trim() || undefined}
                    onClick={sortable ? () => toggleSort(c.id) : undefined}
                    aria-sort={dir === 1 ? 'ascending' : dir === -1 ? 'descending' : undefined}
                    title={sortable ? `${c.header}: click to sort` : c.header}
                  >
                    {c.header}
                    {dir !== 0 && <span className="sort-mark">{dir === 1 ? ' ▲' : ' ▼'}</span>}
                  </th>
                );
              })}
            </tr>
            {!noFilters && (
              <tr className="filter-row">
                {visible.map((c) => (
                  <th key={c.id}>
                    {c.filterable !== false && (
                      <FilterInput type={c.type} header={c.header} value={filters[c.id] ?? emptyFilter(c.type)} onChange={(f) => setFilter(c.id, f)} />
                    )}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr
                key={rowKey(r)}
                className={rowClassName?.(r)}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
                          e.preventDefault();
                          onRowClick(r);
                        }
                      }
                    : undefined
                }
              >
                {visible.map((c) => (
                  <td
                    key={c.id}
                    className={[c.className, isNumeric(c.type) ? 'num' : ''].filter(Boolean).join(' ') || undefined}
                    title={hoverText(c, r)}
                  >
                    {c.render ? c.render(r) : defaultCell(c, r)}
                  </td>
                ))}
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={visible.length} className="empty">
                  {rows.length && anyFilter ? 'No row matches the filters.' : emptyText ?? 'Nothing to show.'}
                </td>
              </tr>
            )}
          </tbody>
          {!noSummary && filtered.length > 0 && (
            <tfoot>
              <tr className="summary-row">
                {visible.map((c, i) => (
                  <td key={c.id} className={isNumeric(c.type) ? 'num' : undefined}>
                    {i === 0 ? (
                      <span className="summary-count">
                        {filtered.length.toLocaleString('en-IN')} {filtered.length === 1 ? noun : plural(noun)}
                        {anyFilter && <span className="muted"> of {rows.length.toLocaleString('en-IN')}</span>}
                      </span>
                    ) : (
                      <ColumnSummary column={c} rows={filtered} />
                    )}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {pageSizes && (
        <div className="pager">
          <span className="page-sizes">
            {pageSizes.map((n) => (
              <button key={n} type="button" className={`btn btn-small${n === pageSize ? ' active' : ''}`} onClick={() => setPageSize(n)} aria-pressed={n === pageSize}>
                {n}
              </button>
            ))}
          </span>
          <button type="button" className="btn btn-small" disabled={current <= 1} onClick={() => setPage(current - 1)}>← Previous</button>
          <span className="small">Page {current} of {pages}</span>
          <button type="button" className="btn btn-small" disabled={current >= pages} onClick={() => setPage(current + 1)}>Next →</button>
        </div>
      )}
    </div>
  );
}

/** The text a cell shows, for sizing its column. */
function cellText<T>(c: Column<T>, r: T): string {
  const v = c.value(r);
  if (v === null || v === undefined) return '';
  if (c.type === 'date') return formatDate(String(v));
  return isNumeric(c.type) && typeof v === 'number' ? formatQty(v) : String(v);
}

const textWidths = new Map<string, number>();
let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Width of the text in the font, cached: grids re-measure on every filter. */
function textWidth(text: string, font: string): number {
  if (!text) return 0;
  const key = `${font}|${text}`;
  let w = textWidths.get(key);
  if (w === undefined) {
    if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d');
    if (!measureCtx) return text.length * 7;
    measureCtx.font = font;
    w = measureCtx.measureText(text).width;
    if (textWidths.size > 50000) textWidths.clear();
    textWidths.set(key, w);
  }
  return w;
}

function fontOf(el: Element): string {
  const s = getComputedStyle(el);
  return `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
}

function paddingOf(el: Element): number {
  const s = getComputedStyle(el);
  return (parseFloat(s.paddingLeft) || 0) + (parseFloat(s.paddingRight) || 0) + 2;
}

/**
 * Each column's widest text and longest word, in the fonts the grid draws them
 * with (read from the first header and body cells). Columns without text (row
 * actions) take the width their content draws at.
 */
function measureColumns<T>(table: HTMLTableElement, columns: Column<T>[], rows: T[]): ColumnNeed[] {
  const heads = table.tHead?.rows[0]?.cells;
  const body = table.tBodies[0];
  const first = body?.rows[0]?.cells.length === columns.length ? body.rows[0].cells : null;
  return columns.map((c, i) => {
    const th = heads?.[i];
    const td = first?.[i];
    const headFont = th ? fontOf(th) : '600 11px sans-serif';
    const headPad = th ? paddingOf(th) : 10;
    const headWord = Math.max(0, ...c.header.split(/\s+/).map((w) => textWidth(w, headFont))) + headPad;
    if (c.filterable === false) {
      let drawn = 0;
      for (const tr of Array.from(body?.rows ?? [])) {
        const content = tr.cells[i]?.firstElementChild;
        if (content) drawn = Math.max(drawn, content.getBoundingClientRect().width);
      }
      return { max: 0, min: 0, fixed: Math.max(headWord, drawn + (td ? paddingOf(td) : 10)) };
    }
    const font = td ? fontOf(td) : headFont.replace(/^(\S+) \S+/, '$1 400');
    const pad = td ? paddingOf(td) : 10;
    let max = 0;
    let min = 0;
    const seen = new Set<string>();
    for (const r of rows) {
      const text = cellText(c, r);
      if (!text || seen.has(text)) continue;
      seen.add(text);
      max = Math.max(max, textWidth(text, font));
      for (const word of text.split(/\s+/)) {
        for (const piece of word.split(BREAK_AFTER)) min = Math.max(min, textWidth(piece, font));
      }
    }
    return { max: Math.max(max + pad, headWord), min: Math.max(min + pad, headWord) };
  });
}

/** Kg totals to 2 decimals: grams are noise in a total. */
function formatKg(kg: number): string {
  return kg.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function plural(noun: string) {
  return /(s|x|ch|sh)$/.test(noun) ? `${noun}es` : `${noun}s`;
}

function isNumeric(type: ColumnType) {
  return type === 'number' || type === 'qty';
}

function defaultCell<T>(c: Column<T>, r: T): ReactNode {
  const v = c.value(r);
  if (v === null || v === undefined) return '';
  if (isNumeric(c.type) && typeof v === 'number') return formatQty(v);
  return withBreaks(c.type === 'date' ? formatDate(String(v)) : String(v));
}

/** Codes such as IS2213/26-27 or J09213_26_27 may wrap after / and _ (and nowhere else inside them). */
const BREAK_AFTER = /(?<=[/_])/;

function withBreaks(text: string): ReactNode {
  const parts = text.split(BREAK_AFTER);
  if (parts.length < 2) return text;
  return parts.map((p, i) => (i ? [<wbr key={i} />, p] : p));
}

/** The full value on hover, since cells are cut short to fit. */
function hoverText<T>(c: Column<T>, r: T): string | undefined {
  if (c.filterable === false) return undefined;
  const v = c.value(r);
  if (v === null || v === undefined || v === '') return undefined;
  if (c.type === 'date') return formatDate(String(v));
  return typeof v === 'number' ? formatQty(v) : String(v);
}

/** Kg only: Kg plus weighed sheets. Other units are left out of the total and listed on hover. */
function ColumnSummary<T>({ column, rows }: { column: Column<T>; rows: T[] }) {
  const unique = useMemo(() => {
    if (!column.distinctBy) return rows;
    const seen = new Set<string | number>();
    return rows.filter((r) => {
      const k = column.distinctBy!(r);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [rows, column]);

  if (column.qty) {
    const s = summarizeQty(unique.map(column.qty));
    const notes = [
      s.sheets ? `Includes ${formatQty(s.sheets)} Sheet weighed as ${formatQty(s.sheetKg)} Kg (GSM × size).` : '',
      s.others.length ? `Not in the total: ${s.others.map((o) => `${formatQty(o.total)} ${o.unit}`).join(', ')}.` : '',
    ].filter(Boolean).join(' ');
    return (
      <span className="nowrap" title={notes || undefined}>
        <strong>{formatKg(s.kg)}</strong> Kg{notes ? <span className="muted">*</span> : null}
      </span>
    );
  }
  if (column.sum && column.type === 'number') {
    const total = unique.reduce((acc, r) => acc + (Number(column.value(r)) || 0), 0);
    return <strong>{formatQty(total)}</strong>;
  }
  return null;
}

function FilterInput({ type, header, value, onChange }: { type: ColumnType; header: string; value: FilterValue; onChange: (f: FilterValue) => void }) {
  if (value.kind === 'text') {
    return (
      <input
        type="search"
        className="filter-input"
        placeholder="🔍"
        aria-label={`Filter ${header}`}
        value={value.text}
        onChange={(e) => onChange({ kind: 'text', text: e.target.value })}
      />
    );
  }
  if (value.kind === 'number') {
    return (
      <input
        type="text"
        className="filter-input filter-number"
        placeholder="= > <"
        title={NUMBER_FILTER_HELP}
        aria-label={`Filter ${header}`}
        value={value.value}
        onChange={(e) => onChange({ kind: 'number', value: e.target.value.replace(/[^0-9.,<>=!\-≥≤≠ ]/g, '') })}
      />
    );
  }
  // Dates need two controls; they open from a compact button so the column can stay narrow.
  const label = value.value ? `${DATE_OPS.find((o) => o.op === value.op)?.label ?? ''} ${formatDate(value.value).slice(0, 6)}` : '📅';
  return (
    <details className="filter-pop" data-type={type}>
      <summary className={value.value ? 'filter-input active' : 'filter-input'} aria-label={`Filter ${header}`}>{label}</summary>
      <div className="filter-pop-body">
        <select aria-label={`${header} comparison`} value={value.op} onChange={(e) => onChange({ ...value, op: e.target.value as DateOp })}>
          {DATE_OPS.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
        </select>
        <input type="date" aria-label={`${header} date`} value={value.value} onChange={(e) => onChange({ ...value, value: e.target.value })} />
        {value.value && <button type="button" className="btn btn-small btn-ghost link" onClick={() => onChange({ ...value, value: '' })}>Clear</button>}
      </div>
    </details>
  );
}

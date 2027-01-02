import { describe, expect, it } from 'vitest';
import { renderTable } from './renderer.js';
import type { TableCell, TableElement } from './types';

// gridSpan and rowSpan are whatever number the file holds.

const PT = 12_700;
const LARGEST = 4_294_967_295;
const line = { color: '000000', width: PT, fill: { fillType: 'solid', color: '000000' } };
const cell = (over: Partial<TableCell> = {}) => ({
  textBody: null, fill: { fillType: 'solid', color: '336699' },
  borderL: line, borderR: line, borderT: line, borderB: line, diagonalTl: null, diagonalTr: null,
  gridSpan: 1, rowSpan: 1, hMerge: false, vMerge: false, ...over,
}) as unknown as TableCell;
const table = (rows: TableCell[][], columns: number, rtl = false) => ({
  type: 'table', x: 0, y: 0, width: columns * 60 * PT, height: rows.length * 20 * PT, rotation: 0, flipH: false, flipV: false,
  cols: new Array(columns).fill(60 * PT), rows: rows.map((cells) => ({ height: 20 * PT, cells })), rtl,
}) as unknown as TableElement;

/** Every filled rectangle and stroked line, in points. */
function painted(element: TableElement): { fills: number[][]; lines: string[] } {
  const fills: number[][] = [];
  const lines: string[] = [];
  let from: number[] = [];
  let to: number[] = [];
  const methods: Record<string, (...args: number[]) => unknown> = {
    fillRect: (...at) => fills.push(at.map(Math.round)),
    moveTo: (...at) => { from = at.map(Math.round); },
    lineTo: (...at) => { to = at.map(Math.round); },
    stroke: () => lines.push([...from, ...to].join(' ')),
  };
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (target, prop) => methods[String(prop)] ?? (prop in target ? target[String(prop)] : () => undefined),
    set: (target, prop, value) => { target[String(prop)] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
  renderTable(ctx, element, 1 / PT);
  return { fills, lines: lines.sort() };
}

describe('spans of table cells', () => {
  it.each([false, true])('paints a span past the grid as one that ends with it (right to left: %s)', (rtl) => {
    const merged = (gridSpan: number, rowSpan: number) => table([
      [cell(), cell({ gridSpan, rowSpan }), cell({ hMerge: true })],
      [cell(), cell({ vMerge: true }), cell({ hMerge: true, vMerge: true })],
    ], 3, rtl);
    const exact = painted(merged(2, 2));
    expect(exact.fills).toContainEqual([rtl ? 0 : 60, 0, 120, 40]);
    expect(painted(merged(LARGEST, LARGEST))).toEqual(exact);
    // One column or one row less is another picture.
    expect(painted(merged(1, 2))).not.toEqual(exact);
    expect(painted(merged(2, 1))).not.toEqual(exact);
  });

  it('keeps the spans of a file that leaves out the covered cells', () => {
    const rows = Array.from({ length: 10 }, () => [cell({ gridSpan: 3 })]);
    expect(painted(table(rows, 3)).fills).toEqual(rows.map((_, index) => [0, index * 20, 180, 20]));
  });

  it('keeps the spans of a small table whose covered cells are not marked', () => {
    const rows = Array.from({ length: 6 }, () => [cell({ gridSpan: 3 }), cell({ fill: null }), cell({ fill: null })]);
    expect(painted(table(rows, 3)).fills).toEqual(rows.map((_, index) => [0, index * 20, 180, 20]));
  });

  it('paints a large table of overlapping spans in work that grows with the table', () => {
    const rows = Array.from({ length: 40_000 }, () => [cell({ rowSpan: LARGEST, borderL: null, borderR: null })]);
    const start = performance.now();
    expect(painted(table(rows, 1)).fills).toHaveLength(40_000);
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it('takes no memory for the slots of a wide and long grid without cells', () => {
    const empty = table(Array.from({ length: 30_000 }, () => []), 30_000);
    expect(painted(empty).fills).toEqual([]);
  });
});

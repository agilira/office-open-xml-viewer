import { describe, expect, it } from 'vitest';
import { compileCf, evaluateCf } from './conditional-format.js';
import { paintDataBar } from './render/conditional-format-visuals.js';
import type { Cell, CfRule, Worksheet } from './types.js';

// The numbers of the rules with an axis were read off Windows Excel PDFs by the
// upstream library (yukiyokotani/office-open-xml-viewer, MIT).

const BLUE = '#638EC6';
const RED = '#FF0000';
const AXIS = { negativeColor: RED, color: '#000000' };
type Options = { bounds?: [string | number, string | number]; lengths?: [number, number]; rtl?: boolean };

function bars(values: number[], axis: object | undefined, { bounds = ['autoMin', 'autoMax'], lengths, rtl }: Options = {}) {
  const [min, max] = bounds.map((bound) => (
    typeof bound === 'number' ? { kind: 'num', value: String(bound) } : { kind: bound, value: null }));
  const rule = { type: 'dataBar', color: BLUE, min, max, priority: 1, gradient: false, axis, lengths } as unknown as CfRule;
  const cells = values.map((number, i) => (
    { row: i + 1, col: 1, styleIndex: 0, value: { type: 'number', number } }) as unknown as Cell);
  const context = compileCf({
    name: 'S', rows: cells.map((cell) => ({ index: cell.row, height: null, cells: [cell] })), rightToLeft: rtl,
    conditionalFormats: [{ sqref: [{ top: 1, left: 1, bottom: values.length, right: 1 }], rules: [rule] }],
  } as unknown as Worksheet);
  return cells.map((cell) => evaluateCf(cell, cell.row, 1, context, []).dataBar!);
}

/** Start and length of each bar, in thousandths of the room. */
const spans = (...args: Parameters<typeof bars>) =>
  bars(...args).map(({ start, ratio }) => [Math.round(start * 1000), Math.round(ratio * 1000)]);

describe('data bars with an axis', () => {
  const mixed = [-10, -5, 5, 20];

  it('takes zero into the automatic bounds, and only into those', () => {
    expect(spans([100, 120], AXIS)).toEqual([[0, 833], [0, 1000]]);
    expect(spans([100, 110, 120], AXIS, { bounds: ['min', 'max'] })).toEqual([[0, 0], [0, 500], [0, 1000]]);
    expect(spans([-20, -5], AXIS)).toEqual([[0, 1000], [750, 250]]);
  });

  it('runs negative bars left from the axis, in their colour, and the others right', () => {
    expect(spans(mixed, AXIS)).toEqual([[0, 333], [167, 167], [333, 167], [333, 667]]);
    expect(bars(mixed, AXIS).map(({ leftward, color }) => [leftward, color]))
      .toEqual([[true, RED], [true, RED], [false, BLUE], [false, BLUE]]);
    expect(bars(mixed, AXIS).every(({ axis }) => Math.abs(axis! - 1 / 3) < 1e-9)).toBe(true);
    // Values of one sign have no axis to see.
    expect(bars([2, 20], AXIS).every(({ axis }) => axis === undefined)).toBe(true);
    expect(bars(mixed, { negativeColor: RED }).every(({ axis }) => axis === undefined)).toBe(true);
  });

  it('cuts values to the bounds before it takes their side', () => {
    expect(spans([2, 6, 8, 20], AXIS, { bounds: [5, 10] })).toEqual([[0, 0], [0, 200], [0, 600], [0, 1000]]);
    expect(spans([-30, -15, -5, 3], AXIS, { bounds: [-20, -2] })).toEqual([[0, 1000], [278, 722], [833, 167], [1000, 0]]);
    expect(spans(mixed, AXIS, { bounds: [-5, 10] })).toEqual([[0, 333], [0, 333], [333, 333], [333, 667]]);
    expect(spans(mixed, AXIS, { bounds: [10, -10] })).toEqual([[0, 500], [250, 250], [500, 250], [500, 500]]);
    expect(spans(mixed, AXIS, { bounds: [0, 20], lengths: [10, 90] }).every(([start]) => start === 0)).toBe(true);
  });

  it('gives a value of equal bounds half the room', () => {
    expect(spans([7, 7], AXIS, { bounds: ['min', 'max'] })).toEqual([[0, 500], [0, 500]]);
    expect(spans([-7, -7], AXIS, { bounds: ['min', 'max'] })).toEqual([[500, 500], [500, 500]]);
    expect(spans([2, 5, 7], AXIS, { bounds: [5, 5] })).toEqual([[0, 0], [0, 500], [0, 1000]]);
    expect(spans([0, 0], AXIS)).toEqual([[500, 0], [500, 0]]);
  });

  it('shares the shortest and longest lengths between the sides', () => {
    const lengths: [number, number] = [10, 90];
    expect(spans(mixed, AXIS, { lengths })).toEqual([[50, 317], [183, 183], [367, 183], [367, 583]]);
    expect(spans([2, 20], AXIS, { lengths })).toEqual([[0, 130], [0, 850]]);
    expect(spans(mixed, { ...AXIS, position: 'middle' }, { lengths })).toEqual([[250, 250], [350, 150], [500, 150], [500, 450]]);
  });

  it('follows the position of the axis', () => {
    expect(spans([-10, 20], { ...AXIS, position: 'middle' })).toEqual([[250, 250], [500, 500]]);
    expect(spans([-10, 20], { ...AXIS, position: 'none' })).toEqual([[0, 0], [0, 1000]]);
  });

  it('runs in the direction of the rule, else of the sheet', () => {
    const mirrored = [[667, 333], [0, 667]];
    expect(spans([-10, 20], { ...AXIS, direction: 'rightToLeft' })).toEqual(mirrored);
    expect(spans([-10, 20], AXIS, { rtl: true })).toEqual(mirrored);
    expect(spans([-10, 20], { ...AXIS, direction: 'leftToRight' }, { rtl: true })).toEqual(spans([-10, 20], AXIS));
  });

  it('leaves a rule without the extension as it was', () => {
    const plain = bars([-10, 20], undefined, { bounds: ['min', 'max'] });
    expect(plain.map(({ start, ratio, color, axis }) => [start, ratio, color, axis]))
      .toEqual([[0, 0, BLUE, undefined], [0, 1, BLUE, undefined]]);
    expect(bars([-10, 5, 20], undefined, { bounds: ['min', 'max'], rtl: true }))
      .toEqual(bars([-10, 5, 20], undefined, { bounds: ['min', 'max'] }));
  });
});

describe('painting a data bar', () => {
  function paint(bar: object) {
    const log: unknown[][] = [];
    const note = (name: string) => (...args: unknown[]) => { log.push([name, ...args]); };
    const ctx = { fillRect: note('fill'), strokeRect: note('border'), createLinearGradient: (...args: unknown[]) => {
      log.push(['gradient', ...args]);
      return { addColorStop() {} };
    } };
    paintDataBar(ctx as unknown as CanvasRenderingContext2D,
      { color: BLUE, gradient: false, start: 0, ratio: 0.5, leftward: false, ...bar }, 10, 20, 104, 24);
    return log;
  }

  it('paints axis and bar without overlap, on either side', () => {
    const axis = { axis: 0.5, axisColor: '#000000' };
    expect(paint({ ...axis, leftward: true })).toEqual([['fill', 62, 20, 1, 24], ['fill', 12, 22, 50, 20]]);
    expect(paint({ ...axis, start: 0.5 })).toEqual([['fill', 62, 20, 1, 24], ['fill', 63, 22, 49, 20]]);
  });

  it('paints the axis alone for zero, and nothing for a bar without length or axis', () => {
    expect(paint({ ratio: 0, start: 0.5, axis: 0.5, axisColor: '#000000' })).toEqual([['fill', 62, 20, 1, 24]]);
    expect(paint({ ratio: 0 })).toEqual([]);
  });

  it('starts the gradient where the bar starts, and keeps the border inside the bar', () => {
    expect(paint({ gradient: true })[0]).toEqual(['gradient', 12, 22, 62, 22]);
    expect(paint({ gradient: true, leftward: true })[0]).toEqual(['gradient', 62, 22, 12, 22]);
    expect(paint({ border: '#000000' })[1]).toEqual(['border', 12.5, 22.5, 49, 19]);
  });
});

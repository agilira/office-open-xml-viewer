import { describe, expect, it } from 'vitest';
import { hitTestXlsxElementContext, projectXlsxElementContext } from './element-context.js';
import { GridGeometry } from './internal/grid-geometry.js';
import {
  bindInitialAnchorSizes, captureInitialAnchorSizes, resolveWorksheetAnchorRect,
} from './internal/initial-anchor-sizes.js';
import { getGridGeometryForWorksheet, imageAnchorEffectFrame, renderViewport } from './renderer.js';
import type { ImageAnchor, ShapeAnchor, Styles, Worksheet } from './types.js';

// The cells an object covers on the sheet: two columns, twelve rows.
const MARKERS = {
  fromCol: 4, fromColOff: 0, fromRow: 4, fromRowOff: 0, toCol: 6, toColOff: 0, toRow: 16, toRowOff: 0,
  anchorTag: 'twoCellAnchor', nativeExtCx: 0, nativeExtCy: 0,
} as const;
const picture = (more: Partial<ImageAnchor> = {}) => ({
  ...MARKERS, imagePath: 'xl/media/p.png', mimeType: 'image/png', ...more,
}) as ImageAnchor;
const shape = (rot: number, more: Partial<ShapeAnchor> = {}) => ({
  ...MARKERS, ...more,
  shapes: [{
    x: 0, y: 0, w: 1, h: 1, rot, fillColor: '#336699', strokeWidth: 0,
    geom: { type: 'preset', name: 'rect', adj: [] },
  }],
}) as unknown as ShapeAnchor;
const sheet = (images: ImageAnchor[], shapeGroups: ShapeAnchor[] = [], rightToLeft = false) => ({
  name: 'S', rows: [], colWidths: {}, rowHeights: {}, defaultColWidth: 8.43, defaultRowHeight: 15,
  mergeCells: [], freezeRows: 0, freezeCols: 0, conditionalFormats: [], charts: [], images, shapeGroups, rightToLeft,
}) as unknown as Worksheet;

type Box = { x: number; y: number; width: number; height: number };
const view = (row: number) => ({
  width: 1000, height: 600, cellScale: 1, viewport: { row, col: 1, rows: 30, cols: 14 },
  scrollOffsetX: 0, scrollOffsetY: 0, freezeRows: 0, freezeCols: 0,
});

/** What a turn by 90 degrees makes of a box on the page. */
const turned = ({ x, y, width, height }: Box): Box =>
  ({ x: x + (width - height) / 2, y: y + (height - width) / 2, width: height, height: width });
const expectBox = (actual: Box | undefined, expected: Box) => {
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(actual?.[key]).toBeCloseTo(expected[key], 6);
};
const outline = (ws: Worksheet, elementType: 'image' | 'shape', row = 1) => projectXlsxElementContext(
  ws, { elementType, elementIndex: 0, ...(elementType === 'shape' ? { shapeIndex: 0 } : {}) } as never, view(row),
)?.rect;

/** The bounds on the canvas of everything filled or drawn in the colour or as the picture. */
function painted(ws: Worksheet, row = 1): Box[] {
  const boxes: Box[] = [];
  let matrix = new DOMMatrixLike();
  const saved: DOMMatrixLike[] = [];
  let path: number[][] = [];
  const state: Record<string, unknown> = {};
  const filled = () => /^#336699$|^rgba?\(51, ?102, ?153\b/i.test(String(state.fillStyle));
  const add = (points: number[][]) => {
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    boxes.push({ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y });
  };
  const corners = (x: number, y: number, w: number, h: number) =>
    [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([a, b]) => matrix.at(a, b));
  const methods: Record<string, (...args: never[]) => unknown> = {
    save: () => saved.push(matrix),
    restore: () => { matrix = saved.pop() ?? matrix; },
    translate: (x: number, y: number) => { matrix = matrix.times(1, 0, 0, 1, x, y); },
    scale: (x: number, y: number) => { matrix = matrix.times(x, 0, 0, y, 0, 0); },
    rotate: (r: number) => { matrix = matrix.times(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0); },
    beginPath: () => { path = []; },
    moveTo: (x: number, y: number) => path.push(matrix.at(x, y)),
    lineTo: (x: number, y: number) => path.push(matrix.at(x, y)),
    rect: (x: number, y: number, w: number, h: number) => path.push(...corners(x, y, w, h)),
    fill: () => { if (filled()) add(path); },
    fillRect: (x: number, y: number, w: number, h: number) => {
      if (filled()) add(corners(x, y, w, h));
    },
    drawImage: (_image: never, ...at: number[]) => {
      const [x, y, w, h] = at.slice(-4);
      add(corners(x, y, w, h));
    },
    measureText: () => ({ width: 7 }),
  } as never;
  const ctx = new Proxy(state, {
    get: (target, prop) => prop === 'canvas' ? { width: 1000, height: 600 }
      : methods[String(prop)] ?? (prop in target ? target[String(prop)] : () => undefined),
    set: (target, prop, value) => { target[String(prop)] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
  renderViewport(ctx, ws, { fonts: [], fills: [], borders: [], cellXfs: [] } as unknown as Styles,
    { row, col: 1, rows: 30, cols: 14 },
    { loadedImages: new Map([['xl/media/p.png', { width: 40, height: 40 } as CanvasImageSource]]) });
  return boxes;
}

class DOMMatrixLike {
  constructor(private readonly m = [1, 0, 0, 1, 0, 0]) {}
  at(x: number, y: number): number[] {
    const [a, b, c, d, e, f] = this.m;
    return [a * x + c * y + e, b * x + d * y + f];
  }
  times(a: number, b: number, c: number, d: number, e: number, f: number): DOMMatrixLike {
    const [A, B, C, D, E, F] = this.m;
    return new DOMMatrixLike([
      A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F,
    ]);
  }
}

describe.each([false, true])('an object turned by a quarter turn (right to left: %s)', (rtl) => {
  const cells = outline(sheet([picture()], [], rtl), 'image') as Box;

  it('covers the cells of its anchor', () => {
    expect(cells.height).toBeGreaterThan(cells.width * 1.5);
    for (const rotation of [90, 270]) {
      const [image, ...more] = painted(sheet([picture({ rotation, quarterTurned: true })], [], rtl));
      expect(more).toEqual([]);
      expectBox(image, cells);
      const [drawn] = painted(sheet([], [shape(rotation, { quarterTurned: true })], rtl));
      expectBox(drawn, cells);
    }
  });

  it('is not exchanged without the mark: upright, upside down, or turned in an OpenDocument sheet', () => {
    for (const rotation of [0, 180]) {
      expectBox(painted(sheet([picture({ rotation })], [], rtl))[0], cells);
      expectBox(painted(sheet([], [shape(rotation)], rtl))[0], cells);
    }
    expectBox(painted(sheet([picture({ rotation: 90 })], [], rtl))[0], turned(cells));
  });

  it('is clicked where it shows and not beside it', () => {
    const inside = { x: cells.x + cells.width / 2, y: cells.y + 4 };
    const beside = { x: cells.x - 20, y: cells.y + cells.height / 2 };
    for (const ws of [
      sheet([picture({ rotation: 90, quarterTurned: true })], [], rtl),
      sheet([], [shape(90, { quarterTurned: true })], rtl),
    ]) {
      expect(hitTestXlsxElementContext(ws, 0, inside, view(1))).not.toBeNull();
      expect(hitTestXlsxElementContext(ws, 0, beside, view(1))).toBeNull();
    }
  });
});

describe('a turned object at the edge of the view', () => {
  it('is still painted, outlined and clicked when only an end of it is left', () => {
    // Its own box lies across its middle, rows 9 to 12, which are scrolled away.
    const ws = sheet([], [shape(90, { quarterTurned: true })]);
    expect(painted(ws, 15)).toHaveLength(1);
    const rect = outline(ws, 'shape', 15) as Box;
    expect(rect.y + rect.height).toBeLessThan(20);
    const at = { x: rect.x + rect.width / 2, y: 30 };
    expect(hitTestXlsxElementContext(ws, 0, at, view(15))?.elementType).toBe('shape');
    // Past its end there is nothing.
    expect(painted(ws, 18)).toEqual([]);
    expect(outline(ws, 'shape', 18)).toBeUndefined();
  });
});

describe('sizes of a turned object', () => {
  it('keeps its first size once, however often it is resolved', () => {
    const image = picture({ rotation: 90, quarterTurned: true, editAs: 'oneCell' });
    const ws = sheet([image]);
    const geometry = getGridGeometryForWorksheet(ws) as GridGeometry;
    const { col, row } = geometry.axesAtScale(1);
    const before = resolveWorksheetAnchorRect(ws, image, col, row, 1);
    const reference = captureInitialAnchorSizes(ws, geometry);
    expect(reference).toBeDefined();
    bindInitialAnchorSizes(ws, reference!);
    const after = resolveWorksheetAnchorRect(ws, image, col, row, 1);
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(after[key]).toBeCloseTo(before[key], 1);
    expect(before.width).toBeGreaterThan(before.height);
  });

  it('takes the extent of the object itself for a picture of an XLS file', () => {
    const size = { nativeExtCx: 1_905_000, nativeExtCy: 952_500, editAs: 'oneCell', anchorTag: undefined };
    const rect = (image: ImageAnchor) => {
      const ws = sheet([image]);
      const { col, row } = getGridGeometryForWorksheet(ws).axesAtScale(1);
      return resolveWorksheetAnchorRect(ws, image, col, row, 1);
    };
    const upright = rect(picture(size));
    const turnedRect = rect(picture({ ...size, rotation: 90, quarterTurned: true }));
    expect([upright.width, upright.height]).toEqual([200, 100]);
    expect([turnedRect.width, turnedRect.height]).toEqual([200, 100]);
    // Its visible box, 100 by 200, starts in the corner of the anchor.
    expect([turnedRect.x + 50, turnedRect.y - 50]).toEqual([upright.x, upright.y]);
  });

  it('evaluates picture effects on the object, not on the box of the anchor', () => {
    const anchor = { anchorTag: 'oneCellAnchor', anchorExtCx: 100, anchorExtCy: 300 } as const;
    expect(imageAnchorEffectFrame(picture({ ...anchor, quarterTurned: true }))).toMatchObject({ cx: 300, cy: 100 });
    expect(imageAnchorEffectFrame(picture(anchor))).toMatchObject({ cx: 100, cy: 300 });
  });
});

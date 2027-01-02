import { describe, expect, it } from 'vitest';
import { hitTestXlsxElementContext, projectXlsxElementContext } from './element-context.js';
import { renderViewport } from './renderer.js';
import type { ImageAnchor, Styles, Worksheet } from './types.js';

// The places of the cells come from the same sheet drawn without panes.

const picture = (fromCol: number, fromRow: number, toCol: number, toRow: number): ImageAnchor => ({
  fromCol, fromColOff: 0, fromRow, fromRowOff: 0, toCol, toColOff: 0, toRow, toRowOff: 0,
  nativeExtCx: 0, nativeExtCy: 0, imagePath: 'xl/media/logo.png', mimeType: 'image/png',
} as ImageAnchor);

const sheet = (image: ImageAnchor, rightToLeft = false) => ({
  name: 'S', rows: [], colWidths: {}, rowHeights: {}, defaultColWidth: 8.43, defaultRowHeight: 15,
  mergeCells: [], freezeRows: 0, freezeCols: 0, conditionalFormats: [], charts: [], shapeGroups: [],
  images: [image], rightToLeft,
}) as unknown as Worksheet;

interface Drawn { clip: number[]; at: number[] }

/** Every drawImage with the clip it is drawn under. */
function draw(ws: Worksheet, freezeRows: number, freezeCols: number, row = 1, col = 1): Drawn[] {
  const drawn: Drawn[] = [];
  let rect: number[] = [];
  let clip: number[] = [];
  const saved: number[][] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'canvas') return { width: 800, height: 600 };
      if (prop === 'measureText') return () => ({ width: 7 });
      if (prop === 'rect') return (...args: number[]) => { rect = args; };
      if (prop === 'clip') return () => { clip = rect; };
      if (prop === 'save') return () => { saved.push(clip); };
      if (prop === 'restore') return () => { clip = saved.pop() ?? []; };
      if (prop === 'drawImage') return (_image: unknown, ...at: number[]) => { drawn.push({ clip, at: at.slice(-4) }); };
      return prop in target ? target[String(prop)] : () => undefined;
    },
    set(target, prop, value) { target[String(prop)] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
  renderViewport(ctx, ws, { fonts: [], fills: [], borders: [], cellXfs: [] } as unknown as Styles,
    { row, col, rows: 30, cols: 12 },
    { freezeRows, freezeCols, loadedImages: new Map([['xl/media/logo.png', { width: 40, height: 40 } as CanvasImageSource]]) });
  return drawn;
}

/** The part of a drawing its clip lets through: x, y, width, height. */
const visible = ({ clip, at }: Drawn): number[] => {
  const x = Math.max(clip[0], at[0]);
  const y = Math.max(clip[1], at[1]);
  return [x, y, Math.min(clip[0] + clip[2], at[0] + at[2]) - x, Math.min(clip[1] + clip[3], at[1] + at[3]) - y];
};
const shown = (drawings: Drawn[]) => drawings.map(visible).filter(([, , w, h]) => w > 0 && h > 0);

describe('pictures in a sheet with frozen panes', () => {
  it.each([false, true])('shows a logo in the frozen rows, and keeps it there when the sheet is scrolled (right to left: %s)', (rtl) => {
    const ws = sheet(picture(2, 0, 4, 3), rtl);
    const free = shown(draw(ws, 0, 0));
    expect(free).toHaveLength(1);
    expect(shown(draw(ws, 5, 0, 6))).toEqual(free);
    expect(shown(draw(ws, 5, 0, 40))).toEqual(free);
    // Without the freeze, the same scroll takes it off the screen.
    expect(shown(draw(ws, 0, 0, 40))).toEqual([]);
  });

  it('shows each part of a picture over both freeze lines once, and the parts make the whole', () => {
    const ws = sheet(picture(0, 2, 4, 9));
    const [whole] = shown(draw(ws, 0, 0));
    const parts = shown(draw(ws, 5, 1, 6, 2));
    expect(parts).toHaveLength(4);
    expect(parts.reduce((area, [, , w, h]) => area + w * h, 0)).toBeCloseTo(whole[2] * whole[3], 6);
    // Scrolled past it, only the part over the frozen corner is left.
    expect(shown(draw(ws, 5, 1, 40, 20))).toHaveLength(1);
  });

  it('does not show a picture of the scrolled rows in the frozen ones', () => {
    const ws = sheet(picture(2, 10, 4, 14));
    const [at] = shown(draw(ws, 5, 1, 6, 2));
    expect(shown(draw(ws, 0, 0))).toEqual([at]);
    expect(shown(draw(ws, 5, 1, 40, 2))).toEqual([]);
  });

  it('is clicked and outlined where it shows', () => {
    const ws = sheet(picture(2, 0, 4, 3));
    const [[x, y, w, h]] = shown(draw(ws, 5, 0, 40));
    const view = {
      width: 800, height: 600, cellScale: 1, viewport: { row: 40, col: 1, rows: 30, cols: 12 },
      scrollOffsetX: 0, scrollOffsetY: 0, freezeRows: 5, freezeCols: 0,
    };
    const hit = hitTestXlsxElementContext(ws, 0, { x: x + w / 2, y: y + h / 2 }, view);
    expect(hit?.elementType).toBe('image');
    expect(projectXlsxElementContext(ws, hit!, view)?.rect).toEqual({ x, y, width: w, height: h });
    // Below the picture, and where it would be in the scrolled rows.
    expect(hitTestXlsxElementContext(ws, 0, { x: x + w / 2, y: y + h + 5 }, view)).toBeNull();
    const unfrozen = { ...view, freezeRows: 0 };
    expect(hitTestXlsxElementContext(ws, 0, { x: x + w / 2, y: y + h / 2 }, unfrozen)).toBeNull();
    expect(projectXlsxElementContext(ws, hit!, unfrozen)).toBeNull();
  });
});

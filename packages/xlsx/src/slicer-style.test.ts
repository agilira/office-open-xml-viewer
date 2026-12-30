import { describe, expect, it } from 'vitest';
import type { SlicerStyle } from './types';
import { drawSlicerFrame } from './renderer.js';

describe('custom slicer styles', () => {
  it('draws selected items with the resolved font, green rounded border, and no default frame', () => {
    const strokes: string[] = [];
    const texts: Array<{ text: string; fill: string; font: string }> = [];
    let roundedCorners = 0;
    const state: Record<string, unknown> = {
      fillStyle: '#000000',
      strokeStyle: '#000000',
      font: '10px sans-serif',
      textBaseline: 'alphabetic',
      textAlign: 'start',
      lineWidth: 1,
    };
    const ctx = new Proxy(state, {
      get(_target, prop: string) {
        if (prop in state) return state[prop];
        switch (prop) {
          case 'measureText':
            return (text: string) => ({ width: text.length * 7 });
          case 'quadraticCurveTo':
            return () => { roundedCorners += 1; };
          case 'stroke':
            return () => strokes.push(String(state.strokeStyle));
          case 'fillText':
            return (text: string) => texts.push({
              text,
              fill: String(state.fillStyle),
              font: String(state.font),
            });
          default:
            return () => undefined;
        }
      },
      set(_target, prop: string, value) {
        state[prop] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;

    const style: SlicerStyle = {
      whole: {},
      header: {
        fontColor: '#5C7D21',
        fontSize: 12,
        fontBold: false,
        fontFamily: 'Meiryo UI',
      },
      selectedItemWithData: {
        fontColor: '#5C7D21',
        fontSize: 11,
        fontBold: false,
        fontFamily: 'Meiryo UI',
        borderColor: '#5C7D21',
      },
    };
    drawSlicerFrame(
      ctx,
      'Recipient',
      [{ name: 'Name 1', selected: true }],
      10,
      20,
      180,
      90,
      1,
      style,
    );

    expect(roundedCorners).toBe(4);
    expect(strokes).toEqual(['#5C7D21']);
    expect(texts).toEqual([
      { text: 'Recipient', fill: '#5C7D21', font: '12px "Meiryo UI", "Arial", sans-serif, "Noto Sans", "Noto Sans Hebrew", "Noto Sans Thai", "Noto Sans Devanagari"' },
      { text: 'Name 1', fill: '#5C7D21', font: '11px "Meiryo UI", "Arial", sans-serif, "Noto Sans", "Noto Sans Hebrew", "Noto Sans Thai", "Noto Sans Devanagari"' },
    ]);
  });
});

describe('slicer text and font sources', () => {
  it('paints an authored slicer face with the substitute a font source loaded for it', async () => {
    const { bindXlsxCanvasFonts } = await import('./renderer.js');
    const fonts: string[] = [];
    const state: Record<string, unknown> = { font: '10px sans-serif', canvas: { width: 400, height: 300 } };
    const ctx = new Proxy(state, {
      get(_target, prop: string) {
        if (prop in state) return state[prop];
        if (prop === 'measureText') return (text: string) => ({ width: text.length * 7 });
        if (prop === 'fillText') return () => fonts.push(String(state.font));
        return () => undefined;
      },
      set(_target, prop: string, value) { state[prop] = value; return true; },
    }) as unknown as CanvasRenderingContext2D;
    const custom = { fontFamily: 'Custom UI', fontSize: 11 };
    const style = { whole: {}, header: custom, selectedItemWithData: custom, unselectedItemWithData: custom } as SlicerStyle;
    bindXlsxCanvasFonts(ctx, { rows: [] } as never, undefined, {
      substitutions: new Map([['custom ui', { family: 'Served UI' }]]),
      regularAliases: new Map(),
      families: new Map([['served ui', 'ooxml-font-source-1-0']]),
    });
    drawSlicerFrame(ctx, 'Region', [{ name: 'North', selected: true }], 0, 0, 200, 150, 1, style);
    expect(fonts.length).toBeGreaterThan(1);
    for (const font of fonts) expect(font).toContain(`"Custom UI", "ooxml-font-source-1-0", "Served UI", "Arial", sans-serif, "Noto Sans"`);
    for (const font of fonts) expect(font).not.toMatch(/Segoe|Meiryo/u);

    // Unstyled slicer text paints in the workbook default font, <fonts>[0],
    // with that font's own records (family 1, Roman: serif); no UI face is named.
    fonts.length = 0;
    const workbookDefault = { rows: [], defaultFontFamily: 'Workbook Face', defaultFontFamilyClass: 1 } as never;
    bindXlsxCanvasFonts(ctx, workbookDefault, undefined, {
      substitutions: new Map(), regularAliases: new Map(), families: new Map([['workbook face', 'ooxml-font-source-1-1']]),
    });
    drawSlicerFrame(ctx, 'Region', [{ name: 'North', selected: true }], 0, 0, 200, 150, 1, undefined);
    expect(fonts.length).toBeGreaterThan(1);
    expect(fonts[0]).toMatch(/^600 12px "ooxml-font-source-1-1", "Workbook Face", "Times New Roman", serif, "Noto Serif"/u);
    expect(fonts[1]).toMatch(/^11px "ooxml-font-source-1-1", "Workbook Face", "Times New Roman", serif, "Noto Serif"/u);

    // A workbook whose default font names no face keeps the generic chain.
    fonts.length = 0;
    bindXlsxCanvasFonts(ctx, { rows: [] } as never, undefined, undefined);
    drawSlicerFrame(ctx, 'Region', [{ name: 'North', selected: true }], 0, 0, 200, 150, 1, undefined);
    for (const font of fonts) expect(font).toMatch(/px "Arial", sans-serif, "Noto Sans"/u);
  });
});

describe('slicer item grid', () => {
  const buttons = (count: number, grid?: { columnCount?: number; rowHeight?: number }, w = 408, h = 110, cs = 1) => {
    const rects: number[][] = [];
    const state: Record<string, unknown> = { font: '10px sans-serif' };
    const ctx = new Proxy(state, {
      get(_target, prop: string) {
        if (prop in state) return state[prop];
        if (prop === 'measureText') return (text: string) => ({ width: text.length * 7 });
        if (prop === 'fillRect') return (...rect: number[]) => rects.push(rect);
        return () => undefined;
      },
      set(_target, prop: string, value) { state[prop] = value; return true; },
    }) as unknown as CanvasRenderingContext2D;
    const items = Array.from({ length: count }, (_, i) => ({ name: `Item ${i}`, selected: true }));
    drawSlicerFrame(ctx, 'Region', items, 0, 0, w, h, cs, undefined, undefined, grid);
    return rects.slice(2); // after the frame and the header
  };

  it('lays the items out row by row in the authored columns and row height', () => {
    const rects = buttons(12, { columnCount: 4, rowHeight: 225_425 });
    expect(rects).toHaveLength(12);
    expect([...new Set(rects.map(([x]) => x))]).toEqual([4, 104.5, 205, 305.5]);
    expect(new Set(rects.map(([, y]) => y)).size).toBe(3);
    for (const [, , w, h] of rects) {
      expect(w).toBeCloseTo(98.5);
      expect(h).toBeCloseTo(225_425 / 9525);
    }
  });

  it('keeps one column of its own row height without authored values', () => {
    const rects = buttons(12);
    expect(rects).toHaveLength(4);
    for (const [x, , w, h] of rects) expect([x, w, h]).toEqual([4, 400, 18]);
  });

  it('bounds the columns by the items and by the room', () => {
    expect(buttons(2, { columnCount: 20_000 }).map(([, , w]) => w)).toEqual([199, 199]);
    const many = buttons(50_000, { columnCount: 20_000, rowHeight: 1 });
    expect(many.length).toBeLessThan(400);
    for (const [, , w, h] of many) expect(Math.min(w, h)).toBeGreaterThanOrEqual(8);
  });
});

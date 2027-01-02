import { describe, expect, it } from 'vitest';
import { createLayoutServices } from './layout-runtime.js';
import { layoutDocument } from './document-layout.js';
import type { AnchorEdgesInput, AnchorAcquisitionInput } from './layout/anchor-input.js';
import type { PaintNode } from './layout/types.js';
import type { BodyElement, DocParagraph, DocxDocumentModel, ImageRun } from './types.js';

/** Glyphs one em wide, a font box of 0.8 and 0.2 em. */
function measureContext(): CanvasRenderingContext2D {
  let font = '10px serif';
  return {
    get font() { return font; },
    set font(value: string) { font = value; },
    measureText(text: string) {
      const px = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? '10');
      return {
        width: [...text].length * px, fontBoundingBoxAscent: px * 0.8, fontBoundingBoxDescent: px * 0.2,
        actualBoundingBoxAscent: px * 0.8, actualBoundingBoxDescent: px * 0.2,
      };
    },
    save() {}, restore() {},
  } as unknown as CanvasRenderingContext2D;
}

// WORD_HEADER_ANCHOR_WRAP: a wp:wrapTopAndBottom picture (ECMA-376 §20.4.2.20)
// of a header. Page 400x300, margins 40, the header starts at y 10; 10pt lines.

type Run = DocParagraph['runs'][number];
const edges: AnchorEdgesInput = {
  topPt: null, topStatus: 'missing', rightPt: null, rightStatus: 'missing',
  bottomPt: null, bottomStatus: 'missing', leftPt: null, leftStatus: 'missing',
};

function logo(relativeFrom: 'page' | 'paragraph', heightPt: number, xPt = 0, yPt = 0,
  widthPt = 100, kind: 'topAndBottom' | 'square' | 'none' = 'topAndBottom'): Run {
  const acquisition: AnchorAcquisitionInput = {
    occurrenceId: 'logo',
    simplePosition: { enabled: false, status: 'valid', xPt: 0, xStatus: 'valid', yPt: 0, yStatus: 'valid' },
    horizontal: { relativeFrom: 'page', relativeFromStatus: 'valid', choice: { kind: 'offset', valuePt: xPt } },
    vertical: { relativeFrom, relativeFromStatus: 'valid', choice: { kind: 'offset', valuePt: yPt } },
    extent: { widthPt, heightPt, widthStatus: 'valid', heightStatus: 'valid' },
    parentEffectExtent: edges,
    anchorDistances: edges,
    relativeSize: { horizontal: null, vertical: null },
    wrap: {
      kind, authoredKinds: [kind === 'square' ? 'wrapSquare' : kind === 'none' ? 'wrapNone' : 'wrapTopAndBottom'],
      side: kind === 'square' ? 'bothSides' : null,
      distances: edges, effectExtent: null, polygon: null,
    },
    behavior: {
      behindDoc: false, behindDocStatus: 'valid', relativeHeight: 1, relativeHeightStatus: 'valid',
      locked: false, lockedStatus: 'valid', allowOverlap: true, allowOverlapStatus: 'valid',
      layoutInCell: true, layoutInCellStatus: 'valid',
    },
    group: null,
  } as unknown as AnchorAcquisitionInput;
  return {
    type: 'image', imagePath: 'logo.png', mimeType: 'image/png', widthPt, heightPt,
    anchor: true, anchorXPt: xPt, anchorYPt: yPt, anchorXRelativeFrom: 'page', anchorYRelativeFrom: relativeFrom,
    wrapMode: kind, __anchorAcquisition: acquisition,
  } as unknown as Run & ImageRun;
}

function paragraph(text: string, ...drawings: Run[]): BodyElement {
  const run = {
    type: 'text', text, bold: false, italic: false, underline: false, strikethrough: false, fontSize: 10,
    color: null, fontFamily: 'NotInMetrics', isLink: false, background: null, vertAlign: null, hyperlink: null,
  } as Run;
  return {
    type: 'paragraph', alignment: 'left', indentLeft: 0, indentRight: 0, indentFirst: 0,
    spaceBefore: 0, spaceAfter: 0, lineSpacing: null, numbering: null, tabStops: [],
    runs: [...drawings.flatMap((run) => [
      { type: 'anchorHost', fontSize: 10, __anchorOccurrenceId: 'logo' } as unknown as Run, run]), ...(text ? [run] : [])], defaultFontSize: 10, defaultFontFamily: 'NotInMetrics',
  } as BodyElement;
}

function allPages(
  header: BodyElement[], compatibilityMode: number, marginTop: number, settings: object, body: BodyElement[],
  sectionStart = 'nextPage',
) {
  const model: DocxDocumentModel = {
    body,
    section: {
      pageWidth: 400, pageHeight: 300, marginTop, marginRight: 40, marginBottom: 40, marginLeft: 40,
      headerDistance: 10, footerDistance: 10, titlePage: false, evenAndOddHeaders: false, sectionStart,
    },
    settings: { compatibilityMode, ...settings },
    headers: { default: { body: header }, first: null, even: null },
    footers: { default: null, first: null, even: null },
    footnotes: [], endnotes: [], fontFamilyClasses: {},
  };
  const services = createLayoutServices(model, { measureContext: measureContext() });
  return layoutDocument(model, services, { currentDateMs: 0 }).pages;
}
const firstPage = (...args: Parameters<typeof allPages>) => allPages(...args)[0]!;

function tops(header: BodyElement[], compatibilityMode: number, marginTop = 40, settings: object = {}) {
  const page = firstPage(header, compatibilityMode, marginTop, settings, [paragraph('body')]);
  const of = (nodes: readonly PaintNode[]) => nodes.flatMap((node) => node.kind === 'paragraph'
    ? node.lines.map((line) => Math.round(line.bounds.yPt)) : []);
  return { header: of(page.layers.header), body: of(page.layers.body) };
}

/** Top, left and right of the text of each body line, by page. */
function pageLines(header: BodyElement[], compatibilityMode: number, body: BodyElement[], sectionStart?: string) {
  return allPages(header, compatibilityMode, 40, {}, body, sectionStart).map((page) => page.layers.body.flatMap((node) => node.kind === 'paragraph'
    ? node.lines.map((line) => ({
      y: Math.round(line.bounds.yPt), x: Math.round(line.bounds.xPt), right: Math.round(line.bounds.xPt + line.bounds.widthPt),
    })) : []));
}
/** Those of the first page. */
const bodyLines = (...args: Parameters<typeof pageLines>) => pageLines(...args)[0]!;

describe('a topAndBottom drawing of a header', () => {
  it('counts from the page and moves the header text in mode 15', () => {
    expect(tops([paragraph('h', logo('page', 80))], 15)).toEqual({ header: [80], body: [90] });
    // Also the text before its anchor.
    expect(tops([paragraph('h1'), paragraph('h2', logo('page', 80))], 15)).toEqual({ header: [80, 90], body: [100] });
    expect(tops([paragraph('h', logo('page', 25))], 15)).toEqual({ header: [25], body: [40] });
    expect(tops([paragraph('h', logo('paragraph', 80))], 15)).toEqual({ header: [90], body: [100] });
  });

  it('moves the body and not the header text in mode 14', () => {
    expect(tops([paragraph('h1'), paragraph('h2', logo('page', 80))], 14)).toEqual({ header: [10, 20], body: [80] });
    expect(tops([paragraph('h', logo('paragraph', 80))], 14)).toEqual({ header: [10], body: [90] });
    expect(tops([paragraph('h', logo('page', 25))], 14)).toEqual({ header: [10], body: [40] });
    // Wholly beside the text column.
    expect(tops([paragraph('h', logo('page', 80, 370))], 14)).toEqual({ header: [10], body: [40] });
  });

  it('moves the body below a square drawing without room beside it', () => {
    expect(tops([paragraph('', logo('page', 60, 30, 0, 340, 'square'))], 15).body).toEqual([70]);
    // The header line, at 10 to 20, stays above this one.
    expect(tops([paragraph('', logo('page', 40, 30, 20, 340, 'square'))], 15)).toEqual({ header: [10], body: [60] });
    // 60pt are left to the right of it.
    expect(tops([paragraph('', logo('page', 60, 30, 0, 270, 'square'))], 15).body).toEqual([40]);
  });

  it('moves the body and never the header text where stories are shown whole', () => {
    const whole = { __wholeHeaderFooterStories: true };
    for (const kind of ['topAndBottom', 'square'] as const) {
      expect(tops([paragraph('h1'), paragraph('h2', logo('page', 80, 0, 0, 400, kind))], 15, 40, whole)).toEqual({ header: [10, 20], body: [80] });
      expect(tops([paragraph('h', logo('paragraph', 80, 0, 0, 400, kind))], 15, 40, whole)).toEqual({ header: [10], body: [90] });
    }
  });

  it('moves the body below it under an exact top margin', () => {
    expect(tops([paragraph('h', logo('paragraph', 60, 0, -10))], 15, -40).body).toEqual([60]);
  });

  it('wraps the body lines beside and below it as around a drawing of the body', () => {
    // The column is 320pt wide from x 40: lines of ten one-em words of 5 letters.
    const words = Array.from({ length: 60 }, () => 'abcde').join(' ');
    const lines = (header: BodyElement[], mode: number) => bodyLines(header, mode, [paragraph(words)]);
    const free = lines([paragraph('h')], 15);
    expect(free.every(({ x, right }) => x === 40 && right > 300)).toBe(true);
    for (const mode of [14, 15]) {
      // Square, 200pt from the left edge of the page, y 30 to 75.
      const beside = lines([paragraph('', logo('page', 45, 0, 30, 200, 'square'))], mode);
      expect(beside.filter(({ y }) => y < 75).map(({ x }) => x)).toEqual([200, 200, 200, 200]);
      expect(beside.filter(({ y }) => y >= 75).every(({ x }) => x === 40)).toBe(true);
      // In the middle of the page: no line meets it, and the text goes on above it.
      const below = lines([paragraph('', logo('page', 50, 0, 100, 400, 'square'))], mode);
      expect(below.filter(({ y }) => y < 100).map(({ y }) => y)).toEqual([40, 50, 60, 70, 80, 90]);
      expect(below.find(({ y }) => y > 90)?.y).toBe(150);
    }
  });

  it('leaves the body alone where the drawing does not wrap or does not reach it', () => {
    const words = Array.from({ length: 60 }, () => 'abcde').join(' ');
    const lines = (header: BodyElement[]) => bodyLines(header, 15, [paragraph(words)]);
    const free = lines([paragraph('h')]);
    expect(lines([paragraph('h', logo('page', 100, 0, 60, 200, 'none'))])).toEqual(free);
    expect(lines([paragraph('h', logo('page', 38, 0, 0, 200, 'square'))])).toEqual(free);
    expect(lines([paragraph('h', logo('page', 100, 0, 60, 30, 'square'))])).toEqual(free);
    expect(lines([paragraph('h', logo('page', 30, 0, 265, 400, 'square'))])).toEqual(free);
  });
});

const table = (rows: number) => ({
  type: 'table', colWidths: [320], jc: 'left', borders: {},
  cellMarginTop: 0, cellMarginBottom: 0, cellMarginLeft: 0, cellMarginRight: 0,
  rows: Array.from({ length: rows }, () => ({
    cells: [{ content: [paragraph('c')], colSpan: 1, vMerge: null, borders: {}, background: null, vAlign: 'top', widthPt: 320 }],
    rowHeight: null, rowHeightRule: 'auto', isHeader: false,
  })),
}) as unknown as BodyElement;

describe('a header drawing that body text wraps around', () => {
  const words = (count: number) => paragraph(Array.from({ length: count }, () => 'abcde').join(' '));

  it.each(['square', 'topAndBottom'] as const)('does not empty the pages when it covers the body (%s)', (kind) => {
    for (const mode of [14, 15]) {
      const body = [words(100)];
      const free = pageLines([paragraph('h')], mode, body);
      expect(free).toHaveLength(1);
      // To below the end of the body, and from 5pt below its start to its end.
      for (const [yPt, heightPt] of [[20, 255], [45, 215]] as const) {
        expect(pageLines([paragraph('h', logo('page', heightPt, 0, yPt, 400, kind))], mode, body)).toEqual(free);
      }
      // Half of the body is left: the text takes it.
      const half = pageLines([paragraph('h', logo('page', 110, 0, 150, 400, kind))], mode, body);
      expect(half.map((lines) => lines.length)).toEqual([11, 9]);
    }
  });

  it('leaves a table where it is, as a drawing of the body does', () => {
    const tops = (header: BodyElement[], body: BodyElement[]) => firstPage(header, 15, 40, {}, body).layers.body
      .flatMap((node) => (node.kind === 'table' ? [Math.round(node.flowBounds.yPt)] : []));
    for (const kind of ['square', 'topAndBottom'] as const) {
      const drawing = logo('page', 50, 0, 60, 200, kind);
      const ofBody = tops([paragraph('')], [paragraph('a', drawing), table(5), paragraph('z')]);
      expect(ofBody).toEqual([50]);
      expect(tops([paragraph('', drawing)], [paragraph('a'), table(5), paragraph('z')])).toEqual(ofBody);
    }
    // A logo that reaches 5pt into the body, over a table that opens it.
    expect(tops([paragraph('', logo('page', 45, 0, 0, 100, 'square'))], [table(5), paragraph('z')])).toEqual([40]);
  });
});

// WORD_PAGE_ANCHOR_REGION_REGISTRATION: a drawing placed from the page belongs
// to the page, whatever section of it holds the anchor.
describe('a drawing anchored in a later section of the page', () => {
  const words = (count: number) => paragraph(Array.from({ length: count }, () => 'abcde').join(' '));
  const geometry = { pageWidth: 400, pageHeight: 300, marginTop: 40, marginRight: 40, marginBottom: 40, marginLeft: 40, headerDistance: 10, footerDistance: 10 };
  const mark = { type: 'sectionBreak', kind: 'nextPage', columns: null, geom: geometry, titlePage: false } as unknown as BodyElement;
  const lines = (drawing: Run, start = 'continuous') =>
    bodyLines([], 15, [words(30), mark, paragraph('anchor', drawing)], start);
  /** The lines of the first section: the anchor line is the last of the page. */
  const above = (all: ReturnType<typeof lines>) => all.slice(0, -1);
  const free = lines(logo('page', 40, 0, 45, 200, 'none'));

  it('is wrapped by the section above it', () => {
    expect(above(free).map(({ x, y }) => [x, y])).toEqual([40, 50, 60, 70, 80, 90].map((y) => [40, y]));
    // From y 45 to 85: the first line, at 40 to 50, meets it too.
    const wrapped = above(lines(logo('page', 40, 0, 45, 200, 'square')));
    expect(wrapped.length).toBeGreaterThan(above(free).length);
    expect(wrapped.filter(({ y }) => y < 85).every(({ x }) => x === 200)).toBe(true);
    expect(wrapped.filter(({ y }) => y >= 85).every(({ x }) => x === 40)).toBe(true);
  });

  it('is not where it stands on the next page or keeps clear of the text', () => {
    const before = lines(logo('page', 40, 0, 45, 200, 'none'), 'nextPage');
    expect(before).toHaveLength(6);
    expect(lines(logo('page', 40, 0, 45, 200, 'square'), 'nextPage')).toEqual(before);
    expect(above(lines(logo('page', 40, 0, 200, 200, 'square')))).toEqual(above(free));
  });

  it('settles when the text it moves takes its anchor to the next page', () => {
    // The drawing, from y 45 to 195, leaves the text above the anchor no room
    // on the first page; on the page after it, the anchor takes it along.
    const pages = pageLines([], 15, [words(66), mark, paragraph('anchor', logo('page', 150, 0, 45, 400, 'square'))], 'continuous');
    expect(pages).toHaveLength(2);
    expect(pages[0]!.map(({ x, y }) => [x, y])).toEqual(Array.from({ length: 14 }, (_, index) => [40, 40 + index * 10]));
    expect(pages[1]).toHaveLength(1);
  });
});

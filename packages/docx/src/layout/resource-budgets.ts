import { scaleInternalLimit } from '@silurus/ooxml-core/worker';
/** Library resource policy shared by physical pagination and full note
 * acquisition. The ceiling is independent of authored page-admission rules. */
export const MAX_BODY_LAYOUT_PAGES = 10_000;

export function bodyLayoutPageLimit(scale: number): number {
  return scaleInternalLimit(MAX_BODY_LAYOUT_PAGES, scale);
}

/** Library resource policy: the top-level paragraphs and tables of one body.
 * An empty paragraph takes a few bytes of a compressed file and kilobytes once
 * read, so the limit is checked while they arrive, before layout begins. */
export const MAX_BODY_BLOCKS = 100_000;

/** Tables inside a cell of another, over the whole body. Each keeps a layout of
 * its own; nine levels of three each are thirty thousand in 12 KB. */
export const MAX_NESTED_TABLES = 5_000;

type BudgetedBlock = Readonly<{ type?: unknown; rows?: readonly Readonly<{
  cells: readonly Readonly<{ content?: readonly unknown[] }>[];
}>[] }>;

/** The two limits above, over the units of one body as they arrive. */
export function createBodyBlockBudget(scale = 1): (blocks: readonly unknown[]) => void {
  const maxBlocks = scaleInternalLimit(MAX_BODY_BLOCKS, scale);
  const maxNested = scaleInternalLimit(MAX_NESTED_TABLES, scale);
  let blockCount = 0;
  let nested = 0;
  return (blocks) => {
    blockCount += blocks.length;
    if (blockCount > maxBlocks) throw new Error(`Body block budget exceeded (${maxBlocks} blocks)`);
    const pending = blocks.filter((block) => (block as BudgetedBlock).type === 'table') as BudgetedBlock[];
    while (pending.length > 0) {
      for (const row of pending.pop()!.rows ?? []) {
        for (const cell of row.cells) {
          for (const block of cell.content ?? []) {
            if ((block as BudgetedBlock).type !== 'table') continue;
            nested += 1;
            if (nested > maxNested) throw new Error(`Nested table budget exceeded (${maxNested} tables)`);
            pending.push(block as BudgetedBlock);
          }
        }
      }
    }
  };
}

/** Full-note acquisition needs a bound independent of point advance: zero-
 * height paragraphs can contain arbitrarily many source nodes. One million
 * source units is a library resource ceiling for continuation-enabled footnotes
 * and document-end notes,
 * independent of authored layout semantics. Count strings by UTF-16 length and every
 * container/primitive once per source occurrence before any shaping occurs. */
export const MAX_FOOTNOTE_ACQUISITION_UNITS = 1_000_000;

/** Operational ceiling for one complete pagination execution, including all
 * field, reserve and anchor convergence passes and every continued footnote
 * and endnote. The legacy Footnote-prefixed identifiers serve both note kinds.
 * 32 million source units permit at most 32 maximum-sized full acquisitions;
 * smaller notes share the same aggregate allowance. This is library resource
 * governance, not an Office layout rule or a wall-clock/peak-memory guarantee.
 * Charge before each whole-story cache miss; page-local field/resource notes
 * cannot multiply a permitted million-unit source by the 10,000-page ceiling.
 * Immutable whole-story cache hits cost no new full acquisition and are free. */
export const MAX_FOOTNOTE_ACQUISITION_WORK_UNITS = 32_000_000;

export interface FootnoteAcquisitionWorkBudget {
  /** Callers supply the engine's immutable story roots, never mutable inputs. */
  sourceUnits(source: object): number;
  charge(source: object): void;
}

/** Pagination-scoped, weak source-size memo plus an aggregate debit. Values do
 * not retain source roots or acquired layouts. A failed/cancelled execution
 * releases its ledger; another pagination execution receives a fresh one. */
export function createFootnoteAcquisitionWorkBudget(scale = 1): FootnoteAcquisitionWorkBudget {
  const limit = scaleInternalLimit(MAX_FOOTNOTE_ACQUISITION_WORK_UNITS, scale);
  const weights = new WeakMap<object, number>();
  let spent = 0;
  const sourceUnits = (source: object) => {
    let weight = weights.get(source);
    if (weight === undefined) {
      weight = assertFootnoteAcquisitionBudget(source, scale);
      weights.set(source, weight);
    }
    return weight;
  };
  return Object.freeze({ sourceUnits, charge(source: object) {
    const weight = sourceUnits(source);
    if (weight > limit - spent) {
      throw new Error(`Footnote acquisition cumulative work budget exceeded (${limit} source units)`);
    }
    // Debits are never rolled back: acquisition attempted after this point may
    // fail, but its work must not become free on a convergence retry.
    spent += weight;
  } });
}

export function assertFootnoteAcquisitionBudget(source: unknown, scale = 1): number {
  const limit = scaleInternalLimit(MAX_FOOTNOTE_ACQUISITION_UNITS, scale);
  const pending: unknown[] = [source];
  let units = 0;
  while (pending.length > 0) {
    const value = pending.pop();
    units += typeof value === 'string' ? Math.max(1, value.length) : 1;
    if (units + pending.length > limit) {
      throw new Error(`Footnote acquisition source budget exceeded (${limit} source units)`);
    }
    if (value && typeof value === 'object') {
      // Iterate without making another array copy of a potentially large input.
      for (const key in value) {
        if (!Object.hasOwn(value, key)) continue;
        const child = (value as Record<string, unknown>)[key];
        if (++units + pending.length > limit) {
          throw new Error(`Footnote acquisition source budget exceeded (${limit} source units)`);
        }
        pending.push(child);
      }
    }
  }
  return units;
}

/** Library resource policy for one paragraph's retained anchor references.
 * Charge structural source visits plus run/text × exclusion-geometry pairs for
 * each counterfactual line measurement/projection pair, before doing that work.
 * Source units count keys/values and UTF-16 string length; line units count runs
 * and text length; geometry units count exclusions and polygon points. Eight
 * million units bound aggregate counterfactual amplification independently of the
 * acquisition-miss and convergence-pass ceilings. This is an operational work
 * model, not an OOXML rule or a wall-clock guarantee; individual shaping and
 * polygon algorithms retain their own resource limits. */
const MAX_PARAGRAPH_ANCHOR_REFERENCE_WORK_UNITS = 8_000_000;

export function createParagraphAnchorReferenceWorkBudget(
  paragraph: Readonly<{ runs: readonly unknown[] }>,
  scale = 1,
): Readonly<{ charge(exclusions: readonly Readonly<{ polygon: readonly unknown[] }>[]): void }> {
  let sourceUnits: number | undefined;
  let lineUnits = paragraph.runs.length;
  const limit = scaleInternalLimit(MAX_PARAGRAPH_ANCHOR_REFERENCE_WORK_UNITS, scale);
  let remaining = limit;
  const fail = (): never => { throw new Error(`Paragraph anchor reference work budget exceeded (${limit} units)`); };
  return Object.freeze({ charge(exclusions) {
    if (sourceUnits === undefined) {
      sourceUnits = 0;
      const pending: unknown[] = [paragraph];
      while (pending.length > 0) {
        const value = pending.pop();
        sourceUnits += typeof value === 'string' ? Math.max(1, value.length) : 1;
        if (sourceUnits + pending.length > remaining) fail();
        if (value && typeof value === 'object') {
          for (const key in value) {
            if (!Object.hasOwn(value, key)) continue;
            const child = (value as Record<string, unknown>)[key];
            if (key === 'text' && typeof child === 'string') lineUnits += child.length;
            if (++sourceUnits + pending.length > remaining) fail();
            pending.push(child);
          }
        }
      }
    }
    let geometryUnits = 1;
    for (const exclusion of exclusions) geometryUnits += 1 + exclusion.polygon.length;
    const work = sourceUnits + Math.max(1, lineUnits) * geometryUnits;
    if (!Number.isSafeInteger(work) || work > remaining) fail();
    // Never refund attempted work, including on failed acquisition.
    remaining -= work;
  } });
}

/** Library resource policy for one table grid. `w:gridSpan`, `w:gridBefore`
 * and `w:gridAfter` are bare numbers, and layout allocates the columns they
 * name in each row. Word makes no table of more than 63 columns; the ceiling
 * leaves room for other producers. */
export const MAX_TABLE_GRID_COLUMNS = 1_024;
export const MAX_TABLE_GRID_CELLS = 8_000_000;

export function assertTableGridBudget(
  table: Readonly<{ rows: readonly Readonly<{
    gridBefore?: number | null;
    gridAfter?: number | null;
    cells: readonly Readonly<{ colSpan: number }>[];
  }>[]; colWidths?: readonly unknown[] }>,
  requiredColumnCount: number,
): void {
  let columns = Math.max(requiredColumnCount, table.colWidths?.length ?? 0);
  for (const row of table.rows) {
    let count = Math.max(0, row.gridBefore ?? 0) + Math.max(0, row.gridAfter ?? 0);
    for (const cell of row.cells) count += Math.max(1, cell.colSpan || 1);
    columns = Math.max(columns, count);
  }
  if (columns > MAX_TABLE_GRID_COLUMNS) {
    throw new Error(`Table grid budget exceeded (${MAX_TABLE_GRID_COLUMNS} columns)`);
  }
  if (columns * table.rows.length > MAX_TABLE_GRID_CELLS) {
    throw new Error(`Table grid budget exceeded (${MAX_TABLE_GRID_CELLS} cells)`);
  }
}

import { describe, expect, it } from 'vitest';
import {
  assertTableGridBudget, createBodyBlockBudget, MAX_BODY_BLOCKS, MAX_NESTED_TABLES, MAX_TABLE_GRID_COLUMNS,
} from './resource-budgets.js';

const row = (colSpan: number, gridBefore = 0, gridAfter = 0) => ({ gridBefore, gridAfter, cells: [{ colSpan }] });

describe('document source budgets', () => {
  it('bounds the blocks of a body as they arrive', () => {
    const paragraphs = Array(MAX_BODY_BLOCKS / 2).fill({ type: 'paragraph' });
    const admit = createBodyBlockBudget();
    admit(paragraphs);
    admit(paragraphs);
    expect(() => admit([{ type: 'paragraph' }])).toThrow('Body block budget');
    const wide = createBodyBlockBudget(2);
    for (let unit = 0; unit < 4; unit += 1) wide(paragraphs);
  });

  it('bounds tables within tables at any depth, and not tables beside each other', () => {
    const table = (...content: object[]) => ({ type: 'table', rows: [{ cells: [{ content }] }] });
    const admit = createBodyBlockBudget();
    admit(Array(MAX_NESTED_TABLES * 2).fill(table({ type: 'paragraph' })));
    admit(Array(MAX_NESTED_TABLES / 2).fill(table(table(table()))));
    expect(() => admit([table(table())])).toThrow('Nested table budget');
  });

  it('bounds a table grid by every number that names columns', () => {
    const over = MAX_TABLE_GRID_COLUMNS + 1;
    expect(() => assertTableGridBudget({ rows: [row(MAX_TABLE_GRID_COLUMNS)] }, 0)).not.toThrow();
    expect(() => assertTableGridBudget({ rows: [row(over)] }, 0)).toThrow('columns');
    expect(() => assertTableGridBudget({ rows: [row(1, over)] }, 0)).toThrow('columns');
    expect(() => assertTableGridBudget({ rows: [row(1, 0, over)] }, 0)).toThrow('columns');
    expect(() => assertTableGridBudget({ rows: [row(1)] }, over)).toThrow('columns');
    expect(() => assertTableGridBudget({ rows: Array(9_000).fill(row(1_000)) }, 0)).toThrow('cells');
  });
});

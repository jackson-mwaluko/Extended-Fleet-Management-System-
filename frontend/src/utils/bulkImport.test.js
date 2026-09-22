import { describe, expect, it } from 'vitest';
import { buildBulkImportSelection, isBulkImportRowSelectable } from './bulkImport.js';

describe('bulk import row selection', () => {
  it('uses the API eligibility flag instead of importer-specific status names', () => {
    expect(isBulkImportRowSelectable({ status: 'alias', include: true })).toBe(true);
    expect(isBulkImportRowSelectable({ status: 'ready', include: false })).toBe(false);
  });

  it('supports an explicit selectable override for newer preview endpoints', () => {
    expect(isBulkImportRowSelectable({ include: false, selectable: true })).toBe(true);
    expect(isBulkImportRowSelectable({ include: true, selectable: false })).toBe(false);
  });

  it('builds the initial checkbox state from row eligibility', () => {
    expect(buildBulkImportSelection([
      { row: 2, status: 'warning', include: true },
      { row: 3, status: 'unmatched', include: false },
    ])).toEqual({ 2: true, 3: false });
  });
});

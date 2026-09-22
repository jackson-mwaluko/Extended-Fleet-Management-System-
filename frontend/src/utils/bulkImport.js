/**
 * Preview status names vary by importer. The API's eligibility flag is the
 * authoritative answer for whether the user may select a row for commit.
 */
export function isBulkImportRowSelectable(row) {
  if (!row) return false;
  if (typeof row.selectable === 'boolean') return row.selectable;
  return row.include === true;
}

export function buildBulkImportSelection(rows = []) {
  return Object.fromEntries(rows.map((row) => [row.row, isBulkImportRowSelectable(row)]));
}

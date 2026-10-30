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

/**
 * Summary-chip filters for the preview table. "excluded" is every row the API
 * won't let the user select (blocked, invalid, duplicate…).
 */
export function filterBulkImportRows(rows = [], filter = 'all', included = {}) {
  switch (filter) {
    case 'ready': return rows.filter((row) => isBulkImportRowSelectable(row));
    case 'excluded': return rows.filter((row) => !isBulkImportRowSelectable(row));
    case 'selected': return rows.filter((row) => !!included[row.row]);
    case 'unselected': return rows.filter((row) => isBulkImportRowSelectable(row) && !included[row.row]);
    case 'errors': return rows.filter((row) => isBulkImportRowError(row));
    case 'conflicts': return rows.filter((row) => row.identifierConflicts?.length);
    default: return rows;
  }
}

/** A row the user can't import because something is wrong with it ("unchanged" rows are fine). */
export function isBulkImportRowError(row) {
  return !!row && !isBulkImportRowSelectable(row) && row.status !== 'unchanged';
}

export function bulkImportRowLabel(row = {}) {
  return row.truck || row.registrationNumber || row.truckRegistration || row.driverName || row.driver || '';
}

/** Plain-language problem + fix for a blocked preview row. */
export function describeBulkImportIssue(row = {}) {
  const message = String(row.message || '');
  const conflict = /Registration (\S+) already belongs to an existing (truck|trailer)/i.exec(message);
  if (conflict) {
    const reg = conflict[1];
    const savedAs = conflict[2].toLowerCase();
    const usedAs = savedAs === 'truck' ? 'trailer' : 'truck';
    return {
      problem: `${reg} is already saved in FleetOps as a ${savedAs}, but this row lists it as the ${usedAs}.`,
      fix: `Correct the ${usedAs} plate in the spreadsheet. If ${reg} really is a ${usedAs}, remove the ${savedAs} record ${reg} first, then recheck.`,
    };
  }
  if (/missing (truck )?registration/i.test(message)) {
    return { problem: 'The registration cell is empty.', fix: 'Fill in the truck registration for this row and upload again.' };
  }
  if (/missing TC name/i.test(message)) {
    return { problem: 'No TC (coordinator) name is given.', fix: 'Add the TC name in this row and upload again.' };
  }
  if (/needs at least a name, phone or licence/i.test(message)) {
    return { problem: 'The driver has no name, phone or licence number.', fix: 'Fill in at least one of these and upload again.' };
  }
  if (/blocked until the driver can be added|enable external drivers|was not matched/i.test(message)) {
    return { problem: 'The driver is not in FleetOps and external drivers are switched off.', fix: 'Check the driver name, or turn on external drivers in Fleet settings, then recheck.' };
  }
  if (row.status === 'duplicate') {
    return { problem: message || 'This row repeats an earlier row in the file.', fix: 'Remove the repeated row from the spreadsheet.' };
  }
  if (row.status === 'truck_not_found') {
    return { problem: message || 'This truck is not in FleetOps.', fix: 'Check the plate, or import the truck first.' };
  }
  if (row.status === 'trailer_not_found') {
    return { problem: message || 'This trailer is not in FleetOps.', fix: 'Check the plate, or import the trailer first.' };
  }
  if (row.status === 'not_found') {
    return { problem: message || 'A record in this row was not found.', fix: 'Check the spelling in the spreadsheet, or add the record first.' };
  }
  return { problem: message || 'This row could not be processed.', fix: 'Correct this row in the spreadsheet and upload again.' };
}

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DocumentsTable, highlightedRow } from './TruckCompliancePage.jsx';

// A purchase for a compliance document links to its asset's page with the document highlighted.
const items = [
  { typeCode: 'ROAD_LICENCE', label: 'Road licence', status: 'VALID', document: { id: 'd2', number: 'TRA-124' } },
  { typeCode: 'INSURANCE', label: 'Insurance', status: 'EXPIRED', document: { id: 'd7', number: 'POL-9' } },
];

describe('the linked compliance document', () => {
  it('is the document itself, else the row of its type (renewed since)', () => {
    expect(highlightedRow(items, '?doc=d7&type=INSURANCE')).toBe('INSURANCE');
    expect(highlightedRow(items, '?doc=d1&type=ROAD_LICENCE')).toBe('ROAD_LICENCE'); // d1 was renewed as d2
    expect(highlightedRow(items, '')).toBeNull();
    expect(highlightedRow(items, '?doc=nope')).toBeNull();
  });

  it('is marked in the table', () => {
    window.history.pushState({}, '', '/compliance/trucks/v9?doc=d7&type=INSURANCE');
    render(<DocumentsTable items={items} />);
    expect(screen.getByText('POL-9').closest('tr')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('TRA-124').closest('tr')).not.toHaveAttribute('aria-current');
    window.history.pushState({}, '', '/');
  });
});

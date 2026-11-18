import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(async () => ({ data: { data: { hidden: [] } } })), put: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: http }));
const { default: TruckComplianceBoard, boardColumns, documentColumns, documentCoverage, ringGradient, truckBucket, truckFigures, KINDS } = await import('./TruckComplianceBoard.jsx');

const reqs = [{ id: 1, typeCode: 'INSURANCE', displayLabel: 'Insurance Expiry' }, { id: 2, typeCode: 'LATRA', displayLabel: 'LATRA Expiry' }];
const item = (typeCode, status, daysLeft = 50) => ({ typeCode, status, daysLeft, document: status === 'MISSING' ? null : { expiryDate: '2027-01-10' } });
const truck = (id, overallStatus, over = {}) => ({
  id, registrationNumber: `T${id}EPN`, make: 'HOWO', model: '430', driverName: `Driver ${id}`, coordinatorName: id % 2 ? 'SCOTT SCOTT' : 'EDWIN ROMAN',
  overallStatus, nextExpiryDate: '2027-01-10', nextExpiryDays: 50,
  items: [item('INSURANCE', 'VALID'), item('LATRA', overallStatus === 'MISSING' ? 'MISSING' : 'VALID')], ...over,
});
const rows = [
  truck(101, 'COMPLIANT'), truck(102, 'COMPLIANT', { nextExpiryDays: 12 }), truck(103, 'EXPIRING', { nextExpiryDays: 9 }),
  truck(104, 'MISSING', { nextExpiryDays: null }), truck(105, 'EXPIRED', { nextExpiryDays: -4 }), truck(106, 'UNVERIFIED'),
];
const itemFor = (row, req) => row.items.find((x) => x.typeCode === req.typeCode);
const Expiry = ({ item: it }) => <span>{it?.status || '—'}</span>;

const show = (props = {}) => render(
  <ThemeProvider theme={buildTheme('light')}>
    <TruckComplianceBoard rows={rows} reqs={reqs} itemFor={itemFor} ExpiryCell={Expiry} onOpen={vi.fn()} onAdd={vi.fn()} onRefresh={vi.fn()} onExport={vi.fn()} canManage {...props} />
  </ThemeProvider>,
);

describe('the truck compliance figures', () => {
  it('sorts each truck into one tab, and counts the fleet once', () => {
    expect(rows.map(truckBucket)).toEqual(['COMPLIANT', 'COMPLIANT', 'EXPIRING', 'OVERDUE', 'OVERDUE', 'UNVERIFIED']);
    expect(truckFigures(rows)).toEqual({ total: 6, compliant: 2, expiring: 1, overdue: 2, unverified: 1, dueForRenewal: 4 });
  });

  it('measures each document across the fleet, a missing one counting against it', () => {
    expect(documentCoverage(rows, reqs, itemFor).map((d) => [d.label, d.percent])).toEqual([['Insurance Expiry', 100], ['LATRA Expiry', 83]]);
  });

  it('draws the ring in proportion, and grey for an empty fleet', () => {
    expect(ringGradient([{ value: 1, color: '#0f0' }, { value: 1, color: '#f00' }], 2)).toBe('conic-gradient(#0f0 0deg 180deg, #f00 180deg 360deg)');
    expect(ringGradient([], 0)).toBe('#e5e7eb');
  });
});

describe('the truck compliance register', () => {
  it("shows each truck with the company's documents as columns, its driver and its coordinator — no chassis", () => {
    show();
    for (const head of ['Registration (Truck)', 'Make / Model', 'Insurance', 'LATRA', 'Assigned Driver', 'Transport Coord.', 'Compliance', 'Next Expiry', 'Days Left']) {
      expect(screen.getAllByText(head).length).toBeGreaterThan(0);
    }
    expect(screen.queryByText('Chassis')).toBeNull();
    expect(screen.getByText('T101EPN')).toBeInTheDocument();
    expect(screen.getByText('Driver 101')).toBeInTheDocument();
    expect(screen.getByText('All Trucks (6)')).toBeInTheDocument();
  });

  it('narrows to a tab, to a coordinator, and back with Reset', () => {
    show();
    fireEvent.click(screen.getByText('Overdue (2)'));
    expect(screen.getByText('Showing 1 – 2 of 2 trucks')).toBeInTheDocument();
    expect(screen.queryByText('T101EPN')).toBeNull();
    expect(screen.getByText('T104EPN')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reset/ }));
    expect(screen.getByText('T101EPN')).toBeInTheDocument();
  });

  it('pages through the trucks', () => {
    const many = Array.from({ length: 23 }, (_, i) => truck(200 + i, 'COMPLIANT'));
    show({ rows: many });
    expect(screen.getByText('Showing 1 – 10 of 23 trucks')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to page 3' }));
    expect(screen.getByText('Showing 21 – 23 of 23 trucks')).toBeInTheDocument();
    expect(screen.getByText('T222EPN')).toBeInTheDocument();
  });

  it('opens a truck, and adds a document for it from its menu', () => {
    const onOpen = vi.fn(); const onAdd = vi.fn();
    show({ onOpen, onAdd });
    fireEvent.click(screen.getByText('T103EPN'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 103 }));
    fireEvent.click(screen.getByRole('button', { name: 'More for T103EPN' }));
    fireEvent.click(within(screen.getByRole('menu')).getByText('Add or renew a document'));
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 103 }));
  });
});

describe('the trailer compliance register', () => {
  const trailers = [
    truck(301, 'COMPLIANT', { registrationNumber: 'T637EQH', trailerType: 'FLAT_BED', hookedTruckNumber: 'T141EQH', driverName: 'CHRISTOPHER SANGA' }),
    truck(302, 'MISSING', { registrationNumber: 'T795EPU', trailerType: 'SKELETAL', hookedTruckNumber: null, driverName: null }),
  ];
  it('shows each trailer with its type and the truck pulling it, in the same register', () => {
    show({ kind: 'trailer', rows: trailers });
    for (const head of ['Registration (Trailer)', 'Type', 'Hooked Truck', 'Assigned Driver', 'Transport Coord.']) expect(screen.getAllByText(head).length).toBeGreaterThan(0);
    expect(screen.getByText('All Trailers (2)')).toBeInTheDocument();
    expect(screen.getByText('T141EQH')).toBeInTheDocument();
    expect(screen.getByText('Flat bed')).toBeInTheDocument();
    expect(screen.getByText('Not hooked')).toBeInTheDocument();
    expect(document.querySelector('img[src="/images/fleet-trailer-side.webp"]')).toBeTruthy();
    expect(screen.getByText('Showing 1 – 2 of 2 trailers')).toBeInTheDocument();
  });
});

describe('the driver compliance register', () => {
  const people = [
    { id: 'd1', name: 'ALI HASSAN MWINYI', employeeNumber: 'DRV-0001', phone: '+255754123456', registrationNumber: 'T102EPN', licenceNumber: 'TZ-DL-458921', coordinatorName: 'FRANK OLUOCH', overallStatus: 'COMPLIANT', nextExpiryDate: '2027-06-14', nextExpiryDays: 214, items: [item('INSURANCE', 'VALID')] },
    { id: 'd2', name: 'ELIA PETER MSUYA', employeeNumber: 'DRV-0002', phone: null, registrationNumber: null, licenceNumber: null, coordinatorName: null, overallStatus: 'EXPIRING', nextExpiryDate: '2026-11-24', nextExpiryDays: 12, items: [item('INSURANCE', 'EXPIRING')] },
  ];
  it('shows each driver with the avatar, ID, phone, truck and licence — and their documents as columns', () => {
    const onOpen = vi.fn();
    show({ kind: 'driver', rows: people, onOpen });
    for (const head of ['Driver', 'Driver ID', 'Phone', 'Truck', 'Licence No.', 'Transport Coord.']) expect(screen.getAllByText(head).length).toBeGreaterThan(0);
    expect(screen.queryByText('Assigned Driver')).toBeNull();
    expect(screen.getByText('All Drivers (2)')).toBeInTheDocument();
    expect(screen.getByText('DRV-0001')).toBeInTheDocument();
    expect(screen.getByText('+255754123456')).toBeInTheDocument();
    expect(screen.getByText('No truck')).toBeInTheDocument();
    expect(document.querySelectorAll('img[src="/images/driver-avatar.webp"]')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'More for ELIA PETER MSUYA' })).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/Search driver/), { target: { value: 'tz-dl-458' } });
    expect(screen.getByText('Showing 1 – 1 of 1 drivers')).toBeInTheDocument();
    fireEvent.click(screen.getByText('ALI HASSAN MWINYI'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1' }));
  });
});

describe('choosing the columns', () => {
  it('lists every column, documents included, with what the row is always shown', () => {
    const cols = boardColumns(KINDS.driver, reqs);
    expect(cols[0]).toMatchObject({ key: 'identity', label: 'Driver', locked: true });
    expect(cols.map((c) => c.key)).toEqual(['identity', 'driverId', 'phone', 'truck', 'licence', 'passport', 'doc:INSURANCE', 'doc:LATRA', 'coordinator', 'compliance', 'nextExpiry', 'daysLeft']);
    expect(boardColumns(KINDS.trailer, []).map((c) => c.key)).toContain('hooked');
  });

  it("falls back to the rows' own documents when the requirements are not there", () => {
    expect(documentColumns([], [{ items: [{ typeCode: 'MEDICAL', label: 'Medical Certificate' }] }])).toEqual([{ id: 'MEDICAL', typeCode: 'MEDICAL', displayLabel: 'Medical Certificate' }]);
  });

  it("hides what the person unticks, saves it to their account, and opens with their saved choice", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    http.put.mockClear();
    show();
    fireEvent.click(screen.getByRole('button', { name: /Columns/ }));
    expect(screen.getByRole('checkbox', { name: 'Show Registration (Truck)' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show Assigned Driver' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show LATRA Expiry' }));
    expect(screen.queryByText('Driver 101')).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'LATRA' })).toBeNull();
    await vi.advanceTimersByTimeAsync(700);
    expect(http.put).toHaveBeenCalledTimes(1);
    expect(http.put).toHaveBeenCalledWith('/preferences/columns/compliance.trucks', { hidden: ['driver', 'doc:LATRA'] }, expect.anything());
    vi.useRealTimers();
  });

  it('opens with the columns saved on the account', async () => {
    http.get.mockResolvedValueOnce({ data: { data: { hidden: ['coordinator'] } } });
    show();
    await waitFor(() => expect(screen.queryByText('SCOTT SCOTT')).toBeNull());
    expect(screen.getByText('Driver 101')).toBeInTheDocument();
  });
});

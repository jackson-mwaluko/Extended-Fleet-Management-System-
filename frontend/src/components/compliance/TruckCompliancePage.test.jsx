import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

vi.mock('@google/model-viewer', () => ({}));
const day = (d) => new Date(Date.now() + d * 864e5).toISOString();
const item = (typeCode, label, d, status) => ({
  typeCode, label, required: true, status: status || (d <= 30 ? 'EXPIRING' : 'VALID'), daysLeft: d,
  document: status === 'MISSING' ? null : { id: typeCode, number: `${typeCode}-1`, issueDate: day(d - 365), expiryDate: day(d), isCurrent: true, typeCode, updatedAt: day(-10) },
});
const store = vi.hoisted(() => ({ data: {} }));
const http = vi.hoisted(() => ({ get: vi.fn(async (url) => { if (!(url in store.data)) throw new Error('404'); return { data: { data: store.data[url] } }; }) }));
vi.mock('../../api/client.js', () => ({ api: http }));
const { default: TruckCompliancePage, complianceAlerts, documentCounts, expiryTimeline } = await import('./TruckCompliancePage.jsx');

const truck = (over = {}) => ({
  asset: { id: 'v1', registrationNumber: 'T141EQH', make: 'HOWO', model: '430', chassisNumber: 'LZZ5', engineNumber: 'WD615', status: 'AVAILABLE' },
  links: { trailer: { id: 't1', registrationNumber: 'T637EQH' }, driver: { name: 'CHRISTOPHER DANIEL SANGA' }, coordinator: { name: 'KURUTHUM KURUTHUM' } },
  overallStatus: 'MISSING', compliancePercent: 75, nextExpiryDate: day(21), nextExpiryDays: 21,
  items: [item('INSURANCE', 'Insurance Expiry', 39), item('COMESA', 'COMESA Expiry', 21), item('SAFETY_STICKER', 'Safety Sticker', null, 'MISSING')],
  history: [], ...over,
});
const show = (props = {}) => render(
  <MemoryRouter><ThemeProvider theme={buildTheme('light')}>
    <TruckCompliancePage vehicleId="v1" canManage onBack={vi.fn()} onManage={vi.fn()} onRenew={vi.fn()} onAdd={vi.fn()} {...props} />
  </ThemeProvider></MemoryRouter>,
);

describe("one truck's compliance", () => {
  it('counts, orders and explains its documents', () => {
    const items = truck().items;
    expect(documentCounts(items)).toEqual({ total: 3, valid: 1, expiring: 1, overdue: 1 });
    expect(expiryTimeline(items).map((i) => i.typeCode)).toEqual(['COMESA', 'INSURANCE']);
    expect(complianceAlerts(items).map((a) => a.message)).toEqual(['Safety Sticker is missing', 'COMESA Expiry expires in 21 days']);
  });

  it('shows the truck as a picture when nothing is wrong with it, with who and what goes with it', async () => {
    store.data = { '/fleet/compliance/assets/VEHICLE/v1': truck(), '/fleet/vehicles/v1/components': { states: {} } };
    show();
    expect(await screen.findByText('Truck Compliance – T141EQH')).toBeInTheDocument();
    for (const text of ['HOWO 430', 'LZZ5', 'WD615', 'T637EQH', 'CHRISTOPHER DANIEL SANGA', 'KURUTHUM KURUTHUM']) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(document.querySelector('model-viewer')).toBeNull();
    expect(screen.getByAltText('Truck T141EQH')).toBeInTheDocument();
  });

  it('shows the 3D model when the truck is in trouble — an accident, or reported parts', async () => {
    store.data = {
      '/fleet/compliance/assets/VEHICLE/v1': truck({ asset: { ...truck().asset, status: 'ACCIDENT' } }),
      '/fleet/vehicles/v1/components': { states: { TRAILER_CONTAINER: { status: 'CRITICAL' } } },
    };
    show();
    await waitFor(() => expect(document.querySelector('model-viewer')).toBeTruthy());
    expect(screen.getByText('Truck: Accident')).toBeInTheDocument();
    expect(screen.getByText('Trailer Container · Critical')).toBeInTheDocument();
  });

  it("opens the hooked trailer's own compliance on its tab, and renews from there", async () => {
    const onRenew = vi.fn();
    store.data = {
      '/fleet/compliance/assets/VEHICLE/v1': truck(),
      '/fleet/compliance/assets/TRAILER/t1': { asset: { id: 't1', registrationNumber: 'T637EQH' }, overallStatus: 'COMPLIANT', compliancePercent: 100, items: [item('ROAD_LICENCE', 'Road Licence', 210)], history: [] },
    };
    show({ onRenew });
    fireEvent.click(await screen.findByRole('button', { name: /Trailer · T637EQH/ }));
    expect((await screen.findAllByText('Road Licence')).length).toBeGreaterThan(0);
    expect(screen.getByText(/All of the trailer's documents are valid/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Renew' }));
    expect(onRenew).toHaveBeenCalledWith('TRAILER', 't1', expect.objectContaining({ id: 'ROAD_LICENCE' }));
  });

  it('shows the interactive 3D model on the Truck 360 tab, reported parts coloured — and the plain model when none are', async () => {
    store.data = {
      '/fleet/compliance/assets/VEHICLE/v1': truck(),
      '/fleet/vehicles/v1/components': { states: { TRAILER_CONTAINER: { status: 'CRITICAL' } } },
    };
    show();
    expect(document.querySelector('model-viewer')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /Truck 360/ }));
    await waitFor(() => expect(document.querySelector('model-viewer')).toBeTruthy());
    expect(screen.getByText(/1 part reported/)).toBeInTheDocument();
    expect(screen.getByText('Truck 360 · T141EQH')).toBeInTheDocument();
  });

  it('says so when no trailer is hooked', async () => {
    store.data = { '/fleet/compliance/assets/VEHICLE/v1': truck({ links: { trailer: null, driver: null, coordinator: null } }) };
    show();
    fireEvent.click(await screen.findByRole('button', { name: /^Trailer$/ }));
    expect(screen.getByText('No trailer is hooked to T141EQH right now.')).toBeInTheDocument();
  });

  it("is the trailer's page too: its picture, no 3D or Truck 360, and the truck pulling it on its own tab", async () => {
    const onOpenPartner = vi.fn();
    store.data = {
      '/fleet/compliance/assets/TRAILER/t1': {
        asset: { id: 't1', registrationNumber: 'T637EQH', trailerType: 'FLAT_BED', make: 'CIMC', chassisNumber: 'TCH9' },
        links: { truck: { id: 'v1', registrationNumber: 'T141EQH', make: 'HOWO', model: '430' }, driver: { name: 'CHRISTOPHER DANIEL SANGA' }, coordinator: { name: 'KURUTHUM KURUTHUM' } },
        overallStatus: 'COMPLIANT', compliancePercent: 100, items: [item('ROAD_LICENCE', 'Road Licence', 210)], history: [],
      },
      '/fleet/compliance/assets/VEHICLE/v1': truck(),
    };
    show({ ownerType: 'TRAILER', vehicleId: 't1', onOpenPartner });
    expect(await screen.findByText('Trailer Compliance – T637EQH')).toBeInTheDocument();
    expect(screen.getByAltText('Trailer T637EQH')).toHaveAttribute('src', '/images/fleet-trailer-side.webp');
    expect(screen.getByText('Flat bed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Truck 360/ })).toBeNull();
    expect(document.querySelector('model-viewer')).toBeNull();
    expect(http.get).not.toHaveBeenCalledWith('/fleet/vehicles/t1/components', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: /Truck · T141EQH/ }));
    expect((await screen.findAllByText('COMESA Expiry')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Open truck page/ }));
    expect(onOpenPartner).toHaveBeenCalledWith('VEHICLE', 'v1');
  });
});

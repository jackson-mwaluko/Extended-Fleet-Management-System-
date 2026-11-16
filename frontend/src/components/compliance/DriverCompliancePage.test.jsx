import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const day = (d) => new Date(Date.now() + d * 864e5).toISOString();
const item = (typeCode, label, d, status, extra = {}) => ({
  typeCode, label, required: true, status: status || (d <= 30 ? 'EXPIRING' : 'VALID'), daysLeft: d,
  document: status === 'MISSING' ? null : { id: typeCode, number: `${typeCode}-1`, issueDate: day(d - 365), expiryDate: day(d), isCurrent: true, typeCode, updatedAt: day(-10), ...extra },
});
const store = vi.hoisted(() => ({ data: {} }));
const http = vi.hoisted(() => ({ get: vi.fn(async (url) => { if (!(url in store.data)) throw new Error('404'); return { data: { data: store.data[url] } }; }) }));
vi.mock('../../api/client.js', () => ({ api: http }));
const { default: DriverCompliancePage, driverFacts, verificationSummary, yearsSince } = await import('./DriverCompliancePage.jsx');

const driver = (over = {}) => ({
  asset: { id: 'd1' },
  profile: { name: 'ALI HASSAN MWINYI', employeeNumber: 'DRV-0001', phone: '+255754123456', email: 'ali@example.com', category: 'LONG_HAUL', joinedAt: '2023-03-15', nationality: 'Tanzanian', dateOfBirth: '1992-08-12', nationalId: '19920812-1234', licenceNumber: 'TZ-DL-458921', licenceIssue: '2016-01-10' },
  links: { truck: { id: 'v1', registrationNumber: 'T102EPN' }, trailer: { id: 't1', registrationNumber: 'T793EPU' }, coordinator: { name: 'FRANK OLUOCH' } },
  overallStatus: 'EXPIRING', compliancePercent: 80, nextExpiryDate: day(12), nextExpiryDays: 12,
  items: [item('DRIVING_LICENCE', 'Driving Licence', 210, null, { verificationStatus: 'VERIFIED', verifiedAt: '2026-11-01' }), item('MEDICAL', 'Medical Certificate', 12)],
  history: [], readiness: null, ...over,
});
const asset = (reg, items) => ({ asset: { registrationNumber: reg }, overallStatus: 'COMPLIANT', compliancePercent: 100, items, history: [] });
const show = (props = {}) => render(
  <ThemeProvider theme={buildTheme('light')}>
    <DriverCompliancePage driverId="d1" canManage onBack={vi.fn()} onManage={vi.fn()} onRenew={vi.fn()} onAdd={vi.fn()} onOpenPage={vi.fn()} onOpenProfile={vi.fn()} {...props} />
  </ThemeProvider>,
);

describe("one driver's compliance page", () => {
  it('works out ages, experience and medical status, a dash for what is not known', () => {
    expect(yearsSince('2000-01-01', new Date('2026-11-12').getTime())).toBe(26);
    expect(yearsSince(null)).toBeNull();
    const facts = Object.fromEntries(driverFacts({ nationality: 'Tanzanian' }, [{ typeCode: 'MEDICAL', status: 'VALID' }]).map((f) => [f.key, f.value]));
    expect(facts).toMatchObject({ nationality: 'Tanzanian', dob: '—', nida: '—', experience: '—', medical: 'Fit' });
    const v = verificationSummary(driver().items);
    expect(v).toMatchObject({ status: 'VERIFIED', unverified: 0 });
    expect(v.last.toISOString().slice(0, 10)).toBe('2026-11-01');
    expect(verificationSummary([{ document: { verificationStatus: 'PENDING' } }])).toMatchObject({ status: 'PENDING', unverified: 1 });
    expect(verificationSummary([])).toMatchObject({ status: 'NONE', last: null });
  });

  it('shows who the driver is, their documents, what needs attention and the truck and trailer they run', async () => {
    store.data = {
      '/fleet/compliance/assets/DRIVER/d1': driver(),
      '/fleet/compliance/assets/VEHICLE/v1': asset('T102EPN', [item('INSURANCE', 'Insurance Expiry', 39)]),
      '/fleet/compliance/assets/TRAILER/t1': asset('T793EPU', [item('C28', 'C28 Expiry', 49)]),
    };
    show();
    expect(await screen.findByText('ALI HASSAN MWINYI')).toBeInTheDocument();
    for (const text of ['DRV-0001', '+255754123456', 'FRANK OLUOCH', 'Long Haul', 'Tanzanian', '19920812-1234']) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.getByAltText('Driver ALI HASSAN MWINYI')).toHaveAttribute('src', '/images/driver-avatar.webp');
    expect(screen.getByText('Attention Required')).toBeInTheDocument();
    expect(screen.getByText('• Medical Certificate expires in 12 days')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Documents \(2\)/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Truck · T102EPN/ })).toBeInTheDocument();
    expect(screen.getAllByText('T793EPU').length).toBeGreaterThan(0);
  });

  it("opens the truck's full compliance on its tab, and its own page from there", async () => {
    const onOpenPage = vi.fn();
    store.data = {
      '/fleet/compliance/assets/DRIVER/d1': driver(),
      '/fleet/compliance/assets/VEHICLE/v1': asset('T102EPN', [item('INSURANCE', 'Insurance Expiry', 39)]),
    };
    show({ onOpenPage });
    fireEvent.click(await screen.findByRole('button', { name: /Truck · T102EPN/ }));
    await waitFor(() => expect(screen.getAllByText('Insurance Expiry').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: /Open truck page/ }));
    expect(onOpenPage).toHaveBeenCalledWith('VEHICLE', 'v1');
  });

  it('says so when the driver has no truck', async () => {
    store.data = { '/fleet/compliance/assets/DRIVER/d1': driver({ links: { truck: null, trailer: null, coordinator: null } }) };
    show();
    expect(await screen.findByText('No truck assigned')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Truck$/ }));
    expect(screen.getByText('This driver has no truck assigned right now.')).toBeInTheDocument();
  });

  it('shows a real photo when the driver has one', async () => {
    store.data = { '/fleet/compliance/assets/DRIVER/d1': driver({ profile: { ...driver().profile, photoUrl: '/uploads/ali.jpg' } }) };
    show();
    expect(await screen.findByAltText('Driver ALI HASSAN MWINYI')).toHaveAttribute('src', '/uploads/ali.jpg');
  });
});

import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

vi.mock('../../api/client.js', () => ({ api: { post: vi.fn(async () => ({ data: { data: null } })), get: vi.fn(async () => ({ data: { data: [] } })) } }));
vi.mock('./PlaceField.jsx', () => ({ default: ({ label, value }) => <input aria-label={label} value={value} readOnly /> }));

const { default: RouteFormDialog } = await import('./RouteFormDialog.jsx');

const form = {
  name: '', origin: 'Dar es Salaam', destination: 'Tunduma', distanceKm: '1000', complianceOperation: 'CROSS_BORDER', borders: [], charges: [], restStops: [],
  plannedFuelLitres: '400',
  refuelPoints: [
    { stationName: 'Lake Oil – Chalinze', locationName: 'Chalinze', expectedLitres: '200', pricePerLitre: '3100', currency: 'TZS' },
    { stationName: 'Puma – Mbeya', locationName: 'Mbeya', expectedLitres: '100', pricePerLitre: '3250', currency: 'TZS' },
  ],
};

describe('route form refuelling', () => {
  it('costs each station and the route total from the fuel prices', () => {
    render(<ThemeProvider theme={buildTheme('light')}><RouteFormDialog open form={form} setForm={() => {}} onClose={() => {}} onSave={() => {}} /></ThemeProvider>);
    expect(screen.getByDisplayValue('620,000')).toBeInTheDocument(); // 200 L × 3,100
    expect(screen.getByDisplayValue('325,000')).toBeInTheDocument(); // 100 L × 3,250
    expect(screen.getByText('300 of 400 L placed at stations')).toBeInTheDocument();
    // 945,000 for 300 L (average 3,150) + 100 L not placed at that average = 1,260,000.
    expect(screen.getByText('Fuel expense for the route: 1,260,000 TZS')).toBeInTheDocument();
    expect(screen.getByText('Dar es Salaam')).toBeInTheDocument(); // header banner
  });
});

describe('route form border fees', () => {
  const borders = [{ borderIn: 'Tunduma (TZ)', borderOut: 'Nakonde (ZM)' }, { borderIn: 'Kasumbalesa (ZM)', borderOut: 'Kasumbalesa (CD)' }];
  function Harness({ initial }) {
    const [f, setF] = useState(initial);
    return <ThemeProvider theme={buildTheme('light')}><RouteFormDialog open form={f} setForm={setF} onClose={() => {}} onSave={() => {}} /></ThemeProvider>;
  }

  it('picks the border post from the crossings entered above', () => {
    render(<Harness initial={{ ...form, borders, charges: [{ code: 'TOLL_GATE', label: '', location: '', basis: 'PER_TRIP', amount: '', currency: 'TZS' }] }} />);
    // Switching the charge to a border fee fills in the first border post.
    fireEvent.mouseDown(screen.getAllByRole('combobox').find((el) => el.textContent === 'Toll gate'));
    fireEvent.click(screen.getByRole('option', { name: 'Border fee' }));
    const post = screen.getByRole('combobox', { name: /Border post/ });
    expect(post).toHaveTextContent('Tunduma (TZ)');
    // Every post from every crossing is offered, with its side.
    fireEvent.mouseDown(post);
    const list = within(screen.getByRole('listbox'));
    expect(list.getAllByRole('option').map((o) => o.querySelector('p').textContent)).toEqual(['Tunduma (TZ)', 'Nakonde (ZM)', 'Kasumbalesa (ZM)', 'Kasumbalesa (CD)']);
    expect(list.getByText('Crossing 2 · border out (in: Kasumbalesa (ZM))')).toBeInTheDocument();
    fireEvent.click(list.getAllByRole('option')[1]);
    expect(screen.getByRole('combobox', { name: /Border post/ })).toHaveTextContent('Nakonde (ZM)');
  });

  it('flags a border fee whose post is no longer among the borders', () => {
    render(<Harness initial={{ ...form, borders: borders.slice(0, 1), charges: [{ code: 'BORDER_FEE', label: 'Mutukula', location: 'Mutukula', basis: 'PER_TRIP', amount: '50', currency: 'USD' }] }} />);
    expect(screen.getByText('No longer among this route’s borders')).toBeInTheDocument();
  });

  it('asks for a border crossing when none is entered', () => {
    render(<Harness initial={{ ...form, borders: [], charges: [{ code: 'BORDER_FEE', label: '', location: '', basis: 'PER_TRIP', amount: '', currency: 'USD' }] }} />);
    expect(screen.getByText('Add a border crossing first')).toBeInTheDocument();
    expect(screen.getByText('Border posts come from Border Crossings above')).toBeInTheDocument();
  });
});

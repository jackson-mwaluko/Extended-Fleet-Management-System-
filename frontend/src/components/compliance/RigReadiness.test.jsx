import { fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import RigReadiness, { combinedCounts, reasonText } from './RigReadiness.jsx';

const ok = (ownerType, typeCode, label, daysLeft) => ({ ownerType, typeCode, label, status: 'OK', reason: null, daysLeft, blocksTrip: true, minimumValidityDays: 30 });
const held = (ownerType, typeCode, label, reason, daysLeft) => ({ ownerType, typeCode, label, status: 'NOT_DISPATCHABLE', reason, daysLeft, blocksTrip: true, minimumValidityDays: 30 });
const local = { operation: 'LOCAL', label: 'Local / Domestic', eligible: true, minimumValidityDays: 30, hasTruck: true, hasTrailer: true, blockers: [],
  checked: [ok('VEHICLE', 'INSURANCE', 'Insurance Expiry', 39), ok('TRAILER', 'LATRA', 'LATRA Expiry', 69)] };
const c28 = held('TRAILER', 'C28', 'C28 Expiry', 'LESS_THAN_MINIMUM_VALIDITY', 12);
const transit = { ...local, operation: 'TRANSIT', label: 'Transit goods', eligible: false, blockers: [c28],
  checked: [...local.checked, ok('VEHICLE', 'COMESA', 'COMESA Expiry', 131), c28] };
const detail = (items) => ({ compliancePercent: 100, items });
const truck = { id: 'v1', reg: 'T102EPN', detail: detail([{ typeCode: 'INSURANCE', status: 'VALID', required: true, document: { id: 'd1' } }]) };
const trailer = { id: 't1', reg: 'T793EPU', detail: detail([{ typeCode: 'C28', status: 'EXPIRING', required: true, document: { id: 'c28doc' } }, { typeCode: 'LATRA', status: 'MISSING', required: true, document: null }]) };
const show = (props = {}) => render(
  <ThemeProvider theme={buildTheme('light')}>
    <RigReadiness readiness={[local, transit]} truck={truck} trailer={trailer} onRenew={vi.fn()} onAdd={vi.fn()} {...props} />
  </ThemeProvider>,
);

describe('local and transit readiness', () => {
  it('says why a document holds the rig', () => {
    expect(reasonText(c28)).toBe('Only 12 days left — needs 30');
    expect(reasonText(held('VEHICLE', 'X', 'X', 'EXPIRED', -3))).toBe('Expired 3 days ago');
    expect(reasonText(ok('VEHICLE', 'X', 'X', 39))).toBe('Valid · 39 days left');
  });

  it("counts the truck's and trailer's documents together", () => {
    expect(combinedCounts(truck.detail, trailer.detail)).toEqual({ total: 3, valid: 2, percent: 67 });
  });

  it('shows the rig coupled, and a verdict for each operation with what holds it', () => {
    show();
    expect(screen.getByText('Coupled')).toBeInTheDocument();
    expect(screen.getByText('Ready for local only')).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('Not ready')).toBeInTheDocument();
    expect(screen.getByText('1 document holds the rig back.')).toBeInTheDocument();
    expect(screen.getByText('Only 12 days left — needs 30')).toBeInTheDocument();
    expect(screen.getAllByText(/Trailer · T793EPU/).length).toBe(2);
  });

  it('renews the blocking document on the right asset', () => {
    const onRenew = vi.fn();
    show({ onRenew });
    const row = screen.getByText('Only 12 days left — needs 30').parentElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Renew' }));
    expect(onRenew).toHaveBeenCalledWith('TRAILER', 't1', { id: 'c28doc' });
  });

  it('says when no trailer is hooked, and when readiness is unavailable', () => {
    show({ trailer: { id: null, reg: null, detail: null }, readiness: [{ ...local, hasTrailer: false }] });
    expect(screen.getByText('No trailer hooked')).toBeInTheDocument();
    expect(screen.getByText(/only the truck was checked/)).toBeInTheDocument();
  });

  it('copes without a verdict from the server', () => {
    show({ readiness: null });
    expect(screen.getByText(/could not be worked out/)).toBeInTheDocument();
  });
});

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: { code: 'DRV-0042' } } })), post: vi.fn() } }));
const { default: AddDriverDialog, stepProblem, normalisePhone } = await import('./AddDriverDialog.jsx');

const vehicles = [{ id: 'v1', registrationNumber: 'T278EMJ', status: 'AVAILABLE', assignedCoordinatorId: 'c1', assignedDriver: { id: 'd1', name: 'Rashid' }, hookedTrailer: null }];
const base = { hasTruck: false, employeeId: '', externalName: 'Demo Driver', externalPhone: '0754 123 456', licenceNumber: '', category: 'LOCAL' };

describe('Add driver form', () => {
  it('checks each step: name and phone, then the licence, then the truck', () => {
    expect(stepProblem(0, { form: { ...base, externalName: '' }, vehicles })).toMatch(/full name/);
    expect(stepProblem(0, { form: { ...base, externalPhone: '' }, vehicles })).toMatch(/phone/);
    expect(stepProblem(0, { form: base, vehicles })).toBeNull();
    expect(stepProblem(1, { form: base, vehicles })).toMatch(/licence number/);
    expect(stepProblem(1, { form: { ...base, licenceNumber: 'L1' }, vehicles, passportProblem: 'Transit drivers need a passport number' })).toMatch(/passport/);
    expect(stepProblem(2, { form: { ...base, hasTruck: true, vehicleId: 'v1', coordinatorId: 'c1' }, vehicles })).toMatch(/current driver/);
    expect(stepProblem(2, { form: base, vehicles })).toBeNull();
  });

  it('writes Tanzanian phone numbers with +255', () => {
    expect(normalisePhone('0754 123 456')).toBe('+255754123456');
    expect(normalisePhone('754123456')).toBe('+255754123456');
    expect(normalisePhone('255754123456')).toBe('+255754123456');
    expect(normalisePhone('+254700000000')).toBe('+254700000000');
  });

  it('shows the steps, the automatic Driver ID, and does not move on with a step unfinished', async () => {
    render(<AddDriverDialog open onClose={() => {}} form={{ ...base, externalName: '' }} setForm={() => {}} employees={[]} vehicles={vehicles} trailers={[]} coordinators={[]} isTc={false} saving={false} onSave={() => {}} />);
    expect(screen.getAllByText('Driver details').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Documents').length).toBeGreaterThan(0);
    expect(await screen.findByDisplayValue(/DRV-0042/)).toBeInTheDocument();
    expect(screen.getByText(/Date of birth/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(screen.getByText(/Type the driver's full name/)).toBeInTheDocument();
    expect(screen.getByText('Basic personal and contact information.')).toBeInTheDocument();
  });
});

import { fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import ComplianceActionDesk, { deskFigures, dueText, urgencyOf } from './ComplianceActionDesk.jsx';

const day = 864e5;
const at = (days) => new Date(Date.now() + days * day).toISOString();
const tasks = [
  { id: 'a1', title: 'Renew Latra · expired', priority: 'CRITICAL', status: 'OPEN', dueAt: at(-3), asset: { ownerType: 'VEHICLE', id: 'v1', label: 'T311ENH' }, document: { id: 'd1', typeCode: 'LATRA', label: 'LATRA' } },
  { id: 'a2', title: 'Renew Insurance · 6 days remaining', priority: 'HIGH', status: 'IN_PROGRESS', dueAt: at(5), asset: { ownerType: 'TRAILER', id: 't1', label: 'T730EEN' }, document: { id: 'd2', typeCode: 'INSURANCE', label: 'Insurance' } },
  { id: 'a3', title: 'Renew Licence · 30 days remaining', priority: 'LOW', status: 'ACKNOWLEDGED', dueAt: at(30), asset: { ownerType: 'DRIVER', id: 'p1', label: 'Juma Ally' }, document: { id: 'd3', typeCode: 'LICENCE', label: 'Licence' } },
];
const show = (props) => render(<ThemeProvider theme={buildTheme('light')}><ComplianceActionDesk tasks={tasks} onTransition={vi.fn()} {...props} /></ThemeProvider>);

describe('the compliance action desk', () => {
  it('counts and words the tasks by when they bite', () => {
    expect(deskFigures(tasks)).toEqual({ open: 3, critical: 1, overdue: 1, week: 1, underWay: 2 });
    expect(urgencyOf(tasks[0])).toBe('OVERDUE');
    expect(dueText(tasks[0])).toBe('Expired 3 days ago');
    expect(dueText(tasks[1])).toBe('Expires in 5 days');
  });

  it('groups the tasks, names the asset, and acts on them', () => {
    const onTransition = vi.fn(); const onOpenAsset = vi.fn(); const onRenew = vi.fn();
    show({ onTransition, onOpenAsset, onRenew });
    expect(screen.getByRole('heading', { name: 'Compliance Action Desk' })).toBeInTheDocument();
    expect(screen.getByText('Already expired or past due')).toBeInTheDocument();
    expect(screen.getByText('Due this week')).toBeInTheDocument();
    expect(screen.getByText('Renew LATRA')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'T311ENH' }));
    expect(onOpenAsset).toHaveBeenCalledWith(tasks[0].asset);
    fireEvent.click(screen.getAllByRole('button', { name: 'Acknowledge' })[0]);
    expect(onTransition).toHaveBeenCalledWith('a1', 'ACKNOWLEDGE');
    fireEvent.click(screen.getAllByRole('button', { name: 'Renew' })[0]);
    expect(onRenew).toHaveBeenCalledWith(tasks[0]);
  });

  it('narrows to a figure and to a search', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /Critical/ , pressed: false }));
    expect(screen.queryByText('Renew Insurance')).not.toBeInTheDocument();
    expect(screen.getByText('Showing 1 of 3 tasks.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open Tasks/ }));
    fireEvent.change(screen.getByPlaceholderText(/Search truck/), { target: { value: 'juma' } });
    expect(screen.getByText('Renew Licence')).toBeInTheDocument();
    expect(screen.queryByText('Renew LATRA')).not.toBeInTheDocument();
  });

  it('stays calm when there is nothing to do', () => {
    show({ tasks: [] });
    expect(screen.getByText('Nothing needs doing')).toBeInTheDocument();
    expect(within(screen.getByRole('heading', { name: 'Compliance Action Desk' }).closest('div').parentElement.parentElement).getByText('All clear')).toBeInTheDocument();
  });

  it('shows which tasks are on a booked truck, and filters to them', async () => {
    const { default: Desk, bookingLine } = await import('./ComplianceActionDesk.jsx');
    const { render: r, screen: sc, fireEvent: fe } = await import('@testing-library/react');
    const booked = { id: 'k1', title: 'Renew Latra · expired', priority: 'CRITICAL', status: 'OPEN', dueAt: '2026-11-01', asset: { ownerType: 'VEHICLE', id: 'v1', label: 'T168EQH' }, booking: { number: 'BKG-0002', clientName: 'TEST', eta: '2027-01-26T08:00:00Z', truck: 'T168EQH', tripNumber: 'SHP-202611-0003' } };
    const plain = { id: 'k2', title: 'Renew Insurance · expired', priority: 'CRITICAL', status: 'OPEN', dueAt: '2026-11-01', asset: { ownerType: 'TRAILER', id: 't1', label: 'T730EEN' } };
    r(<Desk tasks={[booked, plain]} onTransition={() => {}} />);
    expect(sc.getByText(/Booked for TEST \(BKG-0002\) · T168EQH · SHP-202611-0003 · loads 26 Jan 2027/)).toBeInTheDocument();
    fe.click(sc.getByRole('button', { name: /Booked Trucks/ }));
    expect(sc.queryByText('T730EEN')).not.toBeInTheDocument();
    expect(bookingLine(null)).toBe('');
  });
});


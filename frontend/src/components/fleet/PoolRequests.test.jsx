import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const api = { get: vi.fn(), post: vi.fn(async () => ({ data: { success: true } })) };
vi.mock('../../api/client.js', () => ({ api }));
const { default: PoolRequestsDialog, POOL_ACTION } = await import('./PoolRequests.jsx');

const rows = [
  { id: 'r1', status: 'PENDING', requestedById: 'tc1', requestedBy: 'Scotty Kybe', createdAt: new Date().toISOString(), reason: 'Old driver on long leave', driver: { name: 'DEMO 001', stillInPool: true }, vehicle: { registrationNumber: 'T278EMJ' } },
  { id: 'r2', status: 'REJECTED', requestedById: 'tc1', requestedBy: 'Scotty Kybe', createdAt: new Date().toISOString(), decisionNote: 'Driver needed elsewhere', decidedBy: 'TM One', driver: { name: 'X' }, vehicle: { registrationNumber: 'T1' } },
];

describe('Reserve driver requests', () => {
  it('words the button as the admin set it', () => {
    expect(POOL_ACTION.PICK.short).toBe('Pick');
    expect(POOL_ACTION.REQUEST.short).toBe('Request');
  });

  it('an approver approves, which puts the driver on', async () => {
    const onChanged = vi.fn();
    render(<PoolRequestsDialog open onClose={() => {}} rows={rows} canApprove myUserId="tm1" onChanged={onChanged} />);
    expect(screen.getByText('DEMO 001 → T278EMJ')).toBeInTheDocument();
    expect(screen.getByText(/Old driver on long leave/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve: put on T278EMJ' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/fleet/pool-requests/r1/approve', { note: '' }, expect.anything()));
    expect(onChanged).toHaveBeenCalledWith('approve');
  });

  it('rejecting needs a reason the TC will see', async () => {
    render(<PoolRequestsDialog open onClose={() => {}} rows={rows} canApprove myUserId="tm1" onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(screen.getByRole('button', { name: 'Reject request' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Why is it rejected/), { target: { value: 'Truck is in the workshop' } });
    expect(screen.getByRole('button', { name: 'Reject request' })).toBeEnabled();
  });

  it('the TC sees their request and can cancel it, and the answers', () => {
    render(<PoolRequestsDialog open onClose={() => {}} rows={rows} canApprove={false} myUserId="tc1" onChanged={() => {}} />);
    expect(screen.getByRole('button', { name: 'Cancel my request' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Answered/ }));
    expect(screen.getByText(/Driver needed elsewhere/)).toBeInTheDocument();
  });
});

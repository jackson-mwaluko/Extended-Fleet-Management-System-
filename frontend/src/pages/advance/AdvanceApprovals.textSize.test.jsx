import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const queue = [
  { id: 'a1', reference: 'SA-1', status: 'PENDING_MANAGER', requestedAmount: '300000', installment: '100000', numberOfInstallments: 3, remainingNetSnapshot: '650000', requiresGceo: true, reason: 'Medical expenses', employee: { firstName: 'Asha', lastName: 'Mussa' } },
  { id: 'a2', reference: 'SA-2', status: 'PENDING_MANAGER', requestedAmount: '100000', installment: '100000', numberOfInstallments: 1, remainingNetSnapshot: '800000', employee: { firstName: 'Juma', lastName: 'Ali' } },
];

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: url.startsWith('/advances/queue') ? queue : [] } })),
    post: vi.fn(async () => ({ data: { data: {} } })),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'DEPARTMENT_MANAGER', hrPermissions: ['advance.team.review', 'advance.disburse'] } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

const { textAtScales, textSizeProblems, unsizedText } = await import('../../theme/textScaleProbe.jsx');
const { default: AdvanceApprovals } = await import('./AdvanceApprovals.jsx');
const { api } = await import('../../api/client.js');

const ready = async () => { await screen.findByText('SA-1'); await new Promise((r) => setTimeout(r, 100)); };

it('sums up the queue and reviews a request', async () => {
  render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><AdvanceApprovals /></MemoryRouter></ThemeProvider>);
  await screen.findByText('SA-1');
  expect(screen.getByText('Awaiting You')).toBeInTheDocument();
  expect(screen.getByText('GCEO')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: 'Review' })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/advances/a1/decide', { stage: 'MANAGER', decision: 'APPROVED', comment: '' }));
});

it('follows the Text size setting everywhere, with the shared sizes', async () => {
  const lists = await textAtScales(<AdvanceApprovals />, ready);
  expect(textSizeProblems(lists)).toEqual([]);
  const [normal] = await textAtScales(<AdvanceApprovals />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});

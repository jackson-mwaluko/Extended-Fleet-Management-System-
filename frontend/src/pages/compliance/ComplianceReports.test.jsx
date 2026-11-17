import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, default: http }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../utils/downloadBlob.js', () => ({ downloadBlob: vi.fn(), blobErrorMessage: vi.fn(async () => 'x') }));

const { default: ComplianceReports, reportRequest, COMPLIANCE_REPORTS } = await import('./ComplianceReports.jsx');
const view = () => render(<ThemeProvider theme={buildTheme()}><ComplianceReports /></ThemeProvider>);

beforeEach(() => { http.get.mockReset(); http.get.mockResolvedValue({ data: new Blob(['x']) }); });

describe('Compliance reports', () => {
  it('lists the all-in-one reports and the three registers', () => {
    view();
    for (const r of COMPLIANCE_REPORTS) expect(screen.getByText(r.title)).toBeInTheDocument();
  });

  it('asks the server for the right report', () => {
    const all = COMPLIANCE_REPORTS.find((r) => r.key === 'complete');
    const reg = COMPLIANCE_REPORTS.find((r) => r.key === 'register-TRAILER');
    const exp = COMPLIANCE_REPORTS.find((r) => r.key === 'expiry');
    expect(reportRequest(all, 'pdf')).toEqual({ url: '/fleet/compliance/reports/export', params: { report: 'complete', format: 'pdf' } });
    expect(reportRequest(reg, 'xlsx')).toEqual({ url: '/fleet/compliance/export.xlsx', params: { ownerType: 'TRAILER' } });
    expect(reportRequest(exp, 'docx', 60).params).toEqual({ report: 'expiry', format: 'docx', days: 60 });
  });

  it('downloads the expiry schedule for the chosen horizon', async () => {
    view();
    fireEvent.click(screen.getByRole('button', { name: '90 days' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download Document Expiry Schedule as PDF' }));
    await waitFor(() => expect(http.get).toHaveBeenCalledWith('/fleet/compliance/reports/export', expect.objectContaining({ params: { report: 'expiry', format: 'pdf', days: 90 }, responseType: 'blob' })));
  });
});

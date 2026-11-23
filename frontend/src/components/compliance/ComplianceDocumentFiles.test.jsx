import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
vi.mock('../fleet/DriverDocumentsCard.jsx', () => ({ downloadFile: vi.fn() }));
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { data: { key: 'fleet/scan.pdf', url: '/api/files/fleet/scan.pdf', fileName: 'scan.pdf', mimeType: 'application/pdf' } } })), patch: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: http }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
const { default: ComplianceDocumentFiles, fileSummary } = await import('./ComplianceDocumentFiles.jsx');

const items = [
  { typeCode: 'INSURANCE', label: 'Insurance Expiry', status: 'VALID', document: { id: 'd1', typeCode: 'INSURANCE', number: 'POL-1', expiryDate: '2027-08-27', fileUrl: '/api/files/c/ins.pdf', fileName: 'ins.pdf', mimeType: 'application/pdf', verificationStatus: 'VERIFIED' } },
  { typeCode: 'COMESA', label: 'COMESA Expiry', status: 'VALID', document: { id: 'd2', typeCode: 'COMESA', number: 'Y-9', expiryDate: '2027-03-23', fileUrl: null } },
  { typeCode: 'C40', label: 'C40 Expiry', status: 'MISSING', document: null },
];
const history = [{ id: 'old1', typeCode: 'INSURANCE', number: 'POL-0', expiryDate: '2026-08-27', fileUrl: '/api/files/c/old.pdf', isCurrent: false, createdAt: '2025-08-01' }];

describe('the Documents tab', () => {
  it('shows every active document with its scan, and what is missing', async () => {
    const onAdd = vi.fn(); const onRenew = vi.fn();
    render(<ComplianceDocumentFiles items={items} history={history} subject="T109ETQ" onAdd={onAdd} onRenew={onRenew} top={<div>Trailer registration card</div>} />);
    expect(screen.getByText('Trailer registration card')).toBeInTheDocument();
    expect(screen.getByText('1 with a scan')).toBeInTheDocument();
    expect(screen.getByText('1 without a scan')).toBeInTheDocument();
    expect(screen.getByText('1 missing')).toBeInTheDocument();
    expect(screen.getByText(/No. POL-1/)).toBeInTheDocument();
    expect(screen.getByText('Verified')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onAdd).toHaveBeenCalledWith('C40');
    fireEvent.click(screen.getByRole('button', { name: '1 earlier' }));
    expect(screen.getByText(/POL-0/)).toBeInTheDocument();
    expect(fileSummary(items)).toEqual({ total: 3, onFile: 1, noScan: 1, missing: 1 });
  });

  it('uploads a scan onto the record on file, without renewing it', async () => {
    const onChanged = vi.fn(); const onRenew = vi.fn();
    render(<ComplianceDocumentFiles items={items} history={[]} subject="T101EPN" onRenew={onRenew} onAdd={vi.fn()} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole('button', { name: 'Upload scan' }));
    expect(onRenew).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Upload scan · COMESA Expiry/)).toBeInTheDocument();
    const file = new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' });
    fireEvent.change(within(dialog).getByLabelText('Scan file'), { target: { files: [file] } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/fleet/compliance/documents/d2', expect.objectContaining({ fileUrl: '/api/files/fleet/scan.pdf', fileName: 'scan.pdf' }), expect.anything()));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
});

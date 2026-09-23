import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CargoReports from './CargoReports.jsx';
import { api, downloadFile } from '../../../api/client.js';

const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../../../api/client.js', () => ({ api: { get: vi.fn() }, downloadFile: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));
vi.mock('../../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('./useCargoMasters.js', () => ({ useCargoMasters: () => ({ clients: [], locations: [] }) }));
vi.mock('./CargoShipmentDetail.jsx', () => ({ default: () => null }));
vi.mock('./CargoShipments.jsx', () => ({ default: () => null }));

const report = {
  total: 1, summary: { Records: 1 },
  columns: [
    ['truck', 'Truck number'], ['client', 'Client'], ['route', 'Route'], ['direction', 'Direction'],
    ['tat', 'TAT'], ['actualTonnage', 'Tonnage'], ['loadingDate', 'Date'], ['status', 'Status'],
    ['expectedRevenue', 'Expected revenue'], ['shipmentNumber', 'Shipment #'], ['driver', 'Driver'],
  ].map(([key, header]) => ({ key, header, width: 16 })),
  rows: [{ id: 'one', truck: 'T970EMR', client: 'BENZECO', route: 'DAR → KABWE', direction: 'NB',
    tat: 2, actualTonnage: '1', loadingDate: '21/09/2026', status: 'OFFLOADED', expectedRevenue: '6,400' }],
};
beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: { data: report } });
});
describe('loading report view', () => {
  it('shows offloading tonnes, difference and actual revenue with general search', async () => {
    const columns = [
      ...report.columns.slice(0, 5),
      { key: 'deliveredTonnage', header: 'Tonnage', width: 11 },
      { key: 'offloadedDate', header: 'Date', width: 20 }, report.columns[7],
      { key: 'varianceTonnage', header: 'Ton difference', width: 16 },
      { key: 'actualRevenue', header: 'Actual revenue', width: 18 },
      report.columns[8], report.columns[9],
    ];
    api.get.mockResolvedValue({ data: { data: { ...report, columns } } });
    render(<CargoReports pathname="/fleet/cargo/reports/offloading" />);
    await screen.findByRole('columnheader', { name: 'Actual revenue' });
    expect(screen.getAllByRole('columnheader').map((cell) => cell.getAttribute('data-field'))).toEqual(columns.slice(0, 10).map((c) => c.key));
    expect(screen.queryByRole('columnheader', { name: 'Expected revenue' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'T970EMR' } });
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/fleet/cargo/reports/offloading/preview', { params: { search: 'T970EMR' } }));
  });
  it('shows the requested nine default columns and offers column selection', async () => {
    render(<CargoReports pathname="/fleet/cargo/reports/loading" />);
    await screen.findByRole('columnheader', { name: 'Expected revenue' });
    expect(screen.getAllByRole('columnheader').map((cell) => cell.getAttribute('data-field'))).toEqual(
      report.columns.slice(0, 9).map((c) => c.key),
    );
    expect(screen.queryByRole('columnheader', { name: 'Shipment #' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Search')).toHaveAttribute('placeholder', 'Truck, client, route or any detail');
    expect(screen.getByRole('button', { name: /columns/i })).toBeInTheDocument();
  });
  it('sends general search to both preview and Excel export', async () => {
    render(<CargoReports pathname="/fleet/cargo/reports/loading" />);
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'T970EMR BENZECO' } });
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/fleet/cargo/reports/loading/preview', {
      params: { search: 'T970EMR BENZECO' },
    }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Export Excel' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Export Excel' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith(
      '/fleet/cargo/reports/loading/export?search=T970EMR+BENZECO', 'cargo-loading.xlsx',
    ));
  });
});

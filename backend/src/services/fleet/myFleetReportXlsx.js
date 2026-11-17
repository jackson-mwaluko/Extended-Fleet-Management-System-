import { buildSectionWorkbook } from '../../utils/exporter.js';
import { fleetRowAlerts } from './myFleetReportPdf.js';

const pretty = (s) => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : '');
const num = (v) => (v == null || v === '' ? '' : Number(v));
const date = (v) => (v ? new Date(v) : '');

/** Excel version of the Transport Desk report: Summary, Current fleet and Safari tonnage sheets. */
export async function buildMyFleetWorkbook({ context, fleet, safari }) {
  const rows = (fleet.rows || []).map((r) => ({ ...r, alerts: fleetRowAlerts(r) }));
  const s = safari.summary || {};
  const onSafari = rows.filter((r) => r.trip).length;

  const wb = await buildSectionWorkbook({
    title: 'Transport Desk — Fleet & Safari Report',
    companyName: context.company?.name,
    brand: context.brand,
    addressLines: context.addressLines || [],
    logoBuffer: context.logo,
    summary: {
      Trucks: rows.length,
      Drivers: rows.filter((r) => r.driver).length,
      'On safari': onSafari,
      Available: rows.length - onSafari,
      'Need attention': rows.filter((r) => r.alerts.length).length,
      'Loaded (t)': s.loadedTonnes ?? 0,
      'Offloaded (t)': s.offloadedTonnes ?? 0,
      'Net difference (t)': s.netDifferenceTonnes ?? 0,
    },
    sections: [
      {
        title: 'Current fleet',
        columns: [
          { header: 'Truck', key: 'truck', width: 14 },
          { header: 'Trailer', key: 'trailer', width: 14 },
          { header: 'Driver', key: 'driver', width: 30 },
          { header: 'Phone', key: 'phone', width: 16 },
          { header: 'Status', key: 'status', width: 14 },
          { header: 'From', key: 'origin', width: 16 },
          { header: 'To', key: 'destination', width: 16 },
          { header: 'Load (t)', key: 'load', width: 10 },
          { header: 'Location', key: 'location', width: 24 },
          { header: 'Readiness', key: 'readiness', width: 16 },
          { header: 'Attention', key: 'attention', width: 40 },
        ],
        rows: rows.map((r) => ({
          truck: r.vehicle?.registrationNumber || '',
          trailer: r.trailer?.registrationNumber || 'No trailer',
          driver: r.driver?.displayName || 'No driver',
          phone: r.driver?.phone || '',
          status: r.trip ? pretty(r.trip.status) : 'Available',
          origin: r.trip?.origin || '',
          destination: r.trip?.destination || '',
          load: num(r.trip?.loadedTonnes),
          location: r.currentLocation?.label || 'Pending',
          readiness: r.readiness?.status === 'WARNING' ? 'Ready · warning' : pretty(r.readiness?.status || 'UNKNOWN'),
          attention: r.alerts.map((a) => a.text).join(' · ') || 'All good',
        })),
      },
      {
        title: 'Trip status',
        columns: [
          { header: 'Truck', key: 'truck', width: 14 },
          { header: 'Trailer', key: 'trailer', width: 14 },
          { header: 'Driver', key: 'driver', width: 30 },
          { header: 'Trip', key: 'trip', width: 18 },
          { header: 'Stage', key: 'stage', width: 12 },
          { header: 'Allocated', key: 'allocated', width: 18 },
          { header: 'Client', key: 'client', width: 22 },
          { header: 'Cargo', key: 'cargo', width: 20 },
          { header: 'From', key: 'origin', width: 16 },
          { header: 'To', key: 'destination', width: 16 },
          { header: 'Loaded', key: 'loadedAt', width: 18 },
          { header: 'Left', key: 'departed', width: 18 },
          { header: 'Border in', key: 'borderIn', width: 18 },
          { header: 'Border out', key: 'borderOut', width: 18 },
          { header: 'Arrived', key: 'arrived', width: 18 },
          { header: 'Offloaded', key: 'offloaded', width: 18 },
          { header: 'Loaded t', key: 'loadedT', width: 10 },
          { header: 'Offloaded t', key: 'offloadedT', width: 12 },
          { header: 'Difference t', key: 'diffT', width: 12 },
          { header: 'Status', key: 'status', width: 14 },
        ],
        rows: (safari.rows || []).map((r) => ({
          truck: r.truck, trailer: r.trailer, driver: r.driver, trip: r.tripNumber,
          stage: r.stage || '', allocated: date(r.allocatedAt), client: r.client || '', cargo: r.cargo || '',
          origin: r.origin || '', destination: r.destination || '',
          loadedAt: date(r.loadedAt), departed: date(r.journeyStartedAt), borderIn: date(r.borderArrivalAt), borderOut: date(r.borderExitAt),
          arrived: date(r.destinationArrivalAt), offloaded: date(r.offloadingCompletedAt || r.offloadingStartedAt),
          loadedT: num(r.loadedTonnes), offloadedT: num(r.offloadedTonnes), diffT: num(r.tonnageDifference),
          status: pretty(r.status),
        })),
      },
    ],
  });

  // Readable date and tonnage formats on the data sheets.
  for (const ws of wb.worksheets.slice(1)) {
    ws.eachRow((row, i) => {
      if (i <= 3) return;
      row.eachCell((cell) => {
        if (cell.value instanceof Date) cell.numFmt = 'dd mmm yyyy hh:mm';
        else if (typeof cell.value === 'number') cell.numFmt = '#,##0.00';
      });
    });
  }
  // Highlight tonnage differences over 0.5 t on the safari sheet.
  const safariSheet = wb.worksheets[2];
  safariSheet?.eachRow((row, i) => {
    if (i <= 3) return;
    const diff = row.getCell(15).value;
    if (typeof diff === 'number' && Math.abs(diff) > 0.5) row.getCell(15).font = { bold: true, color: { argb: 'FFB42318' } };
  });
  return wb;
}

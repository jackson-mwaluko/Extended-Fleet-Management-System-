import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { writeCompany } from '../../services/finance/guards.js';
import { loadCostLines } from '../../services/finance/ledger.service.js';
import { ledgerWindow } from '../../services/finance/glRegister.service.js';
import { D, round2 } from '../../services/finance/money.js';
import { invoiceCancellationDate, issuedInvoiceWhere } from '../../services/finance/invoicePosting.js';

export function summarizeJobs(entries, trips, workshop) {
  const jobs = new Map();
  const append = (entry, kind, job) => {
    const id = `${kind}:${job.id}:${entry.currency}`;
    const row = jobs.get(id) || { id, jobId: job.id, kind, number: job.number || job.jobNumber, description: job.description || [job.origin, job.destination].filter(Boolean).join(' → '), currency: entry.currency, cost: D(0), revenue: D(0), entries: [] };
    row[entry.side] = row[entry.side].plus(entry.amount);
    row.entries.push(entry);
    jobs.set(id, row);
  };
  for (const entry of entries) {
    if (trips.has(entry.tripId)) append(entry, 'Trip', trips.get(entry.tripId));
    if (workshop.has(entry.jobId)) append(entry, 'Workshop', workshop.get(entry.jobId));
  }
  return [...jobs.values()].map((row) => ({ ...row, revenue: round2(row.revenue), cost: round2(row.cost), margin: round2(row.revenue.minus(row.cost)), entries: row.entries.sort((a, b) => new Date(a.date) - new Date(b.date)) }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || b.number.localeCompare(a.number) || a.currency.localeCompare(b.currency));
}

export const jobLedger = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const { from, to } = ledgerWindow(req.query);
  const [costs, invoices] = await Promise.all([
    loadCostLines({ companyId }, { from, to }),
    prisma.finInvoiceLine.findMany({
      where: { tripId: { not: null }, invoice: { companyId, AND: [issuedInvoiceWhere, { OR: [{ issueDate: { gte: from, lte: to } }, { status: 'CANCELLED', updatedAt: { gte: from, lte: to } }] }] } },
      select: { id: true, tripId: true, amount: true, description: true, invoice: { select: { id: true, number: true, currency: true, issueDate: true, status: true, updatedAt: true } } },
    }),
  ]);
  const costEntries = costs.filter((row) => !row.pending && (row.tripId || row.source === 'WORKSHOP_JOB'))
    .filter((row) => new Date(row.date) >= from && new Date(row.date) <= to)
    .map((row) => ({
      id: `${row.source}:${row.sourceId}`, tripId: row.tripId, jobId: row.source === 'WORKSHOP_JOB' ? row.sourceId : null,
      source: row.source, date: row.date, label: row.label, amount: row.amount, currency: row.currency, side: 'cost',
      link: row.source === 'WORKSHOP_JOB' ? `/workshop/issues?job=${encodeURIComponent(row.sourceId)}` : row.tripId ? `/finance/trips?trip=${encodeURIComponent(row.tripId)}` : null,
    }));
  const invoiceEntries = invoices.flatMap((line) => {
    const invoice = line.invoice;
    const row = { id: `INVOICE_LINE:${line.id}`, tripId: line.tripId, source: 'INVOICE', date: invoice.issueDate, amount: Number(line.amount), currency: invoice.currency, side: 'revenue', label: `${invoice.number} · ${line.description}`, link: `/finance/receivables?invoice=${encodeURIComponent(invoice.id)}` };
    const cancelled = invoiceCancellationDate(invoice);
    return cancelled ? [row, { ...row, id: `${row.id}:cancel`, date: cancelled, source: 'INVOICE_CANCEL', amount: -row.amount, label: `Cancelled ${row.label}` }] : [row];
  }).filter((row) => row.date >= from && row.date <= to);
  const entries = [...costEntries, ...invoiceEntries];
  const ids = (key) => [...new Set(entries.map((row) => row[key]).filter(Boolean))];
  const [trips, workshop] = await Promise.all([
    prisma.trip.findMany({ where: { companyId, id: { in: ids('tripId') } }, select: { id: true, number: true, origin: true, destination: true } }),
    prisma.workshopJob.findMany({ where: { companyId, id: { in: ids('jobId') } }, select: { id: true, jobNumber: true, description: true, labourCost: true, partsCost: true } }),
  ]);
  const jobs = new Map(workshop.map((row) => [row.id, row]));
  const detail = entries.flatMap((entry) => {
    const job = jobs.get(entry.jobId);
    if (!job) return [entry];
    const labour = Number(job.labourCost);
    const parts = Number(job.partsCost);
    const other = round2(D(entry.amount).minus(labour).minus(parts));
    if (other < 0) return [entry];
    return [['labour', 'Labour', labour], ['parts', 'Parts', parts], ['other', 'Other job cost', other]]
      .filter(([, , amount]) => amount > 0)
      .map(([key, label, amount]) => ({ ...entry, id: `${entry.id}:${key}`, label: `${job.jobNumber} · ${label}`, amount }));
  });
  res.json({ success: true, data: summarizeJobs(detail, new Map(trips.map((row) => [row.id, row])), jobs) });
});

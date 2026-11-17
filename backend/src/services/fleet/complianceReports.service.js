/*
 * The Compliance reports: what each one holds, built from the compliance
 * registers (one row per truck, trailer or driver with its documents).
 * The controller loads the registers and sends the result as a branded
 * PDF, Word or Excel report, the same way the Fleet reports are sent.
 *
 *   complete      every truck, trailer and driver: compliance %, problems, next expiry
 *   noncompliant  only those that are not fully compliant, with what is wrong
 *   expiry        every document expired or expiring within N days, soonest first
 *   new           added recently with no documents yet
 */
export const COMPLIANCE_REPORTS = ['complete', 'noncompliant', 'expiry', 'new'];
export const OWNERS = [
  ['VEHICLE', 'Trucks', 'Truck'],
  ['TRAILER', 'Trailers', 'Trailer'],
  ['DRIVER', 'Drivers', 'Driver'],
];

const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const pct = (n, d) => (d ? Math.round((n / d) * 100) : 100);
const nameOf = (owner, r) => (owner === 'DRIVER' ? r.name || '—' : r.registrationNumber || '—');

/** What is wrong with one truck, trailer or driver, in a few words per document. */
export function problemsOf(row) {
  const out = [];
  for (const i of row.items || []) {
    if (!i.required) continue;
    if (i.status === 'MISSING') out.push(`${i.label}: missing`);
    else if (i.status === 'EXPIRED') out.push(`${i.label}: expired${i.daysLeft != null ? ` ${Math.abs(i.daysLeft)}d ago` : ''}`);
    else if (i.status === 'EXPIRING') out.push(`${i.label}: ${i.daysLeft}d left`);
    else if (i.status === 'REJECTED') out.push(`${i.label}: rejected`);
    else if (i.status === 'UNVERIFIED') out.push(`${i.label}: not verified`);
  }
  return out;
}

function overviewColumns(owner, withProblems) {
  return [
    { header: 'S/N', key: 'sn', width: 6, pdfWidth: 30 },
    { header: owner === 'DRIVER' ? 'Driver' : owner === 'TRAILER' ? 'Trailer' : 'Truck', key: 'name', width: 22, pdfWidth: 95 },
    ...(owner === 'DRIVER' ? [{ header: 'Truck', key: 'truck', width: 14, pdfWidth: 62 }] : []),
    ...(owner === 'TRAILER' ? [{ header: 'Hooked to', key: 'truck', width: 14, pdfWidth: 62 }] : []),
    { header: 'Compliance', key: 'percent', width: 12, pdfWidth: 58 },
    { header: 'Expired', key: 'expired', width: 9, pdfWidth: 44 },
    { header: 'Expiring', key: 'expiring', width: 9, pdfWidth: 46 },
    { header: 'Missing', key: 'missing', width: 9, pdfWidth: 44 },
    { header: 'Next expiry', key: 'nextExpiry', width: 14, pdfWidth: 66 },
    { header: 'Blocking', key: 'blocks', width: 11, pdfWidth: 50 },
    { header: 'Status', key: 'status', width: 13, pdfWidth: 60 },
    ...(withProblems ? [{ header: 'What needs doing', key: 'problems', width: 60, pdfWidth: 300 }] : []),
  ];
}

function overviewRows(owner, rows, withProblems) {
  return rows.map((r, i) => ({
    sn: i + 1,
    name: nameOf(owner, r),
    truck: owner === 'DRIVER' ? r.registrationNumber || '—' : r.hookedTruckNumber || '—',
    percent: `${r.compliancePercent ?? 0}%`,
    expired: r.expiredCount || 0,
    expiring: r.expiringCount || 0,
    missing: r.missingCount || 0,
    nextExpiry: day(r.nextExpiryDate),
    blocks: (r.blockingCount || 0) > 0 ? 'Yes' : 'No',
    status: pretty(r.overallStatus),
    ...(withProblems ? { problems: problemsOf(r).join('; ') || '—' } : {}),
  }));
}

function headline(registers) {
  const summary = {};
  let all = 0;
  let ok = 0;
  for (const [owner, plural] of OWNERS) {
    const rows = registers[owner] || [];
    const good = rows.filter((r) => r.overallStatus === 'COMPLIANT').length;
    all += rows.length;
    ok += good;
    summary[`${plural} compliant`] = `${good} of ${rows.length} (${pct(good, rows.length)}%)`;
  }
  const every = OWNERS.flatMap(([o]) => registers[o] || []);
  summary['Overall compliance'] = `${pct(ok, all)}%`;
  summary['Blocking dispatch'] = every.filter((r) => (r.blockingCount || 0) > 0).length;
  summary['Expired documents'] = every.reduce((n, r) => n + (r.expiredCount || 0), 0);
  summary['Expiring documents'] = every.reduce((n, r) => n + (r.expiringCount || 0), 0);
  summary['Missing documents'] = every.reduce((n, r) => n + (r.missingCount || 0), 0);
  return summary;
}

/**
 * @param report     one of COMPLIANCE_REPORTS
 * @param registers  { VEHICLE: rows, TRAILER: rows, DRIVER: rows } from the compliance registers
 * @param options    { days } for the expiry schedule; { fresh } = newAssetsAwaitingCompliance() for 'new'
 */
export function buildComplianceReport(report, registers, { days = 30, fresh = null, now = new Date() } = {}) {
  const asAt = `Compliance position as at ${day(now)}`;

  if (report === 'complete') {
    return {
      title: 'Complete Compliance Report',
      reportPeriod: asAt,
      summary: headline(registers),
      sections: OWNERS.map(([owner, plural]) => {
        const rows = [...(registers[owner] || [])].sort((a, b) => (a.compliancePercent ?? 0) - (b.compliancePercent ?? 0));
        return { title: plural, columns: overviewColumns(owner, false), rows: overviewRows(owner, rows, false) };
      }),
    };
  }

  if (report === 'noncompliant') {
    const bad = Object.fromEntries(OWNERS.map(([o]) => [o, (registers[o] || []).filter((r) => r.overallStatus !== 'COMPLIANT')]));
    const summary = Object.fromEntries(OWNERS.map(([o, plural]) => [`${plural} not compliant`, `${bad[o].length} of ${(registers[o] || []).length}`]));
    summary['Blocking dispatch'] = OWNERS.flatMap(([o]) => bad[o]).filter((r) => (r.blockingCount || 0) > 0).length;
    return {
      title: 'Non-Compliant Trucks, Trailers & Drivers',
      reportPeriod: asAt,
      summary,
      sections: OWNERS.map(([owner, plural]) => {
        const rows = bad[owner].sort((a, b) => (b.blockingCount || 0) - (a.blockingCount || 0) || (a.compliancePercent ?? 0) - (b.compliancePercent ?? 0));
        return { title: plural, columns: overviewColumns(owner, true), rows: overviewRows(owner, rows, true) };
      }),
    };
  }

  if (report === 'expiry') {
    const docs = [];
    for (const [owner, , single] of OWNERS) {
      for (const r of registers[owner] || []) {
        for (const i of r.items || []) {
          if (!i.document?.expiryDate || i.daysLeft == null || i.daysLeft > days) continue;
          docs.push({ type: single, name: nameOf(owner, r), document: i.label, number: i.document.number || '—', expiry: day(i.document.expiryDate), daysLeft: i.daysLeft, status: i.daysLeft < 0 ? 'Expired' : 'Expiring' });
        }
      }
    }
    docs.sort((a, b) => a.daysLeft - b.daysLeft);
    return {
      title: `Document Expiry Schedule — next ${days} days`,
      reportPeriod: asAt,
      summary: {
        'Already expired': docs.filter((d) => d.daysLeft < 0).length,
        'Expiring within 7 days': docs.filter((d) => d.daysLeft >= 0 && d.daysLeft <= 7).length,
        [`Expiring within ${days} days`]: docs.filter((d) => d.daysLeft >= 0).length,
        'Documents listed': docs.length,
      },
      columns: [
        { header: 'S/N', key: 'sn', width: 6, pdfWidth: 30 },
        { header: 'Type', key: 'type', width: 10, pdfWidth: 50 },
        { header: 'Truck / Trailer / Driver', key: 'name', width: 26, pdfWidth: 130 },
        { header: 'Document', key: 'document', width: 28, pdfWidth: 140 },
        { header: 'Number', key: 'number', width: 18, pdfWidth: 90 },
        { header: 'Expiry date', key: 'expiry', width: 14, pdfWidth: 70 },
        { header: 'Days left', key: 'days', width: 10, pdfWidth: 55 },
        { header: 'Status', key: 'status', width: 11, pdfWidth: 55 },
      ],
      rows: docs.map((d, i) => ({ ...d, sn: i + 1, days: d.daysLeft < 0 ? `${Math.abs(d.daysLeft)} overdue` : d.daysLeft })),
    };
  }

  if (report === 'new') {
    const lists = { VEHICLE: fresh?.trucks || [], TRAILER: fresh?.trailers || [], DRIVER: fresh?.drivers || [] };
    return {
      title: 'New Trucks, Trailers & Drivers Without Documents',
      reportPeriod: asAt,
      summary: Object.fromEntries(OWNERS.map(([o, plural]) => [`New ${plural.toLowerCase()}`, lists[o].length])),
      sections: OWNERS.map(([owner, plural, single]) => ({
        title: plural,
        columns: [{ header: 'S/N', key: 'sn', width: 6, pdfWidth: 30 }, { header: single, key: 'name', width: 30, pdfWidth: 200 }, { header: 'Added on', key: 'added', width: 16, pdfWidth: 90 }, { header: 'Documents', key: 'docs', width: 14, pdfWidth: 80 }],
        rows: lists[owner].map((x, i) => ({ sn: i + 1, name: x.label, added: day(x.createdAt), docs: 'None yet' })),
      })),
    };
  }

  throw new Error(`Unknown compliance report: ${report}`);
}

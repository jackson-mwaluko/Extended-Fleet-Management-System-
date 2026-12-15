import { describe, it, expect, vi } from 'vitest';
import zlib from 'node:zlib';
import fs from 'node:fs';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));

import { missingFacts, splitAnswers, reportForm, defaultDetails, cleanDetails, imageInfo, caseFacts } from '../src/services/sheq/incidentReport.service.js';
import { incidentPdf, incidentDocx, textBlocks } from '../src/services/sheq/incidentReportFiles.js';

/** A small solid-colour PNG, built by hand. */
function png(w, h, [r, g, b]) {
  const crc = (buf) => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const base = (over = {}) => ({
  report: {
    id: 'r1', reportNumber: 'SR-2026-000123', companyId: 'cA', categoryLabel: 'Road traffic accident', categoryCode: 'RTA', serviceArea: 'SAFETY', severity: 'MAJOR', status: 'UNDER_INVESTIGATION',
    description: 'Truck T 123 ABC was hit from behind by a private car while slowing for a speed bump near Chalinze.', createdAt: new Date('2026-12-14T09:10:00Z'),
    eventAt: null, location: null, gpsLat: null, anyoneInjured: null, propertyDamaged: true, estimatedLoss: null, vehicleInvolved: true, policeRef: null,
    thirdPartyInvolved: null, witnessDetails: null, immediateAction: null, fatalityCount: 0, history: [], responses: [], comments: [], attachments: [], ...over,
  },
  company: { name: 'MWB Logistics' }, investigation: null, rootCauses: [], actions: [], who: { u1: 'Asha Mushi' },
  vehicle: { registrationNumber: 'T 123 ABC', make: 'Scania' }, trip: { number: 'TRP-0042', origin: 'Dar es Salaam', destination: 'Morogoro' }, driverName: 'Juma Kassim',
  reporter: 'Juma Kassim', photos: [],
});

describe('incident reports', () => {
  it('asks for the important facts the case is missing', () => {
    const keys = missingFacts(base()).map((q) => q.key);
    expect(keys).toEqual(expect.arrayContaining(['eventAt', 'location', 'anyoneInjured', 'estimatedLoss', 'policeRef', 'thirdPartyInvolved', 'witnessDetails', 'immediateAction', 'likelyCause', 'photos']));
    expect(keys).not.toContain('vehicleText'); // the truck is linked
    const full = missingFacts(base({ eventAt: new Date(), location: 'Chalinze', anyoneInjured: false, estimatedLoss: 2500000, policeRef: 'OB/12/2026', thirdPartyInvolved: false, witnessDetails: 'Turnboy', immediateAction: 'Cones placed' }));
    expect(full.map((q) => q.key)).toEqual(['likelyCause', 'photos']);
  });

  it('saves answers onto the case, and keeps the rest on the report', () => {
    const { caseData, extra } = splitAnswers({ eventAt: '2026-12-14T07:30', location: 'Chalinze', anyoneInjured: false, estimatedLoss: '2500000', likelyCause: 'Car following too close', junk: '' });
    expect(caseData).toMatchObject({ location: 'Chalinze', anyoneInjured: false, estimatedLoss: 2500000 });
    expect(caseData.eventAt).toBeInstanceOf(Date);
    expect(extra).toEqual({ likelyCause: 'Car following too close' });
  });

  it('reads PNG and JPEG sizes and refuses other files', () => {
    expect(imageInfo(png(40, 30, [200, 0, 0]))).toEqual({ type: 'png', width: 40, height: 30 });
    expect(imageInfo(Buffer.from('not an image at all, just text....'))).toBeNull();
  });

  it('gives the AI only the facts on the case', () => {
    const f = caseFacts(base(), { likelyCause: 'Following too close' });
    expect(f).toMatchObject({ case: 'SR-2026-000123', vehicle: 'T 123 ABC', driver: 'Juma Kassim', answersFromSheq: { likelyCause: 'Following too close' } });
  });

  it('fills the form from the case: categories, consequence, truck and trailer, customer', () => {
    const c = base({ serviceArea: 'SAFETY', severity: 'SERIOUS', propertyDamaged: true, anyoneInjured: true, environmentAffected: true, location: 'Sionje, Mbeya' });
    c.trailer = 'T 251 ESK';
    c.customer = 'TEKACCESS';
    const d = defaultDetails(c, { firstName: 'Timothy', lastName: 'Mbughuni', email: 'timothy@example.com' });
    expect(d.categories).toEqual(['SAFETY', 'ENVIRONMENTAL', 'PROPERTY_DAMAGE']);
    expect(d).toMatchObject({ truck: 'T 123 ABC/T 251 ESK', customer: 'TEKACCESS', routeSite: 'Dar es Salaam - Morogoro', consequenceActual: 'HIGH', costEstimation: 'To be estimated', contactName: 'Timothy Mbughuni', preparedBy: 'Timothy Mbughuni' });
    expect(cleanDetails({ categories: ['SAFETY', 'NOPE'], consequenceActual: 'HUGE', furtherInvestigation: true, injuries: '  Forehead  ' }))
      .toMatchObject({ categories: ['SAFETY'], consequenceActual: null, furtherInvestigation: true, injuries: 'Forehead' });
  });

  it('makes the PDF and Word incident report forms, with the photos', async () => {
    const c = base({
      serviceArea: 'SAFETY', severity: 'SERIOUS', eventAt: new Date('2026-10-10T13:00:00Z'), location: 'Sionje, Mbeya', categoryLabel: 'Vehicle Accident',
      description: 'The trailer brakes jammed on a steep slope in heavy rain; the truck skidded off the road into a drainage ditch.',
    });
    c.vehicle = { registrationNumber: 'T320ESM' };
    c.trailer = 'T251ESK';
    c.customer = 'TEKACCESS';
    c.trip = { number: 'TRP-1', origin: 'Mbeya', destination: 'Uganda-Rwanda' };
    c.driverName = 'MOHAMED WAZIRI ALFAN';
    c.sheqManager = 'JUDITH DEDAN';
    const ir = {
      number: 'IR-2026-000001', title: 'Vehicle accident, T320ESM/T251ESK, Sionje Mbeya', createdAt: new Date('2026-10-11T07:00:00Z'),
      summary: 'On 10th October 2026 the truck T320ESM/T251ESK driven by MOHAMED WAZIRI ALFAN incurred an incident at Mbeya. On a steep slope with road bumps ahead the trailer brakes jammed; heavy rain made the road slippery and the truck veered off the road into a roadside drainage ditch, resulting in serious damage.',
      nextSteps: 'Rescuing the truck at the incident area and follow up of legal documents including police report.', additionalInfo: null,
      details: {
        categories: ['SAFETY', 'SECURITY', 'PROPERTY_DAMAGE'], status: 'The truck is at Sionje, Mbeya', consequenceActual: 'HIGH', consequencePotential: 'HIGH',
        injuries: 'The driver sustained serious injuries to the forehead and severe chest pains; he has been taken to Igawilo Hospital for further treatment.',
        damages: 'Cabin damage and fuel tank damage, which led to a diesel spill.', costEstimation: 'To be estimated',
        preliminaryCauses: '- Malfunction of the trailer braking system', underlyingCauses: '- Insufficient driver training on how to safely control a heavy vehicle during a catastrophic brake failure.',
        thirdParty: '- N/A', immediateActions: 'The incident has been reported immediately to the police for the incident investigation.',
        measures: '- Conduct an immediate, mandatory inspection of the braking systems on all trucks.', furtherInvestigation: true,
        contactName: 'Timothy Mbughuni', contactEmail: 'timothy@example.com', preparedBy: 'TIMOTHY MBUGHUNI', reviewedBy: 'JUDITH DEDAN', reviewedAt: '2026-10-11',
      },
    };
    const form = reportForm(c, ir);
    const logo = png(240, 80, [11, 31, 75]);
    form.logo = { ...imageInfo(logo), data: logo };
    expect(form.facts).toEqual(expect.arrayContaining([['TRUCK', 'T320ESM/T251ESK'], ['CUSTOMER', 'TEKACCESS'], ['ROUTE/SITE', 'Mbeya - Uganda-Rwanda'], ['DATE', '10th October 2026'], ['TIME', '04:00PM EAT']]));
    expect(form.categories.filter((x) => x.on).map((x) => x.label)).toEqual(['Safety', 'Security', 'Property Damage']);
    // Reviewed by is always the company's SHEQ Manager, whatever was typed; blank without one.
    expect(reportForm(c, { ...ir, details: { ...ir.details, reviewedBy: 'Someone Else' } }).reviewedBy).toBe('JUDITH DEDAN');
    expect(reportForm({ ...c, sheqManager: null }, ir).reviewedBy).toBe('');
    const colours = [[150, 60, 40], [60, 90, 150], [90, 130, 60], [120, 120, 120], [170, 140, 60], [60, 60, 60]];
    const photos = colours.map((rgb, i) => ({ ...imageInfo(png(400, 300, rgb)), data: png(400, 300, rgb), name: `scene-${i + 1}.png` }));
    const pdf = await incidentPdf(form, photos);
    const docx = await incidentDocx(form, photos);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(docx.subarray(0, 2).toString()).toBe('PK');
    if (process.env.INCIDENT_SAMPLE_DIR) {
      fs.writeFileSync(`${process.env.INCIDENT_SAMPLE_DIR}/sample_incident_report.pdf`, pdf);
      fs.writeFileSync(`${process.env.INCIDENT_SAMPLE_DIR}/sample_incident_report.docx`, docx);
    }
  });

  it('splits text into paragraphs and bullets', () => {
    expect(textBlocks('One\n\n- a\n- b')).toEqual([{ text: 'One' }, { gap: true }, { bullet: 'a' }, { bullet: 'b' }]);
  });
});

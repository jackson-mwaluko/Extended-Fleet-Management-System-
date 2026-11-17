import { describe, expect, it } from 'vitest';
import { clientsCsv } from './ClientsBoard.jsx';

describe('exporting clients', () => {
  it('writes one row per client with a header, quoting commas and quotes', () => {
    const csv = clientsCsv([
      { name: 'BELKON', code: 'BEL', phone: '', email: '', total: 0, active: 0, completed: 0, lastTrip: null, standing: 'NEW' },
      { name: 'ACME, "LTD"', code: 'ACM', phone: '0712', email: 'a@b.co', total: 4, active: 1, completed: 3, lastTrip: '2026-11-10T08:00:00Z', standing: 'ACTIVE' },
    ]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('#,Client,Code,Phone,Email,Trips,Under Way,Completed,Last Trip,Standing');
    expect(lines[1]).toBe('1,BELKON,BEL,,,0,0,0,,New');
    expect(lines[2]).toBe('2,"ACME, ""LTD""",ACM,0712,a@b.co,4,1,3,10 Nov 2026,Active');
  });
});

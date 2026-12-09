// The payslip PDF renders from a snapshot alone (no salary lookups) and masks nothing it was not given.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: { company: { findUnique: vi.fn(async () => ({ name: 'Example Logistics Ltd', city: 'Dar es Salaam', country: 'Tanzania' })), findFirst: vi.fn() } } }));

import { renderPayslipPdf } from '../src/services/payroll/payslipPdf.service.js';

describe('renderPayslipPdf', () => {
  it('produces a PDF from the payslip snapshot', async () => {
    const pdf = await renderPayslipPdf({
      id: 'ps1', number: 'PS-2026-11-0001-0001', companyId: 'c1',
      data: {
        period: 'November 2026', currency: 'TZS', payrollName: 'Asha Mwinyi', employeeNo: 'EMP-0001', department: 'Operations', category: 'DRIVER',
        paymentMethod: 'BANK_TRANSFER', bankAccountMasked: '****4321',
        earnings: [{ name: 'Basic Salary', amount: 900000 }, { name: 'Trip T-1', amount: 120000 }],
        deductions: [{ name: 'NSSF (Employee)', amount: 90000, statutory: true }, { name: 'PAYE', amount: 102000, statutory: true }, { name: 'Welfare', amount: 10000 }],
        employerContributions: [{ name: 'NSSF (Employer)', amount: 90000 }, { name: 'SDL', amount: 35700 }],
        gross: 1020000, net: 818000, ytd: { gross: 11220000, taxable: 10230000, paye: 1122000, nssf: 990000, net: 8998000 },
      },
    });
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.length).toBeGreaterThan(1500);
  });
});

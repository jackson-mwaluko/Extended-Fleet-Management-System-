import { createReadStream } from 'node:fs';
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import {
  submitHrLeaveRequest,
  submitHrAdvance,
  downloadHrPayslip,
} from '../services/hrClient.js';

async function hrCodeForUser(userId, companyId) {
  const profile = await prisma.driverProfile.findFirst({
    where: {
      employee: { userId, companyId, deletedAt: null, isActive: true },
    },
    select: { hrEmployeeCode: true },
  });
  if (!profile?.hrEmployeeCode) {
    throw ApiError.notFound('Your driver profile has no HR employee code linked. Ask HR to set it up.');
  }
  return profile.hrEmployeeCode;
}

export const createLeaveRequest = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.notFound('No employee profile is linked to this account.');
  const hrCode = await hrCodeForUser(req.user.id, companyId);

  const { leaveTypeId, startDate, endDate, reason } = req.body;
  if (!leaveTypeId || !startDate || !endDate || !reason)
    throw ApiError.badRequest('leave_type, start_date, end_date and reason are required.');

  let result;
  try {
    result = await submitHrLeaveRequest(hrCode, {
      leave_type: leaveTypeId,
      start_date: startDate,
      end_date: endDate,
      reason,
    });
  } catch (err) {
    throw ApiError.badRequest(err.message || 'HR system could not process the leave request.');
  }
  res.status(201).json({ success: true, data: result });
});

export const createAdvanceRequest = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.notFound('No employee profile is linked to this account.');
  const hrCode = await hrCodeForUser(req.user.id, companyId);

  const { amount, numberOfInstallments, reason } = req.body;
  if (!amount || !reason)
    throw ApiError.badRequest('amount and reason are required.');

  let result;
  try {
    result = await submitHrAdvance(hrCode, {
      amount: Number(amount),
      number_of_installments: Number(numberOfInstallments || 1),
      reason,
    });
  } catch (err) {
    throw ApiError.badRequest(err.message || 'HR system could not process the advance request.');
  }
  res.status(201).json({ success: true, data: result });
});

/** Loan requests are advances with category=loan in the Django system. */
export const createLoanRequest = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.notFound('No employee profile is linked to this account.');
  const hrCode = await hrCodeForUser(req.user.id, companyId);

  const { amount, numberOfInstallments, reason, guarantorName, guarantorPhone } = req.body;
  if (!amount || !reason)
    throw ApiError.badRequest('amount and reason are required.');

  let result;
  try {
    result = await submitHrAdvance(hrCode, {
      amount: Number(amount),
      number_of_installments: Number(numberOfInstallments || 1),
      reason,
      category: 'loan',
      guarantor_name: guarantorName || '',
      guarantor_phone: guarantorPhone || '',
    });
  } catch (err) {
    throw ApiError.badRequest(err.message || 'HR system could not process the loan request.');
  }
  res.status(201).json({ success: true, data: result });
});

export const downloadMyPayslip = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.notFound('No employee profile is linked to this account.');
  const hrCode = await hrCodeForUser(req.user.id, companyId);

  let hrRes;
  try {
    hrRes = await downloadHrPayslip(hrCode, req.params.id);
  } catch (err) {
    throw ApiError.notFound(err.message || 'Payslip not found.');
  }
  if (!hrRes) throw ApiError.notFound('Paid payslip not found.');

  const contentDisposition = hrRes.headers.get('content-disposition') || `attachment; filename="payslip.pdf"`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', contentDisposition);

  // Stream the response body directly to the client
  const reader = hrRes.body.getReader();
  const pump = async () => {
    const { done, value } = await reader.read();
    if (done) { res.end(); return; }
    res.write(Buffer.from(value));
    await pump();
  };
  await pump();
});

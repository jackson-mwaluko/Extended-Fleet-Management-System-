/*
 * What a payment request is for, and where it posts in the books.
 *
 * Each category belongs to a department (its approval chain can differ, see
 * approvals/chain.service.js) and posts, once approved, as
 *   Dr <debit account>   Cr <credit account>
 * and, when paid, Dr <credit account>  Cr the bank / cash account it was paid from.
 *
 * An insurance policy's premium is different (services/insurance): when the
 * policy goes live the whole premium is prepaid insurance owed to the insurer
 *   Dr <prepaid>  Cr <debit account, the premium payable>
 * spread monthly over the cover as Dr <expense> Cr <prepaid>; each instalment
 * request then moves its part to the payables on approval (Dr <debit> Cr <credit>).
 *
 * Insurance claims (services/insurance/claims.service.js) are not paid through
 * a request, but their accounts live here too so Finance sets them in one place:
 * the repairer's bill for an insured repair goes to <repair> (its excess part to
 * <excess>), the insurer's approved compensation is Dr <receivable> Cr <recovery>,
 * and a settlement Dr the bank Cr <receivable>.
 *
 * The accounts are posting keys of the chart of accounts (journal.service
 * POSTING_KEYS). The defaults below can be changed per company by Finance
 * (Setting `finance.paymentPosting.<companyId>`); nothing here is fixed in code
 * that Finance cannot change.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

export const PAYMENT_CATEGORIES = [
  { code: 'COMPLIANCE_RENEWAL', label: 'Licence, permit & certificate renewal', department: 'COMPLIANCE', debit: 'LICENSING_EXPENSE', credit: 'AP' },
  { code: 'INSURANCE_PREMIUM', label: 'Insurance premium', department: 'INSURANCE', debit: 'INSURANCE_EXPENSE', credit: 'AP' },
  {
    code: 'INSURANCE_POLICY', label: 'Insurance policy premium (prepaid, spread monthly)', department: 'INSURANCE',
    debit: 'INSURANCE_PAYABLE', credit: 'AP', prepaid: 'PREPAID_INSURANCE', expense: 'INSURANCE_EXPENSE',
  },
  // ICT renewals (services/ict/renewals.service.js): software and licences, and internet.
  { code: 'ICT_SUBSCRIPTION', label: 'ICT software, licence & subscription renewal', department: 'ICT', debit: 'IT_SOFTWARE_EXPENSE', credit: 'AP' },
  { code: 'ICT_COMMUNICATIONS', label: 'Internet & communications renewal', department: 'ICT', debit: 'IT_COMMUNICATIONS_EXPENSE', credit: 'AP' },
  // Procurement payment terms: a supplier paid before its bill (services/procurement/paymentTerms.service.js).
  { code: 'SUPPLIER_ADVANCE', label: 'Advance to a supplier (purchase order)', department: null, debit: 'SUPPLIER_ADVANCES', credit: 'AP' },
  { code: 'GENERAL', label: 'Other payment', department: null, debit: 'COST:OTHER', credit: 'AP' },
  // Payment Requests page (services/payments/requestHub.service.js).
  { code: 'EMPLOYEE_REIMBURSEMENT', label: 'Employee reimbursement', department: null, debit: 'COST:OTHER', credit: 'AP' },
  { code: 'EMPLOYEE_ADVANCE', label: 'Advance to an employee (to account for)', department: null, debit: 'STAFF_RECEIVABLE', credit: 'AP' },
  // Topping up the company's own accounts: a transfer between own accounts, never an expense or a payable.
  // Nothing posts on approval; Treasury pays it as a transfer.
  { code: 'ACCOUNT_FUNDING', label: 'Funding an own account (transfer)', department: null, transfer: true },
  {
    code: 'INSURANCE_CLAIM', label: 'Insurance claims (accounts only, not a payment request)', department: 'INSURANCE', postingOnly: true,
    sides: ['repair', 'excess', 'receivable', 'recovery'],
    repair: 'ACCIDENT_REPAIR_EXPENSE', excess: 'INSURANCE_EXCESS_EXPENSE', receivable: 'CLAIMS_RECEIVABLE', recovery: 'INSURANCE_RECOVERIES',
  },
];
const BY_CODE = new Map(PAYMENT_CATEGORIES.map((c) => [c.code, c]));
/** The accounts a category posts to: debit and credit, and for a prepaid category its prepaid and expense accounts. */
export const SIDES = (c) => (c.transfer ? [] : c.sides || (c.prepaid ? ['debit', 'credit', 'prepaid', 'expense'] : ['debit', 'credit']));
const pick = (c, v = {}) => Object.fromEntries(SIDES(c).map((side) => [side, v[side] || c[side]]));

const settingKey = (companyId) => `finance.paymentPosting.${companyId}`;

/** The category of a compliance document: insurance documents are insurance premiums. */
export const categoryForComplianceDoc = (doc) => (String(doc?.typeCode || doc?.kind || '').toUpperCase() === 'INSURANCE' ? 'INSURANCE_PREMIUM' : 'COMPLIANCE_RENEWAL');

export function categoryOf(code) {
  const c = BY_CODE.get(String(code || '').toUpperCase());
  if (!c || c.postingOnly) throw ApiError.badRequest(`Unknown payment category. Use one of ${PAYMENT_CATEGORIES.filter((x) => !x.postingOnly).map((x) => x.code).join(', ')}`);
  return c;
}

/** Posting accounts per category for a company: { CODE: { debit, credit } } with Finance's overrides. */
export async function postingMap(companyId) {
  const out = Object.fromEntries(PAYMENT_CATEGORIES.map((c) => [c.code, pick(c)]));
  if (!companyId) return out;
  const row = await prisma.setting.findUnique({ where: { key: settingKey(companyId) } }).catch(() => null);
  if (!row) return out;
  try {
    const saved = JSON.parse(row.value) || {};
    for (const [code, v] of Object.entries(saved)) {
      if (!out[code]) continue;
      out[code] = pick(BY_CODE.get(code), v);
    }
  } catch { /* defaults */ }
  return out;
}

/** Save Finance's posting accounts; each must be a known posting key. */
export async function savePostingMap(companyId, input, knownKeys) {
  if (!companyId) throw ApiError.badRequest('Choose a company');
  const known = new Set(knownKeys);
  const clean = {};
  for (const c of PAYMENT_CATEGORIES) {
    const v = input?.[c.code];
    if (!v) continue;
    for (const side of SIDES(c)) {
      if (v[side] && !known.has(v[side])) throw ApiError.badRequest(`${c.label}: ${v[side]} is not an account in the chart of accounts`);
      if (v[side] && String(v[side]).startsWith('CASH:')) throw ApiError.badRequest(`${c.label}: choose an expense, asset or payable account, not a bank account`);
    }
    clean[c.code] = pick(c, v);
  }
  await prisma.setting.upsert({ where: { key: settingKey(companyId) }, create: { key: settingKey(companyId), value: JSON.stringify(clean) }, update: { value: JSON.stringify(clean) } });
  return postingMap(companyId);
}

/** The PaymentCategory row for a code (shared by all companies), created on first use. */
export async function categoryRow(code, client = prisma) {
  const c = categoryOf(code);
  const found = await client.paymentCategory.findFirst({ where: { companyId: null, code: c.code } });
  if (found) return found;
  try {
    return await client.paymentCategory.create({ data: { companyId: null, code: c.code, name: c.label, sourceModule: c.department === 'COMPLIANCE' ? 'FLEET' : c.department === 'ICT' ? 'ICT' : 'OTHER' } });
  } catch {
    return client.paymentCategory.findFirst({ where: { companyId: null, code: c.code } });
  }
}

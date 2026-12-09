/*
 * Each person's names side by side for payroll: the name on their registered
 * document (driving licence for drivers, NIDA or legal name for staff), the
 * name on the account their pay goes to, and the payroll name. A difference
 * between the registered and account names is described in plain words
 * ("Spelling (extra "e")", "Missing middle name") so HR can see at a glance
 * whether it is a typo or a different person. HR can accept a difference;
 * it is then stored as a verified name variation and no longer listed.
 */
import prisma from '../../config/prisma.js';
import { nameMatchScore } from './nameMatch.js';

/** The variation context for "registered document name vs account name". */
export const ACCOUNT_CONTEXT = 'REGISTERED_ACCOUNT';

const tokens = (name) => String(name || '').toUpperCase().replace(/[^A-Z\s]/g, ' ').split(/\s+/).filter(Boolean);
const tidy = (name) => tokens(name).join(' ');
const title = (t) => t.charAt(0) + t.slice(1).toLowerCase();

function levenshtein(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

/** One letter more or less: which letter, if exactly one was added to `shorter`. */
function oneLetter(shorter, longer) {
  if (longer.length !== shorter.length + 1) return null;
  for (let i = 0; i < longer.length; i += 1) {
    if (longer.slice(0, i) + longer.slice(i + 1) === shorter) return longer[i].toLowerCase();
  }
  return null;
}

/** How one spelt name differs from the other, from the account name's side. */
function spelling(registered, account) {
  const extra = oneLetter(registered, account);
  if (extra) return `Spelling (extra "${extra}")`;
  const missing = oneLetter(account, registered);
  if (missing) return `Missing "${missing}"`;
  const d = levenshtein(registered, account);
  return `Spelling (${d} letter${d === 1 ? '' : 's'})`;
}

/**
 * The difference between the registered name and the account name, in words.
 * Returns { same, issue, score }: `same` when the names match apart from case,
 * spacing and punctuation.
 */
export function describeDifference(registered, account) {
  const a = tokens(registered);
  const b = tokens(account);
  const score = nameMatchScore(registered, account);
  if (!a.length || !b.length) return { same: false, issue: 'Name missing', score };
  if (a.join(' ') === b.join(' ')) return { same: true, issue: null, score: 100 };
  if ([...a].sort().join(' ') === [...b].sort().join(' ')) return { same: false, issue: 'Names in a different order', score };

  const left = [...a];
  const right = [...b];
  for (let i = left.length - 1; i >= 0; i -= 1) {
    const j = right.indexOf(left[i]);
    if (j !== -1) { left.splice(i, 1); right.splice(j, 1); }
  }
  const issues = [];
  // Initial against a full name ("A" vs "ALLY").
  for (let i = left.length - 1; i >= 0; i -= 1) {
    const t = left[i];
    const j = right.findIndex((r) => (t.length === 1 && r[0] === t) || (r.length === 1 && t[0] === r));
    if (j !== -1) { issues.push(t.length === 1 ? `Initial "${t}" for ${title(right[j])}` : `${title(t)} shortened to "${right[j]}"`); left.splice(i, 1); right.splice(j, 1); }
  }
  // Misspellings: pair each remaining word with its closest counterpart.
  for (let i = left.length - 1; i >= 0; i -= 1) {
    let best = -1; let dist = Infinity;
    right.forEach((r, j) => { const d = levenshtein(left[i], r); if (d < dist) { dist = d; best = j; } });
    if (best !== -1 && dist <= Math.max(2, Math.floor(left[i].length / 3))) {
      issues.push(spelling(left[i], right[best]));
      left.splice(i, 1); right.splice(best, 1);
    }
  }
  // Nothing in common at all: a different person, not a typo.
  if (!issues.length && left.length === a.length && right.length === b.length) return { same: false, issue: 'Different names', score };
  issues.reverse(); // the loops above walk the words backwards
  for (const t of left) issues.push(`Missing name "${title(t)}"`);
  for (const t of right) issues.push(`Extra name "${title(t)}"`);
  if (!issues.length) issues.push('Different names');
  return { same: false, issue: issues.join(', '), score };
}

const fullName = (e) => [e?.firstName, e?.middleName, e?.lastName].filter(Boolean).join(' ');

/**
 * Names for these employees: Map(employeeId → {
 *   payrollName, registeredName, registeredSource (LICENCE | NIDA | LEGAL),
 *   accountName, accountSource (BANK | MOBILE), same, issue, score, accepted }).
 */
export async function namesFor(employeeIds) {
  const ids = [...new Set(employeeIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const [employees, identities, drivers, accounts] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, middleName: true, lastName: true, staffType: true } }),
    prisma.employeeIdentityRecord.findMany({
      where: { employeeId: { in: ids } },
      select: { employeeId: true, payrollName: true, legalName: true, nidaName: true, licenceName: true, bankAccountName: true, nameVariations: { where: { context: ACCOUNT_CONTEXT, approved: true }, select: { sourceName: true, comparedName: true } } },
    }),
    prisma.driverProfile.findMany({ where: { employeeId: { in: ids } }, select: { employeeId: true, licenceName: true } }),
    prisma.employeeBankAccount.findMany({ where: { employeeId: { in: ids } }, orderBy: [{ isPrimary: 'desc' }, { updatedAt: 'desc' }], select: { employeeId: true, accountName: true, mobileRegisteredName: true, paymentMethod: true } }),
  ]);
  const identityBy = new Map(identities.map((i) => [i.employeeId, i]));
  const licenceBy = new Map(drivers.filter((d) => d.licenceName).map((d) => [d.employeeId, d.licenceName]));
  const accountBy = new Map();
  for (const a of accounts) if (!accountBy.has(a.employeeId)) accountBy.set(a.employeeId, a);

  const out = new Map();
  for (const e of employees) {
    const idr = identityBy.get(e.id) || {};
    const isDriver = e.staffType === 'DRIVER';
    const licence = idr.licenceName || licenceBy.get(e.id) || null;
    const [registeredName, registeredSource] = isDriver && licence ? [licence, 'LICENCE']
      : idr.nidaName ? [idr.nidaName, 'NIDA']
        : [idr.legalName || fullName(e), 'LEGAL'];
    const acct = accountBy.get(e.id);
    const mobile = acct && acct.paymentMethod !== 'BANK_TRANSFER' && acct.mobileRegisteredName;
    const accountName = (mobile ? acct.mobileRegisteredName : acct?.accountName) || idr.bankAccountName || null;
    const diff = accountName ? describeDifference(registeredName, accountName) : { same: false, issue: 'No account name', score: 0 };
    const accepted = !diff.same && (idr.nameVariations || []).some((v) => tidy(v.sourceName) === tidy(registeredName) && tidy(v.comparedName) === tidy(accountName));
    out.set(e.id, {
      payrollName: idr.payrollName || fullName(e),
      registeredName,
      registeredSource,
      accountName,
      accountSource: mobile ? 'MOBILE' : 'BANK',
      same: diff.same,
      issue: diff.issue,
      score: diff.score,
      accepted,
    });
  }
  return out;
}

/** Whether these names still need HR to look at them. */
export const needsReview = (n) => Boolean(n && n.accountName && !n.same && !n.accepted);

/** HR accepts the difference: stored as a verified variation on the identity record. */
export async function acceptDifference(companyId, employeeId, { userId, reason }) {
  const names = (await namesFor([employeeId])).get(employeeId);
  if (!names?.accountName) throw Object.assign(new Error('This person has no account name to compare.'), { status: 400 });
  const identity = await prisma.employeeIdentityRecord.upsert({
    where: { employeeId },
    update: {},
    create: { companyId, employeeId, payrollName: names.payrollName, bankAccountName: names.accountName, ...(names.registeredSource === 'LICENCE' ? { licenceName: names.registeredName } : {}), createdById: userId },
  });
  return prisma.employeeNameVariation.create({
    data: {
      identityRecordId: identity.id,
      context: ACCOUNT_CONTEXT,
      sourceName: names.registeredName,
      comparedName: names.accountName,
      matchScore: Number(names.score).toFixed(2),
      status: 'VERIFIED_VARIATION',
      approved: true,
      approvedById: userId,
      approvedAt: new Date(),
      reason: reason || null,
    },
  });
}

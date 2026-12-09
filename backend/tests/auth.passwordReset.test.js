import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  refreshToken: { updateMany: vi.fn() },
}));
const mail = vi.hoisted(() => ({ sent: [], fail: false, skipped: false }));
vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
const help = vi.hoisted(() => ({ asked: [] }));
vi.mock('../src/services/passwordHelp.service.js', async (orig) => ({ ...(await orig()), askForPasswordReset: vi.fn(async (u) => { help.asked.push(u.id); return 2; }) }));
vi.mock('../src/services/fleet/driverIdentity.service.js', async (orig) => ({ ...(await orig()), findDriverAccountByTruckNumber: vi.fn(async (key) => (key === 'T168EQH' ? { id: 'd1', isActive: true } : null)) }));
vi.mock('../src/services/email.service.js', () => ({
  buildEmail: () => '<html/>',
  expiryText: () => '17 Nov 2026, 10:00 (EAT)',
  sendEmail: vi.fn(async (m) => { if (mail.fail) throw new Error('Resend rejected'); mail.sent.push(m); return mail.skipped ? { skipped: true } : { id: 'x' }; }),
}));
const { forgotPassword, resetPassword } = await import('../src/controllers/authController.js');
const { hashPassword } = await import('../src/utils/password.js');

const run = async (handler, body) => {
  let out; let error;
  await handler({ body }, { json: (b) => { out = b; } }, (e) => { error = e; });
  if (error) throw error;
  return out;
};
const linkToken = (text) => decodeURIComponent(/token=([^\s&]+)/.exec(text)[1]);

let user;
beforeEach(async () => {
  mail.sent = []; mail.fail = false; mail.skipped = false; help.asked = [];
  user = { id: 'u1', email: 'Jane@Fleet.test', firstName: 'Jane', isActive: true, passwordHash: await hashPassword('OldPass123') };
  db.user.findFirst.mockReset().mockImplementation(async ({ where }) => {
    if (where.email) return where.email.equals.toLowerCase() === user.email.toLowerCase() ? user : null;
    if (where.username) return where.username.equals.toLowerCase() === 'jane.ops' ? { ...user, username: 'JANE.OPS' } : null;
    return null;
  });
  db.user.findUnique.mockReset().mockImplementation(async ({ where } = {}) => (where?.id === 'd1' ? { id: 'd1', role: 'DRIVER', username: 'T168EQH', email: 't168eqh@driver.fleetops.local', isActive: true, passwordHash: user.passwordHash } : user));
  db.user.update.mockReset().mockImplementation(async ({ data }) => { user = { ...user, ...data }; return user; });
  // Conditional write like Postgres: only when the stored hash still matches.
  db.user.updateMany.mockReset().mockImplementation(async ({ where, data }) => {
    if (where.id !== user.id || where.passwordHash !== user.passwordHash) return { count: 0 };
    user = { ...user, ...data };
    return { count: 1 };
  });
  db.refreshToken.updateMany.mockReset();
});

describe('forgot password', () => {
  it('finds the account whatever the case of the email, and mails a link', async () => {
    const out = await run(forgotPassword, { email: '  jane@fleet.TEST ' });
    expect(out.success).toBe(true);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toBe('Jane@Fleet.test');
    expect(mail.sent[0].text).toMatch(/reset-password\?token=/);
  });

  it('answers the same for an unknown email and sends nothing', async () => {
    const out = await run(forgotPassword, { email: 'nobody@fleet.test' });
    expect(out.message).toMatch(/If that account exists/);
    expect(out.devLink).toBeUndefined();
    expect(mail.sent).toHaveLength(0);
  });

  it('does not fail when the mail provider rejects, and hands the link back on a dev machine', async () => {
    mail.fail = true;
    const out = await run(forgotPassword, { email: 'jane@fleet.test' });
    expect(out.success).toBe(true);
    expect(out.devLink).toMatch(/reset-password\?token=/);
  });
});

describe('forgot password: username, truck number and accounts without an email', () => {
  it('finds the account by username and mails the link', async () => {
    await run(forgotPassword, { identifier: 'jane.ops' });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toBe('Jane@Fleet.test');
  });

  it('a driver signing in with their truck number: no email is sent, their TC and managers are asked', async () => {
    const out = await run(forgotPassword, { identifier: 't 168 eqh' });
    expect(out.success).toBe(true);
    expect(out.message).toMatch(/coordinator or administrator/);
    expect(mail.sent).toHaveLength(0);
    expect(help.asked).toEqual(['d1']);
  });

  it('answers the same for an unknown username and asks nobody', async () => {
    const out = await run(forgotPassword, { identifier: 'nobody' });
    expect(out.message).toMatch(/If that account exists/);
    expect(help.asked).toEqual([]);
    expect(mail.sent).toHaveLength(0);
  });
});

describe('reset password', () => {
  it('sets the new password, signs out other devices, and the link then stops working', async () => {
    await run(forgotPassword, { email: 'jane@fleet.test' });
    const token = linkToken(mail.sent[0].text);
    const out = await run(resetPassword, { token, password: 'NewPass456' });
    expect(out.success).toBe(true);
    expect(db.refreshToken.updateMany).toHaveBeenCalled();
    await expect(run(resetPassword, { token, password: 'Another789' })).rejects.toThrow(/already used/);
  });

  it('refuses the current password as the new one', async () => {
    await run(forgotPassword, { email: 'jane@fleet.test' });
    await expect(run(resetPassword, { token: linkToken(mail.sent[0].text), password: 'OldPass123' })).rejects.toThrow(/different/);
  });

  it('refuses a broken link', async () => {
    await expect(run(resetPassword, { token: 'not-a-real-token', password: 'NewPass456' })).rejects.toThrow(/invalid/);
  });
});

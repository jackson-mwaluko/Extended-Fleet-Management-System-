import { describe, expect, it } from 'vitest';
import { buildEmail, expiryText, emailAssetBase } from '../src/services/email.service.js';

describe('the FleetOps email', () => {
  const html = buildEmail({
    icon: 'invite', brand: '#0f766e', company: 'Six Continental Group', title: "You're Invited to FleetOps",
    greeting: 'Hello <strong>Jackson</strong>,', body: '<p>An account has been created.</p>',
    details: [{ label: 'Your role', value: 'Transport Coordinator', pill: true }, { label: 'Email', value: 'j@example.com' }, { label: 'Organization', value: 'Six Continental Group' }],
    ctaUrl: 'https://fleetops.africa/reset-password?token=a&mode=invite', ctaLabel: 'Accept Invitation & Set Password',
    expires: 'This invitation will expire on 24 Nov 2026, 23:59 (EAT).', info: { title: 'What is FleetOps?', text: 'Our fleet platform.' },
  });

  it('carries the heading, the details, the button and the info box', () => {
    for (const text of ["You're Invited to FleetOps", 'Transport Coordinator', 'j@<wbr>example.com', 'Accept Invitation &amp; Set Password', 'This invitation will expire on 24 Nov 2026', 'What is FleetOps?', 'Six Continental Group']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('href="https://fleetops.africa/reset-password?token=a&amp;mode=invite"');
  });

  it('uses the company brand colour, and loads the truck from a public address', () => {
    expect(html).toContain('#0f766e');
    expect(html).toMatch(/<img src="https:\/\/[^"]+\/email\/truck\.png"/);
    for (const icon of ['invite', 'person', 'mail', 'building', 'info', 'wave']) expect(html).toContain(`/email/${icon}.png`);
    expect(emailAssetBase()).toMatch(/^https:\/\//);
  });

  it('escapes what people typed, so a name cannot inject markup', () => {
    const out = buildEmail({ title: '<script>x</script>', details: [{ label: 'Email', value: '<b>x</b>' }] });
    expect(out).not.toContain('<script>x</script>');
    expect(out).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('still works for old callers that pass only title, greeting and body', () => {
    const out = buildEmail({ title: 'Hello', greeting: 'Hi,', body: '<p>Body</p>' });
    expect(out).toContain('Hello');
    expect(out).not.toContain('What is FleetOps?');
  });

  it('writes the expiry in East Africa time', () => {
    expect(expiryText(72, new Date('2026-11-21T20:59:00Z'))).toBe('24 Nov 2026, 23:59 (EAT)');
  });
});

describe('the address in email links', () => {
  it('uses one site even when CLIENT_URL lists several (for CORS)', async () => {
    const saved = { client: process.env.CLIENT_URL, app: process.env.APP_URL };
    process.env.CLIENT_URL = 'https://fleetops.africa, https://www.fleetops.africa,https://main.example.amplifyapp.com';
    delete process.env.APP_URL;
    const { vi } = await import('vitest');
    vi.resetModules();
    const { env } = await import('../src/config/env.js');
    const { emailAssetBase } = await import('../src/services/email.service.js');
    expect(env.appUrl).toBe('https://fleetops.africa');
    expect(emailAssetBase()).toBe('https://fleetops.africa');
    if (saved.client === undefined) delete process.env.CLIENT_URL; else process.env.CLIENT_URL = saved.client;
    if (saved.app !== undefined) process.env.APP_URL = saved.app;
  });
});

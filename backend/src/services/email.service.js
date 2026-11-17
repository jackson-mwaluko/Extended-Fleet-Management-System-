import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HEX = /^#?[0-9a-f]{6}$/i;
const mixHex = (hex, amount) => {
  const n = parseInt(hex.replace('#', ''), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount)));
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};

/**
 * Where email pictures are loaded from. An email app can only fetch images
 * from a public address, so a localhost CLIENT_URL falls back to the live site.
 */
export function emailAssetBase() {
  const explicit = process.env.EMAIL_ASSET_BASE;
  if (explicit) return explicit.replace(/\/$/, '');
  const client = String(env.appUrl || '');
  return /^https:\/\//.test(client) && !/localhost|127\.0\.0\.1/.test(client) ? client.replace(/\/$/, '') : 'https://fleetops.africa';
}

/** "24 Nov 2026, 23:59 (EAT)" — when a link sent now stops working. */
export function expiryText(hours, from = new Date()) {
  const at = new Date(from.getTime() + hours * 3600e3);
  const text = at.toLocaleString('en-GB', { timeZone: 'Africa/Dar_es_Salaam', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  return `${text} (EAT)`;
}

// Icons are white PNGs in public/email/ (frontend/scripts/build-email-icons.mjs), drawn on brand-colour circles.
const ICONS = ['invite', 'key', 'bell', 'check', 'alert'];

/**
 * Renders a branded FleetOps transactional email: a brand-colour header with
 * the truck, an icon, the title, the message, an optional details card, the
 * button, an optional info box, and the footer.
 *
 * Table layout and inline styles throughout, so Gmail, Outlook and phone
 * mail apps all draw it the same way. Every option except title is optional;
 * old callers (title, greeting, body, ctaUrl, ctaLabel, note) keep working.
 *
 * @param {object} o
 * @param {string} o.title       heading, e.g. "You're Invited to FleetOps"
 * @param {string} [o.subtitle]  one line under the heading
 * @param {string} [o.greeting]  e.g. "Hello Jackson,"
 * @param {string} [o.body]      HTML paragraphs
 * @param {{label:string, value:string, pill?:boolean, icon?:'person'|'mail'|'building'|'truck'|'info'}[]} [o.details]  a row of facts (role, email, organisation…)
 * @param {string} [o.ctaUrl]
 * @param {string} [o.ctaLabel]
 * @param {string} [o.expires]   "This invitation will expire on …"
 * @param {string} [o.note]      small grey line at the end
 * @param {{title:string, text:string}} [o.info]  a tinted box, e.g. "What is FleetOps?"
 * @param {'invite'|'key'|'bell'|'check'|'alert'} [o.icon]
 * @param {string} [o.brand]     brand colour (the company's, from Settings)
 * @param {string} [o.company]   organisation name for the header and footer
 */
export function buildEmail({ title, subtitle, greeting, body, details, ctaUrl, ctaLabel, expires, note, info, icon = 'bell', brand, company }) {
  const main = HEX.test(String(brand || '')) ? (brand.startsWith('#') ? brand : `#${brand}`) : '#4f46e5';
  const deep = mixHex(main, -0.35);
  const soft = mixHex(main, 0.9);
  const tint = mixHex(main, 0.95);
  const org = esc(company || 'SSN Group');
  const year = new Date().getFullYear();
  const assets = emailAssetBase();
  const font = "'Segoe UI',Helvetica,Arial,sans-serif";

  const facts = (details || []).filter((d) => d && d.value);
  const img = (name, size) => `<img src="${assets}/email/${name}.png" width="${size}" height="${size}" alt="" style="display:block;width:${size}px;height:${size}px;border:0;"/>`;
  const badge = (name, size, box, radius) => `<table role="presentation" width="${box}" cellspacing="0" cellpadding="0" border="0" style="width:${box}px;min-width:${box}px;"><tr><td align="center" valign="middle" width="${box}" height="${box}" style="width:${box}px;min-width:${box}px;height:${box}px;border-radius:${radius};background:${main};">${img(name, size)}</td></tr></table>`;
  const mainIcon = ICONS.includes(icon) ? icon : 'bell';

  const detailsHtml = facts.length ? `
      <tr><td style="padding:22px 32px 0;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${tint};border-radius:16px;">
          <tr>
            ${facts.map((d, i) => `
            <td valign="top" width="${facts.length === 3 ? [30, 38, 32][i] : Math.floor(100 / facts.length)}%" style="padding:18px 14px;${i ? `border-left:1px solid ${soft};` : ''}">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
                <td valign="middle" width="36" style="width:36px;padding-right:8px;">${badge(d.icon || ['person', 'mail', 'building'][i] || 'info', 16, 28, '8px')}</td>
                <td valign="middle"><p style="margin:0;font-family:${font};font-size:14px;font-weight:800;color:#0f172a;white-space:nowrap;">${esc(d.label)}</p></td>
              </tr></table>
              <div style="padding:10px 0 0;">
                ${d.pill
                  ? `<span style="display:inline-block;padding:5px 12px;border-radius:999px;background:${soft};font-family:${font};font-size:13px;font-weight:800;color:${deep};">${esc(d.value)}</span>`
                  : `<p style="margin:0;font-family:${font};font-size:13.5px;color:#334155;">${esc(d.value).replace('@', '@<wbr>')}</p>`}
              </div>
            </td>`).join('')}
          </tr>
        </table>
      </td></tr>` : '';

  const btn = ctaUrl ? `
      <tr><td align="center" style="padding:28px 32px 0;">
        <table role="presentation" cellspacing="0" cellpadding="0" border="0">
          <tr><td style="border-radius:12px;background:${main};background-image:linear-gradient(135deg,${deep},${main});">
            <a href="${esc(ctaUrl)}" target="_blank" style="display:inline-block;padding:15px 36px;font-family:${font};font-size:15px;font-weight:800;color:#ffffff;text-decoration:none;border-radius:12px;">${esc(ctaLabel || 'Open FleetOps')} &rarr;</a>
          </td></tr>
        </table>
        ${expires ? `<p style="margin:12px 0 0;font-family:${font};font-size:13.5px;color:#334155;">${esc(expires)}</p>` : ''}
      </td></tr>` : '';

  const infoHtml = info ? `
      <tr><td style="padding:26px 32px 0;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${tint};border-radius:16px;">
          <tr>
            <td width="62" valign="middle" style="padding:18px 0 18px 20px;">${badge('info', 22, 42, '50%')}</td>
            <td valign="middle" style="padding:18px 22px 18px 14px;">
              <p style="margin:0 0 4px;font-family:${font};font-size:15.5px;font-weight:800;color:#0f172a;">${esc(info.title)}</p>
              <p style="margin:0;font-family:${font};font-size:13.5px;line-height:1.6;color:#334155;">${esc(info.text)}</p>
            </td>
          </tr>
        </table>
      </td></tr>` : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta http-equiv="X-UA-Compatible" content="IE=edge"/>
<meta name="color-scheme" content="light"/>
<title>${esc(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f1f5f9;">
  <tr><td align="center" style="padding:28px 12px;">
    <!--[if mso]><table role="presentation" width="600" align="center" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
    <table role="presentation" width="600" align="center" cellspacing="0" cellpadding="0" border="0" style="width:600px;max-width:100%;margin:0 auto;background:#ffffff;border-radius:22px;overflow:hidden;box-shadow:0 12px 40px rgba(15,23,42,.12);">

      <!-- Header: truck icon and wordmark on the brand colour, curved underneath -->
      <tr><td style="background:${main};background-image:linear-gradient(120deg,${deep} 0%,${main} 60%,${mixHex(main, 0.2)} 100%);padding:28px 36px 0;">
        <table role="presentation" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td valign="middle" style="padding-right:16px;">${img('truck', 52)}</td>
            <td valign="middle">
              <p style="margin:0;font-family:${font};font-size:32px;line-height:1.1;font-weight:900;letter-spacing:-0.6px;color:#ffffff;">FleetOps</p>
              <p style="margin:3px 0 0;font-family:${font};font-size:15px;color:rgba(255,255,255,.9);">Fleet Management System</p>
            </td>
          </tr>
        </table>
      </td></tr>
      <tr><td style="background:${main};background-image:linear-gradient(120deg,${deep} 0%,${main} 60%,${mixHex(main, 0.2)} 100%);padding:14px 0 0;line-height:0;font-size:0;">
        <img src="${assets}/email/wave.png" width="600" alt="" style="display:block;width:100%;max-width:600px;height:auto;border:0;"/>
      </td></tr>

      <!-- Icon and heading -->
      <tr><td align="center" style="padding:8px 32px 0;">
        <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
          <td align="center" valign="middle" width="84" height="84" style="width:84px;height:84px;border-radius:50%;background:${soft};">${badge(mainIcon, 30, 60, '50%')}</td>
        </tr></table>
        <h1 style="margin:16px 0 0;font-family:${font};font-size:28px;line-height:1.2;font-weight:900;letter-spacing:-0.6px;color:#0f172a;">${esc(title)}</h1>
        ${subtitle ? `<p style="margin:10px 0 0;font-family:${font};font-size:15px;line-height:1.6;color:#334155;">${esc(subtitle)}</p>` : ''}
      </td></tr>

      <!-- Message -->
      ${greeting || body ? `
      <tr><td style="padding:24px 32px 0;">
        ${greeting ? `<p style="margin:0 0 8px;font-family:${font};font-size:16.5px;color:#0f172a;">${greeting}</p>` : ''}
        ${body ? `<div style="font-family:${font};font-size:14.5px;line-height:1.7;color:#334155;">${body}</div>` : ''}
      </td></tr>` : ''}
      ${detailsHtml}
      ${btn}
      ${infoHtml}
      ${note ? `
      <tr><td style="padding:20px 32px 0;">
        <p style="margin:0;font-family:${font};font-size:12.5px;line-height:1.6;color:#94a3b8;text-align:center;">${note}</p>
      </td></tr>` : ''}

      <!-- Footer: the wordmark between two lines -->
      <tr><td style="padding:30px 0 0;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${deep};">
          <tr>
            <td width="30%" style="padding:0 0 0 40px;"><div style="height:1px;line-height:1px;font-size:0;background:rgba(255,255,255,.55);">&nbsp;</div></td>
            <td align="center" style="padding:22px 14px 4px;">
              <p style="margin:0;font-family:${font};font-size:22px;font-weight:900;letter-spacing:-0.4px;color:#ffffff;">FleetOps</p>
              <p style="margin:2px 0 0;font-family:${font};font-size:13px;color:rgba(255,255,255,.85);white-space:nowrap;">Fleet Management System</p>
            </td>
            <td width="30%" style="padding:0 40px 0 0;"><div style="height:1px;line-height:1px;font-size:0;background:rgba(255,255,255,.55);">&nbsp;</div></td>
          </tr>
          <tr><td colspan="3" align="center" style="padding:10px 30px 18px;">
            <p style="margin:0;font-family:${font};font-size:11px;color:rgba(255,255,255,.55);">&copy; ${year} ${org} &middot; All rights reserved</p>
          </td></tr>
        </table>
      </td></tr>

    </table>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr>
</table>
</body>
</html>`;
}

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  if (!env.smtp.host) return null; // email disabled if not configured
  const secure = env.smtp.port === 465;
  transporter = nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure,
    // Microsoft 365 / Office 365 (and most modern providers) require STARTTLS
    // on port 587 rather than accepting a plaintext fallback.
    requireTLS: !secure,
    auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
  });
  return transporter;
}

export async function sendEmail({ to, subject, html, text }) {
  if (env.resend.apiKey) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.resend.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.resend.from, to: Array.isArray(to) ? to : [to], subject, html, text, ...(env.resend.replyTo ? { reply_to: env.resend.replyTo } : {}) }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || result.name || `Resend rejected email (${response.status})`);
    return { id: result.id, provider: 'resend' };
  }
  const t = getTransporter();
  if (!t) {
    // eslint-disable-next-line no-console
    console.log(`[email] (disabled) would send "${subject}" to ${to}`);
    return { skipped: true };
  }
  return t.sendMail({ from: env.smtp.from, to, subject, html, text });
}

export default { sendEmail };

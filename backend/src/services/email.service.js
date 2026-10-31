import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

/**
 * Renders a branded FleetOps transactional email.
 * @param {object} opts
 * @param {string} opts.title       - Heading inside the card
 * @param {string} opts.greeting    - e.g. "Hi Jackson,"
 * @param {string} opts.body        - One or more <p> blocks (HTML string)
 * @param {string} [opts.ctaUrl]    - Primary button URL
 * @param {string} [opts.ctaLabel]  - Primary button text
 * @param {string} [opts.note]      - Small grey note below the button
 */
export function buildEmail({ title, greeting, body, ctaUrl, ctaLabel, note }) {
  const year = new Date().getFullYear();

  const btn = ctaUrl ? `
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:28px 0 0;">
      <tr>
        <td style="border-radius:8px;background:#1d4ed8;">
          <a href="${ctaUrl}" target="_blank"
             style="display:inline-block;padding:13px 30px;font-family:'Segoe UI',Helvetica,Arial,sans-serif;
                    font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;
                    letter-spacing:0.03em;">${ctaLabel || 'Open FleetOps'}</a>
        </td>
      </tr>
    </table>` : '';

  const noteHtml = note ? `
    <p style="margin:20px 0 0;font-size:12px;color:#94a3b8;line-height:1.6;">${note}</p>` : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta http-equiv="X-UA-Compatible" content="IE=edge"/>
<title>${title}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:'Segoe UI',Helvetica,Arial,sans-serif;">

<table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="background:#f1f5f9;">
  <tr><td align="center" style="padding:36px 16px 32px;">

    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="max-width:520px;">

      <!-- Wordmark row -->
      <tr>
        <td style="padding:0 4px 20px;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td style="background:#0f172a;border-radius:8px;padding:9px 16px;">
                <span style="font-size:15px;font-weight:800;color:#f8fafc;letter-spacing:-0.3px;vertical-align:middle;">Fleet<span style="color:#60a5fa;">Ops</span></span>
                <span style="display:inline-block;width:1px;height:12px;background:#1e293b;margin:0 10px;vertical-align:middle;"></span>
                <span style="font-size:10px;font-weight:600;color:#64748b;letter-spacing:0.1em;text-transform:uppercase;vertical-align:middle;">SSN Group</span>
              </td>
            </tr>
          </table>
        </td>
      </tr>

      <!-- Card -->
      <tr>
        <td style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 16px rgba(15,23,42,.10);">

          <!-- Blue header band -->
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
            <tr>
              <td style="background:#1d4ed8;padding:24px 36px 20px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                  <tr>
                    <td>
                      <p style="margin:0 0 10px;font-size:11px;font-weight:700;color:rgba(255,255,255,.55);letter-spacing:0.12em;text-transform:uppercase;">FleetOps</p>
                      <h1 style="margin:0;font-size:22px;font-weight:800;color:#ffffff;letter-spacing:-0.3px;line-height:1.25;">${title}</h1>
                    </td>
                    <td width="44" align="right" valign="top">
                      <span style="display:inline-block;width:40px;height:40px;background:rgba(255,255,255,.12);border-radius:10px;text-align:center;line-height:40px;font-size:19px;">&#128664;</span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>

          <!-- Body -->
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
            <tr>
              <td style="padding:28px 36px 32px;">
                <p style="margin:0 0 16px;font-size:15px;font-weight:600;color:#0f172a;">${greeting}</p>
                <div style="font-size:14px;color:#475569;line-height:1.75;">${body}</div>
                ${btn}
                ${noteHtml}
              </td>
            </tr>
          </table>

          <!-- Footer stripe -->
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
            <tr>
              <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 36px;text-align:center;">
                <p style="margin:0;font-size:11px;color:#94a3b8;letter-spacing:0.01em;">© ${year} FleetOps · SSN Group · All rights reserved</p>
              </td>
            </tr>
          </table>

        </td>
      </tr>

    </table>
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

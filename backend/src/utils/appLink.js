/*
 * The website address put in links that leave the server by email
 * (password resets, invitations). Never localhost on a deployed server.
 *
 *   1. The site the request came from (its Origin, else its Referer), when it
 *      is a real https address the server already trusts: one of CLIENT_URLS,
 *      CLIENT_URL, APP_URL, PUBLIC_APP_URL or the live site, or its www twin.
 *      Anything else is ignored, so a forged Origin can never point a reset
 *      link (and its token) at someone else's site.
 *   2. Otherwise emailAppUrl (APP_URL, or the first real address configured;
 *      on a deployed server, the live site rather than localhost).
 */
import { emailAppUrl, LIVE_SITE } from '../config/env.js';

const clean = (u) => String(u || '').trim().replace(/\/+$/, '');
export const isLocal = (u) => /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(String(u || ''));
const twin = (u) => {
  const m = /^https:\/\/(www\.)?(.+)$/i.exec(u);
  return m ? (m[1] ? `https://${m[2]}` : `https://www.${m[2]}`) : null;
};

/** The real https addresses this server trusts as its website. */
export function trustedSites(e = process.env) {
  const listed = [e.CLIENT_URLS, e.CLIENT_URL, e.APP_URL, e.PUBLIC_APP_URL, LIVE_SITE]
    .flatMap((v) => String(v || '').split(','))
    .map(clean)
    .filter((u) => /^https:\/\//i.test(u) && !isLocal(u));
  return new Set(listed.flatMap((u) => [u, twin(u)]).filter(Boolean).map((u) => u.toLowerCase()));
}

/** The address of the site a request came from, if it is a trusted one. */
export function requestSite(req, e = process.env) {
  const origin = clean(req?.get?.('origin') || req?.headers?.origin);
  let site = origin && origin !== 'null' ? origin : '';
  if (!site) {
    try { site = clean(new URL(req?.get?.('referer') || req?.headers?.referer || '').origin); } catch { site = ''; }
  }
  return site && trustedSites(e).has(site.toLowerCase()) ? site : null;
}

/** The base for links in emails sent while answering this request. */
export function appLink(req, e = process.env) {
  return requestSite(req, e) || emailAppUrl(e);
}

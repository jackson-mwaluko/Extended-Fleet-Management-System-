/*
 * My Workspace (E-Office spec phase 3, §14): one page per person with today,
 * what waits for them and what they started. Every section is read through
 * the feature's own list function, so it shows exactly what that page shows
 * (same access rules); a section whose feature is switched off for the
 * company is left out.
 */
import { personName } from './stamps.service.js';
import { OFFICE_TZ, addDays, zonedDay } from './office.shared.js';
import { settingsFor, requestCompany } from './officeSettings.service.js';
import { actionCentre } from './actionCentre.service.js';
import { calendar } from './appointments.service.js';
import * as appointments from './appointments.service.js';
import * as tasks from './tasks.service.js';
import * as notices from './notices.service.js';
import * as serviceDesk from './serviceDesk.service.js';
import { listDocuments } from './signing.service.js';
import { listComposed } from './builder.service.js';

/** Good morning / afternoon / evening in the office's time zone (pure). */
export function greeting(firstName, now = new Date(), tz = OFFICE_TZ) {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: tz }).format(now)) % 24;
  const part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return firstName ? `${part}, ${firstName}` : part;
}

const safe = (p, fallback) => p.catch(() => fallback);

export async function workspace(req, now = new Date()) {
  const user = req.user;
  const { features: f } = await settingsFor(requestCompany(req));
  const today = zonedDay(now).date;
  const weekEnd = addDays(today, 7);
  const [actions, todayCal, week, sign, myTasks, appts, news, requests, drafts] = await Promise.all([
    safe(actionCentre(user, { kind: 'ACTION' }), { items: [], counts: {} }),
    safe(calendar(user, { from: today, to: today }), { events: [] }),
    safe(calendar(user, { from: today, to: weekEnd }), { events: [] }),
    safe(listDocuments(user, { box: 'awaiting', pageSize: 5 }), { rows: [], total: 0 }),
    f.tasks ? safe(tasks.list(user, { box: 'mine', status: 'OPEN', pageSize: 6 }), { rows: [], counts: {} }) : null,
    f.appointments ? safe(appointments.list(user, { box: 'upcoming', pageSize: 5 }), { rows: [] }) : null,
    f.notices ? safe(notices.feed(user, { pageSize: 5 }), { rows: [], counts: {} }) : null,
    f.serviceDesk ? safe(serviceDesk.list(req, { box: 'mine', status: 'OPEN', pageSize: 5 }), { rows: [], total: 0 }) : null,
    safe(listComposed(user), []),
  ]);
  const deadlines = (actions.items || [])
    .filter((x) => x.dueAt && new Date(x.dueAt) <= new Date(`${weekEnd}T23:59:59Z`))
    .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))
    .slice(0, 8);
  const upcoming = (week.events || []).filter((e) => ['APPOINTMENT', 'MEETING', 'RESERVATION'].includes(e.kind) && new Date(e.start) >= now).slice(0, 6);
  return {
    greeting: greeting(user.firstName || personName(user).split(' ')[0], now),
    date: today,
    features: f,
    counts: actions.counts || {},
    actions: (actions.items || []).slice(0, 6),
    today: (todayCal.events || []).slice(0, 10),
    deadlines,
    signing: { rows: sign.rows || [], total: sign.total || 0 },
    tasks: myTasks ? { rows: myTasks.rows || [], counts: myTasks.counts || {} } : null,
    appointments: appts ? (appts.rows || []).slice(0, 5) : null,
    upcoming,
    notices: news ? { rows: news.rows || [], counts: news.counts || {} } : null,
    requests: requests ? { rows: requests.rows || [], total: requests.total || 0 } : null,
    recent: (drafts || []).slice(0, 5),
  };
}

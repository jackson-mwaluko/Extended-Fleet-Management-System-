import cron from 'node-cron';

import logger from '../config/logger.js';

import {

  runAllChecks, runTonerCheck, runStockCheck, runSubscriptionCheck,

  runMaintenanceCheck, runSlaCheck, runNoteReminders, runWarrantyCheck,

  runPayrollCutoffReminder, runTreasuryPaymentReminder, runCriticalNotificationEscalation, runEmployeeDocumentExpiryReminder,

  runOverstaySweep, runFinePaymentReminder, runStageDelaySweep,

} from './reminder.service.js';

import { processExpiredHandovers } from './fleet/handover.service.js';

import { endExpiredStatusPeriods } from './fleet/driverStatusPeriods.service.js';

import { syncDriverLeave } from './hr/leaveFleetSync.service.js';

import { runAccruals } from './leaveAccrual.service.js';

import { syncAllEmployeeDriverStatuses } from './hr/employeeDriverStatus.service.js';

import { runOperationalExceptionSweep } from './operationalFlow.service.js';
import { runTripControlSweep } from './fleet/tripControl.service.js';
import { runTripControlEscalation } from './fleet/tripControlCentre.service.js';
import { draftMissingInvoices } from './finance/billing.service.js';
import { runRateAlerts } from './fleet/rateApproval.service.js';
import { runRouteChargeAlerts } from './fleet/routeChargeCoverage.service.js';

import { runSheqRemindersForUser } from '../controllers/sheq/deepOperationsController.js';

import { runSheqDayBeforeReminders, EVENT_TZ } from './sheq/sheqEventNotice.service.js';

import { runSheqSlaEscalations } from './sheq/slaEscalation.service.js';

import { runBookingSweep, startWaitingBookings } from './fleet/booking.service.js';

import { runMissingDocumentsSweep } from './fleet/missingDocuments.service.js';

import { calibrateMissing } from './finance/tripCalibration.service.js';

import { syncRecentMileage } from './finance/tripMileage.service.js';

import { computeMissingGps } from './finance/gpsDistance.service.js';

import { runStationAlerts } from './fuel/stationAlerts.service.js';

import { claimTicks } from './jobLease.js';

import { runPaymentRequestSweep } from './payments/paymentRequest.service.js';

import { runPurchaseSweep } from './procurement/procurement.service.js';

import { runDeliveryDelaySweep } from './procurement/requests.service.js';

import { runFuelAbnormalSweep, runWorkshopEtaSweep, runStageEscalationSweep } from './workshop/integrations.service.js';

import { runIctRenewalSweep } from './ict/renewals.service.js';

import { runInsuranceSweep } from './insurance/insurance.service.js';

import { runClaimsSweep } from './insurance/claims.service.js';

import { runDocumentAlerts } from './fleet/documentAlerts.service.js';

import { runStoresReorderAlerts } from './stores/stores.service.js';

import { runSigningReminders } from './docCentre/signing.service.js';
import { runTaskReminders } from './docCentre/tasks.service.js';
import { runAppointmentReminders } from './docCentre/appointments.service.js';
import { runNoticeJobs } from './docCentre/notices.service.js';
import { runMeetingReminders } from './docCentre/meetings.service.js';
import { runServiceDeskJobs } from './docCentre/serviceDesk.service.js';
import { runReservationJobs } from './docCentre/resources.service.js';
import { runKnowledgeJobs } from './docCentre/knowledge.service.js';
import { runVisitorJobs } from './docCentre/visitors.service.js';
import { runDelegationJobs } from './docCentre/delegation.service.js';
import { runEscalations, runDailySummaries } from './docCentre/escalation.service.js';

import { runCorrespondenceReminders } from './docCentre/correspondence.service.js';
import { runRecurring } from './treasury/recurring.service.js';
import { runPettyCashAlerts } from './treasury/pettyCash.service.js';
import { runLiquidityAlerts } from './treasury/liquidity.service.js';



/*

 * cron.schedule with two guards:

 *  - a tick claim (jobLease.js), so when several servers share the database

 *    only one of them runs each tick;

 *  - no overlap, so a run that outlasts its interval is not joined by the next.

 * The claim name is the expression plus the job's place in this file, which is

 * the same on every instance running this code.

 */

async function runScheduledGroup(jobs) {

  const ready = jobs.filter((job) => {

    if (job.busy) logger.warn({ job: job.name }, 'Previous run still going; skipping this tick');

    return !job.busy;

  });

  for (const job of ready) job.busy = true;

  const claimed = await claimTicks(ready.map((job) => job.name));

  await Promise.all(ready.map(async (job) => {

    try {

      if (claimed.has(job.name)) await job.task();

    } catch (error) {

      logger.error({ job: job.name, err: error.message }, 'Scheduled job failed');

    } finally {

      job.busy = false;

    }

  }));

}



// Registers background jobs. Called once at server start.

// DISABLE_SCHEDULER=true turns them off on this instance (e.g. a dev machine).

export function startScheduler() {

  if (String(process.env.DISABLE_SCHEDULER || '').toLowerCase() === 'true') {

    logger.info('Background jobs disabled on this instance (DISABLE_SCHEDULER)');

    return;

  }

  let jobCount = 0;

  const schedules = new Map();

  const every = (expression, task) => {

    const name = `${expression.replace(/\s+/g, '_')}#${jobCount++}`;

    if (!schedules.has(expression)) schedules.set(expression, []);

    schedules.get(expression).push({ name, task, busy: false });

  };

  // Hourly — GPS distance for delivered trips that have tracker / driver-app pings.

  every('35 * * * *', async () => {

    try { const n = await computeMissingGps(100); if (n) logger.info({ trips: n }, 'GPS trip distances computed'); }

    catch (e) { logger.error({ err: e.message }, 'GPS distance sweep failed'); }

  });

  // Every 15 minutes — safety net: cost any recent trip that has no estimate yet.

  every('*/15 * * * *', async () => {

    try { const n = await calibrateMissing({ limit: 50 }); if (n) logger.info({ calibrated: n }, 'Trips costed'); }

    catch (e) { logger.error({ err: e.message }, 'Trip cost calibration sweep failed'); }

  });

  // Hourly — safety net: driver mileage on offloaded / completed trips (also fills earlier trips once).

  every('50 * * * *', async () => {

    try { const n = await syncRecentMileage(); if (n) logger.info({ changed: n }, 'Trip mileage recorded'); }

    catch (e) { logger.error({ err: e.message }, 'Trip mileage sweep failed'); }

  });

  setTimeout(() => { syncRecentMileage().then((n) => n && logger.info({ changed: n }, 'Trip mileage recorded')).catch(() => {}); }, 20000).unref?.();

  // Hourly — booked trucks whose trip has closed: open their shipments.

  every('20 * * * *', async () => {

    try { const n = await startWaitingBookings(); if (n) logger.info({ started: n }, 'Booked shipments opened'); }

    catch (e) { logger.error({ err: e.message }, 'Opening booked shipments failed'); }

  });



  // Daily 08:45 — documents to upload: missing compliance documents, records

  // without a scan, registration cards, licence and passport scans → each

  // TC / driver for their own, a summary to Compliance (sent when it changes,

  // weekly while still missing).

  every('45 8 * * *', async () => {

    try { logger.info({ result: await runMissingDocumentsSweep() }, 'Missing documents sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'Missing documents sweep failed'); }

  });



  // Daily 08:15 — truck bookings: link those that became trips, and warn

  // Compliance, TC, TM / OM and the driver about documents due before loading.

  every('15 8 * * *', async () => {

    try { logger.info({ result: await runBookingSweep() }, 'Booking sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'Booking sweep failed'); }

  });



  // Daily 07:10 — Operations and HR: documents blocking dispatch, itemised with

  // who each renewal waits on; long-expired ones escalated to management.

  every('10 7 * * *', async () => {

    try { logger.info({ result: await runDocumentAlerts() }, 'document alerts complete'); }

    catch (e) { logger.error({ err: e.message }, 'document alerts failed'); }

  });



  // Daily 07:20 — Stores: items at or below their reorder level, to Workshop and the store keepers.

  every('20 7 * * *', async () => {

    try { logger.info({ result: await runStoresReorderAlerts() }, 'stores reorder alerts complete'); }

    catch (e) { logger.error({ err: e.message }, 'stores reorder alerts failed'); }

  });



  // Daily 07:00 — full sweep of alerts and reminders.

  every('0 7 * * *', async () => {

    try { logger.info({ result: await runAllChecks() }, 'daily checks complete'); }

    catch (e) { logger.error({ err: e.message }, 'daily checks failed'); }

  });



  // Hourly — keep toner depletion + subscription status fresh, and sweep for

  // trip overstays (exception-based, deduped per person per day).

  // Daily 00:30 — leave earned from each employee's start date (monthly

  // anniversaries, or the yearly grant on 1 January).

  every('30 0 * * *', async () => {

    try {

      const r = await runAccruals();

      logger.info(r, 'leave accruals brought up to date');

    } catch (e) { logger.error({ err: e.message }, 'leave accrual run failed'); }

  });



  every('0 * * * *', async () => {

    try {

      // runStageDelaySweep asks which LEG is late, not just whether the whole

      // journey is; a truck stuck at the border and one stuck at the

      // offloading site need different calls.

      await Promise.all([runTonerCheck(), runSubscriptionCheck(), processExpiredHandovers(), runOverstaySweep(), runStageDelaySweep(), endExpiredStatusPeriods()]);

    } catch (e) { logger.error({ err: e.message }, 'hourly checks failed'); }

  });



  // Hourly — approved leave → Fleet driver status (start, end, cancel, recall,

  // and leave deferred until a trip ended). Separate so a failure here never

  // stops the other hourly checks, and theirs never stops this.

  every('5 * * * *', async () => {

    try {

      const r = await syncDriverLeave();

      if (r.started || r.ended || r.deferred || r.onLeave || r.returned) logger.info(r, 'leave → Fleet driver / HR employee status sync');

    } catch (e) { logger.error({ err: e.message }, 'leave → Fleet driver status sync failed'); }

    // HR suspensions / exits / reinstatements → Fleet driver status (catch-up).

    try {

      const r = await syncAllEmployeeDriverStatuses();

      if (r.restricted || r.reinstated) logger.info(r, 'HR employee status → Fleet driver status sync');

    } catch (e) { logger.error({ err: e.message }, 'HR employee status → Fleet driver status sync failed'); }

  });



  // Every 15 min — ICT SLA breach detection + operational exception sweep.

  every('*/15 * * * *', async () => {

    try { await Promise.all([runSlaCheck(), runCriticalNotificationEscalation(), runOperationalExceptionSweep()]); }

    catch (e) { logger.error({ err: e.message }, 'SLA/critical acknowledgement check failed'); }

    // Trip Control: what each open trip still owes (fuel, mileage, expenses, rate, POD, invoice, closure).
    try { const r = await runTripControlSweep(); if (r.created || r.closed) logger.info(r, 'Trip control sweep'); }
    catch (e) { logger.error({ err: e.message }, 'Trip control sweep failed'); }

    // Draft the invoice of offloaded trucks a write missed (or priced later), and rate alerts.
    try { const r = await draftMissingInvoices(); if (r.DRAFTED || r.REFRESHED) logger.info(r, 'Automatic draft invoices'); }
    catch (e) { logger.error({ err: e.message }, 'Automatic draft invoices failed'); }
    try { const r = await runRateAlerts(); if (r.created) logger.info(r, 'Rate alerts'); }
    catch (e) { logger.error({ err: e.message }, 'Rate alerts failed'); }
    // Routes with open trips and no standard expenses: one task for Operations per route.
    try { const r = await runRouteChargeAlerts(); if (r.raised || r.closed) logger.info(r, 'Route expense alerts'); }
    catch (e) { logger.error({ err: e.message }, 'Route expense alerts failed'); }

  });



  // Hourly — payment requests: escalate approvals waiting past the chain's limit, chase overdue payments.

  every('5 * * * *', async () => {

    try { logger.info({ result: await runPaymentRequestSweep() }, 'payment request sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'payment request sweep failed'); }

  });



  // Hourly — purchase requisitions: escalate approvals waiting past the purchase chain's limit.

  every('10 * * * *', async () => {

    try { logger.info({ result: await runPurchaseSweep() }, 'purchase requisition sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'purchase requisition sweep failed'); }

    // Late deliveries: tell the requester and the Procurement officer (once a week per order).

    try { logger.info({ result: await runDeliveryDelaySweep() }, 'late delivery sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'late delivery sweep failed'); }

  });



  // Hourly — Trip Control: items not done by their due time go up a priority and to the department's
  // managers; overdue again, to senior management (one digest per person).
  every('40 * * * *', async () => {
    try { const r = await runTripControlEscalation(); if (r.escalated) logger.info(r, 'Trip control escalation'); }
    catch (e) { logger.error({ err: e.message }, 'Trip control escalation failed'); }
  });

  // Hourly — workshop: job cards past their stage limit (Workshop → job card settings) are escalated.

  every('25 * * * *', async () => {

    try { logger.info({ result: await runStageEscalationSweep() }, 'workshop stage escalation sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'workshop stage escalation sweep failed'); }

  });



  // Daily 06:50 — ICT: raise the renewal payment request of auto-renewing subscriptions due soon.

  every('50 6 * * *', async () => {

    try { logger.info({ result: await runIctRenewalSweep() }, 'ICT renewal sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'ICT renewal sweep failed'); }

  });



  // Daily 07:10 — workshop: job cards past their expected-ready date, to the workshop and Operations.

  every('10 7 * * *', async () => {

    try { logger.info({ result: await runWorkshopEtaSweep() }, 'workshop ETA sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'workshop ETA sweep failed'); }

  });



  // Daily 06:40 — fuel: tell the workshop and fleet managers about trucks using far more fuel than the fleet.

  every('40 6 * * *', async () => {

    try { logger.info({ result: await runFuelAbnormalSweep() }, 'fuel abnormal-use sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'fuel abnormal-use sweep failed'); }

  });



  // Daily 06:20 — insurance: expire ended policies, remind about expiry and instalments to request,

  // and chase claims that have not moved.

  every('20 6 * * *', async () => {

    try { logger.info({ result: await runInsuranceSweep() }, 'insurance sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'insurance sweep failed'); }

    try { logger.info({ result: await runClaimsSweep() }, 'insurance claims sweep complete'); }

    catch (e) { logger.error({ err: e.message }, 'insurance claims sweep failed'); }

  });



  // Every minute — SHEQ acknowledgement and resolution reminders/escalations.

  every('* * * * *', async () => {

    try { await runSheqSlaEscalations(); }

    catch (e) { logger.error({ err: e.message }, 'SHEQ SLA reminder/escalation check failed'); }

  });



  // Daily 07:45 — petrol stations: contract ending (30/20/10/5/3/1 days) and credit running low.

  every('45 7 * * *', async () => {

    try { logger.info({ result: await runStationAlerts() }, 'fuel station alerts complete'); }

    catch (e) { logger.error({ err: e.message }, 'fuel station alerts failed'); }

  });



  // Daily 08:00 — payroll cutoff reminder to HR + treasury payment reminder + fines.

  every('0 8 * * *', async () => {

    try {

      const [payroll, treasury, fines, employeeDocs] = await Promise.all([runPayrollCutoffReminder(), runTreasuryPaymentReminder(), runFinePaymentReminder(), runEmployeeDocumentExpiryReminder()]);

      logger.info({ payroll, treasury, fines, employeeDocs }, 'payroll/treasury/fine/HR document reminders complete');

    } catch (e) { logger.error({ err: e.message }, 'payroll/treasury reminders failed'); }

  });



  // Daily 09:00 East Africa time — remind invitees of SHEQ training sessions,

  // toolbox talks, meetings, drills and audits scheduled for tomorrow.

  every('0 9 * * *', async () => {

    try { logger.info({ result: await runSheqDayBeforeReminders() }, 'SHEQ day-before reminders complete'); }

    catch (e) { logger.error({ err: e.message }, 'SHEQ day-before reminders failed'); }

  }, { timezone: EVENT_TZ });



  // Daily 07:30 — SHEQ due/overdue controls, grouped to avoid duplicate alerts.

  every('30 7 * * *', async () => {

    try { logger.info({ result: await runSheqRemindersForUser({ role: 'SUPER_ADMIN', allCompanies: true }) }, 'SHEQ reminders complete'); }

    catch (e) { logger.error({ err: e.message }, 'SHEQ reminders failed'); }

  });



  // Daily 08:15 — E-Office: remind signers of documents waiting for them; warn on overdue ones.

  every('15 8 * * *', async () => {

    try { logger.info({ result: await runSigningReminders() }, 'Document signing reminders complete'); }

    catch (e) { logger.error({ err: e.message }, 'Document signing reminders failed'); }

  });



  // Daily 06:30 — Treasury: recurring payments due soon raise their payment requests; low petty cash alerts; liquidity alerts.
  every('30 6 * * *', async () => {
    try { logger.info({ recurring: await runRecurring(), pettyCash: await runPettyCashAlerts(), liquidity: await runLiquidityAlerts() }, 'Treasury daily jobs complete'); }
    catch (e) { logger.error({ err: e.message }, 'Treasury daily jobs failed'); }
  });

  // Daily 07:45 — E-Office tasks: due within a day, and newly overdue (assignee and giver).
  every('45 7 * * *', async () => {
    try { logger.info({ result: await runTaskReminders() }, 'Office task reminders complete'); }
    catch (e) { logger.error({ err: e.message }, 'Office task reminders failed'); }
  });

  // Every 15 minutes — E-Office appointments: an hour-before reminder; unanswered requests expire.
  every('*/15 * * * *', async () => {
    try { await runAppointmentReminders(); }
    catch (e) { logger.error({ err: e.message }, 'Appointment reminders failed'); }
  });

  // Every 15 minutes — E-Office notices (scheduled publishing, acknowledgement reminders),
  // meetings (hour-before reminder, minutes not written) and the service desk (late answers, escalation, auto-close).
  every('*/15 * * * *', async () => {
    try { await runNoticeJobs(); } catch (e) { logger.error({ err: e.message }, 'Notice jobs failed'); }
    try { await runMeetingReminders(); } catch (e) { logger.error({ err: e.message }, 'Meeting reminders failed'); }
    try { await runServiceDeskJobs(); } catch (e) { logger.error({ err: e.message }, 'Service desk jobs failed'); }
    // Spec phase 2: booking reminders and undecided requests, delegations that ended.
    try { await runReservationJobs(); } catch (e) { logger.error({ err: e.message }, 'Reservation jobs failed'); }
    try { await runDelegationJobs(); } catch (e) { logger.error({ err: e.message }, 'Delegation jobs failed'); }
  });

  // Hourly at :05 — E-Office escalation rules and the daily action summary (E-Office Settings, per company).
  every('5 * * * *', async () => {
    try { logger.info({ result: await runEscalations() }, 'E-Office escalations complete'); } catch (e) { logger.error({ err: e.message }, 'E-Office escalations failed'); }
    try { await runDailySummaries(); } catch (e) { logger.error({ err: e.message }, 'E-Office daily summaries failed'); }
  });

  // Daily 07:10 — knowledge centre (review reminders, expiry) and visitors (no-shows, removing details after retention).
  every('10 7 * * *', async () => {
    try { await runKnowledgeJobs(); } catch (e) { logger.error({ err: e.message }, 'Knowledge jobs failed'); }
    try { await runVisitorJobs(); } catch (e) { logger.error({ err: e.message }, 'Visitor jobs failed'); }
  });

  // Daily 08:20 — correspondence: overdue actions and replies, acknowledgements waiting 3+ days.

  every('20 8 * * *', async () => {

    try { logger.info({ result: await runCorrespondenceReminders() }, 'Correspondence reminders complete'); }

    catch (e) { logger.error({ err: e.message }, 'Correspondence reminders failed'); }

  });



  // Every minute — personal note/to-do reminders, so date+time alerts are prompt.

  every('* * * * *', async () => {

    try { await runNoteReminders(); }

    catch (e) { logger.error({ err: e.message }, 'note reminder check failed'); }

  });



  for (const [expression, jobs] of schedules) cron.schedule(expression, () => runScheduledGroup(jobs));

  logger.info({ jobs: jobCount, schedules: schedules.size }, 'Background jobs registered');

}



export {

  runAllChecks, runTonerCheck, runStockCheck, runSubscriptionCheck,

  runMaintenanceCheck, runSlaCheck, runNoteReminders, runWarrantyCheck,

  runPayrollCutoffReminder, runTreasuryPaymentReminder, runCriticalNotificationEscalation,

  runOverstaySweep, runFinePaymentReminder,

};


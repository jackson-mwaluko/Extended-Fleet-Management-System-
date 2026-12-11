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
import { runSheqRemindersForUser } from '../controllers/sheq/deepOperationsController.js';
import { runSheqDayBeforeReminders, EVENT_TZ } from './sheq/sheqEventNotice.service.js';
import { runSheqSlaEscalations } from './sheq/slaEscalation.service.js';
import { runBookingSweep, startWaitingBookings } from './fleet/booking.service.js';
import { runMissingDocumentsSweep } from './fleet/missingDocuments.service.js';
import { calibrateMissing } from './finance/tripCalibration.service.js';
import { syncRecentMileage } from './finance/tripMileage.service.js';
import { computeMissingGps } from './finance/gpsDistance.service.js';

// Registers background jobs. Called once at server start.
export function startScheduler() {
  // Hourly — GPS distance for delivered trips that have tracker / driver-app pings.
  cron.schedule('35 * * * *', async () => {
    try { const n = await computeMissingGps(100); if (n) logger.info({ trips: n }, 'GPS trip distances computed'); }
    catch (e) { logger.error({ err: e.message }, 'GPS distance sweep failed'); }
  });
  // Every 15 minutes — safety net: cost any recent trip that has no estimate yet.
  cron.schedule('*/15 * * * *', async () => {
    try { const n = await calibrateMissing({ limit: 50 }); if (n) logger.info({ calibrated: n }, 'Trips costed'); }
    catch (e) { logger.error({ err: e.message }, 'Trip cost calibration sweep failed'); }
  });
  // Hourly — safety net: driver mileage on offloaded / completed trips (also fills earlier trips once).
  cron.schedule('50 * * * *', async () => {
    try { const n = await syncRecentMileage(); if (n) logger.info({ changed: n }, 'Trip mileage recorded'); }
    catch (e) { logger.error({ err: e.message }, 'Trip mileage sweep failed'); }
  });
  setTimeout(() => { syncRecentMileage().then((n) => n && logger.info({ changed: n }, 'Trip mileage recorded')).catch(() => {}); }, 20000).unref?.();
  // Hourly — booked trucks whose trip has closed: open their shipments.
  cron.schedule('20 * * * *', async () => {
    try { const n = await startWaitingBookings(); if (n) logger.info({ started: n }, 'Booked shipments opened'); }
    catch (e) { logger.error({ err: e.message }, 'Opening booked shipments failed'); }
  });

  // Daily 08:45 — documents to upload: missing compliance documents, records
  // without a scan, registration cards, licence and passport scans → each
  // TC / driver for their own, a summary to Compliance (sent when it changes,
  // weekly while still missing).
  cron.schedule('45 8 * * *', async () => {
    try { logger.info({ result: await runMissingDocumentsSweep() }, 'Missing documents sweep complete'); }
    catch (e) { logger.error({ err: e.message }, 'Missing documents sweep failed'); }
  });

  // Daily 08:15 — truck bookings: link those that became trips, and warn
  // Compliance, TC, TM / OM and the driver about documents due before loading.
  cron.schedule('15 8 * * *', async () => {
    try { logger.info({ result: await runBookingSweep() }, 'Booking sweep complete'); }
    catch (e) { logger.error({ err: e.message }, 'Booking sweep failed'); }
  });

  // Daily 07:00 — full sweep of alerts and reminders.
  cron.schedule('0 7 * * *', async () => {
    try { logger.info({ result: await runAllChecks() }, 'daily checks complete'); }
    catch (e) { logger.error({ err: e.message }, 'daily checks failed'); }
  });

  // Hourly — keep toner depletion + subscription status fresh, and sweep for
  // trip overstays (exception-based, deduped per person per day).
  // Daily 00:30 — leave earned from each employee's start date (monthly
  // anniversaries, or the yearly grant on 1 January).
  cron.schedule('30 0 * * *', async () => {
    try {
      const r = await runAccruals();
      logger.info(r, 'leave accruals brought up to date');
    } catch (e) { logger.error({ err: e.message }, 'leave accrual run failed'); }
  });

  cron.schedule('0 * * * *', async () => {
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
  cron.schedule('5 * * * *', async () => {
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
  cron.schedule('*/15 * * * *', async () => {
    try { await Promise.all([runSlaCheck(), runCriticalNotificationEscalation(), runOperationalExceptionSweep()]); }
    catch (e) { logger.error({ err: e.message }, 'SLA/critical acknowledgement check failed'); }
  });

  // Every minute — SHEQ acknowledgement and resolution reminders/escalations.
  cron.schedule('* * * * *', async () => {
    try { await runSheqSlaEscalations(); }
    catch (e) { logger.error({ err: e.message }, 'SHEQ SLA reminder/escalation check failed'); }
  });

  // Daily 08:00 — payroll cutoff reminder to HR + treasury payment reminder + fines.
  cron.schedule('0 8 * * *', async () => {
    try {
      const [payroll, treasury, fines, employeeDocs] = await Promise.all([runPayrollCutoffReminder(), runTreasuryPaymentReminder(), runFinePaymentReminder(), runEmployeeDocumentExpiryReminder()]);
      logger.info({ payroll, treasury, fines, employeeDocs }, 'payroll/treasury/fine/HR document reminders complete');
    } catch (e) { logger.error({ err: e.message }, 'payroll/treasury reminders failed'); }
  });

  // Daily 09:00 East Africa time — remind invitees of SHEQ training sessions,
  // toolbox talks, meetings, drills and audits scheduled for tomorrow.
  cron.schedule('0 9 * * *', async () => {
    try { logger.info({ result: await runSheqDayBeforeReminders() }, 'SHEQ day-before reminders complete'); }
    catch (e) { logger.error({ err: e.message }, 'SHEQ day-before reminders failed'); }
  }, { timezone: EVENT_TZ });

  // Daily 07:30 — SHEQ due/overdue controls, grouped to avoid duplicate alerts.
  cron.schedule('30 7 * * *', async () => {
    try { logger.info({ result: await runSheqRemindersForUser({ role: 'SUPER_ADMIN', allCompanies: true }) }, 'SHEQ reminders complete'); }
    catch (e) { logger.error({ err: e.message }, 'SHEQ reminders failed'); }
  });

  // Every minute — personal note/to-do reminders, so date+time alerts are prompt.
  cron.schedule('* * * * *', async () => {
    try { await runNoteReminders(); }
    catch (e) { logger.error({ err: e.message }, 'note reminder check failed'); }
  });

  logger.info('Background jobs registered (daily checks and SHEQ reminders, hourly Fleet/service refresh, operational exception + SLA + critical acknowledgement sync every 15m, note reminders every minute)');
}

export {
  runAllChecks, runTonerCheck, runStockCheck, runSubscriptionCheck,
  runMaintenanceCheck, runSlaCheck, runNoteReminders, runWarrantyCheck,
  runPayrollCutoffReminder, runTreasuryPaymentReminder, runCriticalNotificationEscalation,
  runOverstaySweep, runFinePaymentReminder,
};

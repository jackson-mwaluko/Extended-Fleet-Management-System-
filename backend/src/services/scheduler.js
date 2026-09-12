import cron from 'node-cron';
import logger from '../config/logger.js';
import {
  runAllChecks, runTonerCheck, runStockCheck, runSubscriptionCheck,
  runMaintenanceCheck, runSlaCheck, runNoteReminders, runWarrantyCheck,
  runPayrollCutoffReminder, runTreasuryPaymentReminder, runCriticalNotificationEscalation,
  runOverstaySweep, runFinePaymentReminder,
} from './reminder.service.js';
import { processExpiredHandovers } from './fleet/handover.service.js';
import { runOperationalExceptionSweep } from './operationalFlow.service.js';

// Registers background jobs. Called once at server start.
export function startScheduler() {
  // Daily 07:00 — full sweep of alerts and reminders.
  cron.schedule('0 7 * * *', async () => {
    try { logger.info({ result: await runAllChecks() }, 'daily checks complete'); }
    catch (e) { logger.error({ err: e.message }, 'daily checks failed'); }
  });

  // Hourly — keep toner depletion + subscription status fresh, and sweep for
  // trip overstays (exception-based, deduped per person per day).
  cron.schedule('0 * * * *', async () => {
    try { await Promise.all([runTonerCheck(), runSubscriptionCheck(), processExpiredHandovers(), runOverstaySweep()]); }
    catch (e) { logger.error({ err: e.message }, 'hourly checks failed'); }
  });

  // Every 15 min — SLA breach detection + escalation (time-sensitive).
  cron.schedule('*/15 * * * *', async () => {
    try { await Promise.all([runSlaCheck(), runCriticalNotificationEscalation(), runOperationalExceptionSweep()]); }
    catch (e) { logger.error({ err: e.message }, 'SLA/critical acknowledgement check failed'); }
  });

  // Daily 08:00 — payroll cutoff reminder to HR + treasury payment reminder + fines.
  cron.schedule('0 8 * * *', async () => {
    try {
      const [payroll, treasury, fines] = await Promise.all([runPayrollCutoffReminder(), runTreasuryPaymentReminder(), runFinePaymentReminder()]);
      logger.info({ payroll, treasury, fines }, 'payroll/treasury/fine reminders complete');
    } catch (e) { logger.error({ err: e.message }, 'payroll/treasury reminders failed'); }
  });

  // Every minute — personal note/to-do reminders, so date+time alerts are prompt.
  cron.schedule('* * * * *', async () => {
    try { await runNoteReminders(); }
    catch (e) { logger.error({ err: e.message }, 'note reminder check failed'); }
  });

  logger.info('Background jobs registered (daily 07:00, hourly Fleet/service refresh, operational exception + SLA + critical acknowledgement sync every 15m, note reminders every minute)');
}

export {
  runAllChecks, runTonerCheck, runStockCheck, runSubscriptionCheck,
  runMaintenanceCheck, runSlaCheck, runNoteReminders, runWarrantyCheck,
  runPayrollCutoffReminder, runTreasuryPaymentReminder, runCriticalNotificationEscalation,
  runOverstaySweep, runFinePaymentReminder,
};

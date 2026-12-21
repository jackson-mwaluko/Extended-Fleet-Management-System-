import { env } from './config/env.js';
import app from './app.js';
import prisma from './config/prisma.js';
import logger from './config/logger.js';
import { initSentry, captureException } from './config/sentry.js';
import { startScheduler } from './services/scheduler.js';
import { installNewAssetWatch } from './services/fleet/complianceIntake.service.js';
import { installPhoneFormat } from './services/phoneFormat.middleware.js';
import { installNameFormat } from './services/nameFormat.middleware.js';
import { installTripCalibration } from './services/finance/tripCalibration.service.js';
import { installRouteChargeRefill } from './services/fleet/routeChargeCoverage.service.js';
import { installTripControl } from './services/fleet/tripControl.service.js';
import { installTripControlGate } from './services/fleet/tripControlGate.service.js';
import { installTripMileage } from './services/finance/tripMileage.service.js';
import { installAutoInvoice } from './services/finance/billing.service.js';
import { installComplianceDocCache } from './services/fleet/compliance.service.js';
import { installCacheWatch } from './services/cacheWatch.js';

// The shared copy of each company's compliance documents is cleared on every document write.
installComplianceDocCache(prisma);
// Dashboards refresh after writes to the tables they are built from; database calls are counted.
installCacheWatch(prisma);
// Compliance hears about every new truck, trailer and driver, however it was added.
installNewAssetWatch(prisma);
// Every phone number is saved as +255 XXX XXX XXX, whichever screen sent it.
installPhoneFormat(prisma);
// Driver names are saved in Title Case, tidied ("IDDI RASHID  MAHONDI." -> "Iddi Rashid Mahondi").
installNameFormat(prisma);
// Every trip is costed when it is created (and when its route, truck, distance or sub-route changes).
installTripCalibration(prisma);
// A route's standard expenses changed: re-plan its trips not yet departed.
installRouteChargeRefill(prisma);
// Re-checks a trip's open requirements whenever it, its fuel, money or invoice changes.
installTripControl(prisma);
installTripControlGate(prisma);
// Driver mileage becomes a trip cost when the truck offloads (outbound) and when the trip completes (return).
installTripMileage(prisma);
installAutoInvoice(prisma);

await initSentry(app);

const server = app.listen(env.port, '0.0.0.0', () => {
  logger.info(
    `FleetOps API running → http://0.0.0.0:${env.port} (${env.nodeEnv})`
  );

  startScheduler();
});

process.on('unhandledRejection', (err) => {
  logger.error({ err }, 'unhandledRejection');
  captureException(err);
});

process.on('uncaughtException', (err) => {
  logger.error({ err }, 'uncaughtException');
  captureException(err);
});

const shutdown = async (signal) => {
  logger.info(`${signal} received. Shutting down gracefully...`);

  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 10000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
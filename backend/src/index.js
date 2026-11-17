import { env } from './config/env.js';
import app from './app.js';
import prisma from './config/prisma.js';
import logger from './config/logger.js';
import { initSentry, captureException } from './config/sentry.js';
import { startScheduler } from './services/scheduler.js';
import { installNewAssetWatch } from './services/fleet/complianceIntake.service.js';

// Compliance hears about every new truck, trailer and driver, however it was added.
installNewAssetWatch(prisma);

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
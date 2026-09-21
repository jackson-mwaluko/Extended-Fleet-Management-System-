import { lazy } from 'react';
import { importWithRecovery } from './chunkRecovery.js';

/** Drop-in replacement for React.lazy that retries a failed route chunk. */
export function lazyWithRetry(importer) {
  return lazy(() => importWithRecovery(importer));
}

export default lazyWithRetry;

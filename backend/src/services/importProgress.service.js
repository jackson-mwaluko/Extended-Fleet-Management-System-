/** NDJSON progress streaming for bulk imports (preview + commit). */

export function wantsImportProgressStream(req) {
  const accept = typeof req.get === 'function' ? req.get('Accept') : req.headers?.accept;
  return String(accept || '').includes('application/x-ndjson');
}

export function startImportProgressStream(res) {
  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  return (event) => {
    try { res.write(`${JSON.stringify(event)}\n`); } catch { /* client disconnected */ }
  };
}

/**
 * Run an import/preview job. When the client sends Accept: application/x-ndjson,
 * streams start/progress/done events; otherwise returns one JSON body.
 */
export async function deliverImportResult(req, res, { dryRun, run, after }) {
  const stream = wantsImportProgressStream(req);
  const phase = dryRun ? 'validating' : 'importing';

  if (stream) {
    const send = startImportProgressStream(res);
    send({ type: 'start', phase, processed: 0, total: 0 });
    const onProgress = ({ processed, total, phase: stepPhase }) => {
      send({ type: 'progress', phase: stepPhase || phase, processed, total });
    };
    try {
      const data = await run(onProgress);
      if (after) await after(data);
      send({ type: 'done', data });
      res.end();
    } catch (e) {
      send({ type: 'error', message: e.message || 'Import failed' });
      res.end();
    }
    return;
  }

  const data = await run(null);
  if (after) await after(data);
  res.json({ success: true, data });
}

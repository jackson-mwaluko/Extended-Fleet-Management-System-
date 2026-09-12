import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

// Live counts for the sidebar (payments awaiting me, verification backlog, etc.).
// Cached briefly and refreshed on an interval so the nav badges stay current
// without hammering the endpoint on every render.
let cache = null;
let cachedAt = 0;
let inflight = null;
const TTL = 60_000;

async function fetchBadges() {
  try { const r = await api.get('/treasury/sidebar-badges', { _silent: true }); return r.data?.data || {}; }
  catch { return {}; }
}

export function useTreasuryBadges() {
  const [badges, setBadges] = useState(cache || {});

  useEffect(() => {
    let alive = true;
    const run = async () => {
      if (cache && Date.now() - cachedAt < TTL) { setBadges(cache); return; }
      inflight = inflight || fetchBadges();
      const data = await inflight;
      inflight = null; cache = data; cachedAt = Date.now();
      if (alive) setBadges(data);
    };
    run();
    const id = setInterval(() => { cache = null; run(); }, TTL);
    return () => { alive = false; clearInterval(id); };
  }, []);

  return badges;
}

export function clearTreasuryBadgeCache() { cache = null; cachedAt = 0; inflight = null; }

export default useTreasuryBadges;

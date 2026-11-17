import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../api/client.js';

export function useCargoMasters({ enabled = true } = {}) {
  const [clients, setClients] = useState([]);
  const [cargoTypes, setCargoTypes] = useState([]);
  const [locations, setLocations] = useState([]);
  const [rates, setRates] = useState([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const [c, t, l, r] = await Promise.all([
        // Quiet: not everyone may read every list (a coordinator has no cargo master access).
        api.get('/fleet/cargo/clients', { _silent: true }).catch(() => api.get('/fleet/clients', { _silent: true }).catch(() => ({ data: { data: [] } }))),
        api.get('/fleet/cargo/cargo-types', { _silent: true }).catch(() => ({ data: { data: [] } })),
        api.get('/fleet/cargo/locations', { _silent: true }).catch(() => ({ data: { data: [] } })),
        api.get('/fleet/cargo/rates', { _silent: true }).catch(() => ({ data: { data: [] } })),
      ]);
      setClients(c.data.data || []);
      setCargoTypes(t.data.data || []);
      setLocations(l.data.data || []);
      setRates(r.data.data || []);
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => { load(); }, [load]);

  return { clients, cargoTypes, locations, rates, loading, reload: load };
}

/** Loading / offloading place names and clients actually used on shipments, with counts (imports store these as text only). */
export function useShipmentPoints() {
  const [points, setPoints] = useState({ loadingPoints: [], offloadingPoints: [], clients: [] });
  useEffect(() => {
    let live = true;
    api.get('/fleet/cargo/shipment-points', { _silent: true })
      .then(({ data }) => { if (live) setPoints(data.data || { loadingPoints: [], offloadingPoints: [], clients: [] }); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  return points;
}

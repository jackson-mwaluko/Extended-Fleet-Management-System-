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
        api.get('/fleet/cargo/clients').catch(() => api.get('/fleet/clients').catch(() => ({ data: { data: [] } }))),
        api.get('/fleet/cargo/cargo-types').catch(() => ({ data: { data: [] } })),
        api.get('/fleet/cargo/locations').catch(() => ({ data: { data: [] } })),
        api.get('/fleet/cargo/rates').catch(() => ({ data: { data: [] } })),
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

/*
 * Warns while typing a licence or passport number that already belongs to
 * another driver. Saving is still refused by the server; this just says so
 * before the user fills in the rest of the form.
 *
 *   const dup = useDriverDuplicateCheck({ licenceNumber, passportNumber }, open);
 *   dup.licence   -> "Licence number ****2908 already belongs to SEIF SAID…" or null
 *   dup.passport  -> same for the passport
 */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';

/** Too short or a "TBA" placeholder: not worth asking. Exported for the tests. */
export const worthChecking = (value) => {
  const v = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return v.length >= 4 && !['TBA', 'TBD', 'NONE', 'NULL', 'UNKNOWN', 'PENDING'].includes(v);
};

function useOneCheck(param, value, enabled, excludeId) {
  const [message, setMessage] = useState(null);
  useEffect(() => {
    if (!enabled || !worthChecking(value)) { setMessage(null); return undefined; }
    let live = true;
    const timer = window.setTimeout(() => {
      api.get('/fleet/drivers/duplicate-check', { params: { [param]: value.trim(), excludeId: excludeId || undefined }, _silent: true })
        .then(({ data }) => { if (live) setMessage(data.data?.message || null); })
        .catch(() => { if (live) setMessage(null); });
    }, 450);
    return () => { live = false; window.clearTimeout(timer); };
  }, [param, value, enabled, excludeId]);
  return message;
}

export default function useDriverDuplicateCheck({ licenceNumber, passportNumber, excludeId } = {}, enabled = true) {
  return {
    licence: useOneCheck('licenceNumber', licenceNumber, enabled, excludeId),
    passport: useOneCheck('passportNumber', passportNumber, enabled, excludeId),
  };
}

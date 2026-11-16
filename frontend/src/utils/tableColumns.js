/*
 * Which columns a person has hidden on a table, saved to their account
 * (GET/PUT /preferences/columns/:table) so it follows them to any device.
 *
 * A copy is kept in this browser so the table opens with the person's
 * columns straight away instead of flashing every column first; the server's
 * copy wins as soon as it arrives. Saving is debounced — ticking several
 * boxes in a row is one request.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

const local = (table) => `fleetops.columns.${table}`;
const readLocal = (table) => {
  try { const v = JSON.parse(window.localStorage.getItem(local(table)) || 'null'); return Array.isArray(v) ? v : null; } catch { return null; }
};
const writeLocal = (table, hidden) => {
  try { window.localStorage.setItem(local(table), JSON.stringify(hidden)); } catch { /* private window: the server copy still holds */ }
};

/**
 * @returns {{ hidden: Set<string>, setHidden: (keys: string[]) => void, status: 'idle'|'saving'|'saved'|'error' }}
 */
export function useTableColumns(table, { delay = 600 } = {}) {
  const [hidden, setHiddenState] = useState(() => new Set(readLocal(table) || []));
  const [status, setStatus] = useState('idle');
  const timer = useRef(null);
  const touched = useRef(false);

  useEffect(() => {
    let live = true;
    touched.current = false;
    setHiddenState(new Set(readLocal(table) || []));
    api.get(`/preferences/columns/${table}`, { _silent: true })
      .then((r) => {
        // A choice made while this was loading is newer than what came back.
        if (!live || touched.current) return;
        const list = Array.isArray(r.data?.data?.hidden) ? r.data.data.hidden : [];
        setHiddenState(new Set(list));
        writeLocal(table, list);
      })
      .catch(() => {});
    return () => { live = false; };
  }, [table]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const setHidden = useCallback((keys) => {
    const list = [...new Set(keys)];
    touched.current = true;
    setHiddenState(new Set(list));
    writeLocal(table, list);
    setStatus('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      api.put(`/preferences/columns/${table}`, { hidden: list }, { _silent: true })
        .then(() => setStatus('saved'))
        .catch(() => setStatus('error'));
    }, delay);
  }, [table, delay]);

  return { hidden, setHidden, status };
}

export default useTableColumns;

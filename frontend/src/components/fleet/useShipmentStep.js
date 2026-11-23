/*
 * The next step for a cargo shipment, wherever it is shown (the Trips board,
 * the Cargo dashboard): which one this person may take, and taking it.
 * Quick steps (start journey, mark arrived) post at once; the others open the
 * shipment on its form (record loading, record offloading).
 */
import { useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { isCargo, nextStep } from './tripSteps.js';

export function useShipmentStep({ onDone } = {}) {
  const { can } = useFleetPermissions();
  const { toast } = useToast();
  const [busyId, setBusyId] = useState(null);
  const [form, setForm] = useState(null); // { id, action } — the shipment to open on a form
  const perms = {
    canLoad: can('fleet.cargo.loading.all'),
    canOffload: can('fleet.cargo.offloading.all'),
    canTransit: can('fleet.cargo.transit'),
    canRoute: can('fleet.cargo.allocate'),
  };
  // A row straight from /fleet/cargo/shipments has no tripKind: it is a shipment all the same.
  const stepFor = (row) => (row ? nextStep(isCargo(row) ? row : { ...row, tripKind: 'CARGO_MOVEMENT' }, perms) : null);
  const takeStep = async (row, step) => {
    if (!step) return;
    if (step.form) { setForm({ id: row.id, action: step.form }); return; }
    setBusyId(row.id);
    try {
      if (step.milestone) await api.patch(`/fleet/trips/${row.id}/milestones`, { milestone: step.milestone, at: new Date().toISOString() }, { _silent: true });
      else await api.post(`/fleet/cargo/shipments/${row.id}/${step.quick}`, {}, { _silent: true });
      toast.success(`${row.truckNumber || row.number || row.shipmentNumber} ${step.done}`);
      onDone?.();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not update the shipment');
    } finally {
      setBusyId(null);
    }
  };
  return { perms, stepFor, takeStep, busyId, form, setForm };
}

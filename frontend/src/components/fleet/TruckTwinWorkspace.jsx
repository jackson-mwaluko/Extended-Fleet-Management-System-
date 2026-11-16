/*
 * One truck's digital twin, as a reusable block: the 3D truck with every part
 * coloured by its condition, and beside it either the part someone picked
 * (open defects, history, report a defect, record an inspection) or the
 * truck's health at a glance.
 *
 *   <TruckTwinWorkspace vehicleId={id} truckNumber="T141EQH" trailerNumber="T637EQH" initialPart="TRAILER_CONTAINER" />
 *
 * Used on the SHEQ case page (opened on the part the case is about). The truck
 * page builds the same pieces into its own layout through useTruckParts.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Stack } from '@mui/material';
import { api } from '../../api/client.js';
import Truck3DViewer from './Truck3DViewer.jsx';
import TruckComponentPanel, { TruckHealthCard } from './TruckComponentPanel.jsx';
import { twinByKey } from './truckComponents.js';

/** Report an Issue, opened on this truck and this part. */
export function reportDefectLink(vehicleId, part) {
  const q = new URLSearchParams({ serviceArea: 'WORKSHOP', vehicleId, component: part.code });
  return `/report?${q}`;
}

/**
 * A truck's parts: their condition and history (one request), the model the
 * truck is drawn with, and the two things that change them.
 */
export function useTruckParts(vehicleId) {
  const [parts, setParts] = useState(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    if (!vehicleId) { setLoading(false); return Promise.resolve(); }
    return api.get(`/fleet/vehicles/${vehicleId}/components`, { _silent: true })
      .then((r) => setParts(r.data?.data || null))
      .catch(() => setParts(null))
      .finally(() => setLoading(false));
  }, [vehicleId]);
  useEffect(() => { setLoading(true); reload(); }, [reload]);

  const inspect = async (part, body) => {
    await api.post(`/fleet/vehicles/${vehicleId}/components/${part.code}/checks`, { ...body, name: part.name, section: part.section });
    await reload();
  };
  const changeModel = async (modelKey) => {
    await api.put(`/fleet/vehicles/${vehicleId}/twin-model`, { modelKey });
    await reload();
  };
  return { parts, loading, reload, inspect, changeModel, twin: twinByKey(parts?.modelKey) };
}

/** Opens `code` once the truck's model is known — for links to one part. */
export function useOpenPart(code, { loading, twin, select }) {
  const [opened, setOpened] = useState(null);
  useEffect(() => {
    if (!code || loading || opened === code) return;
    setOpened(code);
    const part = twin.byCode.get(code);
    if (part) select(part);
  }, [code, loading, twin, opened, select]);
}

export default function TruckTwinWorkspace({
  vehicleId, truckNumber, trailerNumber, initialPart = null, chips, canEdit = false, height = { xs: 340, md: 460 },
}) {
  const navigate = useNavigate();
  const { parts, loading, inspect, changeModel, twin } = useTruckParts(vehicleId);
  const [selected, setSelected] = useState(null);
  useOpenPart(initialPart, { loading, twin, select: setSelected });

  return (
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.7fr) minmax(320px, 1fr)' }, alignItems: 'start' }}>
      <Truck3DViewer
        twin={twin}
        truckNumber={truckNumber}
        trailerNumber={trailerNumber}
        componentStates={parts?.states || null}
        selectedComponent={selected}
        onSelectComponent={setSelected}
        chips={chips}
        height={height}
      />
      {/* Stays beside the truck while the page scrolls. */}
      <Stack spacing={2} sx={{ position: { lg: 'sticky' }, top: { lg: 16 } }}>
        {selected ? (
          <TruckComponentPanel
            part={selected}
            data={parts}
            loading={loading}
            onClose={() => setSelected(null)}
            onReport={(part) => navigate(reportDefectLink(vehicleId, part))}
            onInspect={inspect}
            onOpenReport={(id) => navigate(`/issues/${id}`)}
          />
        ) : (
          <TruckHealthCard
            data={parts}
            loading={loading}
            onSelect={setSelected}
            twin={twin}
            onChangeModel={canEdit ? async (key) => { setSelected(null); await changeModel(key); } : undefined}
          />
        )}
      </Stack>
    </Box>
  );
}

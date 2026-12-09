/*
 * Trucks loaded (or already moving) with no fuel issued or prepared, and
 * trucks on the road with no fuel update for a long time.
 */
import { useState } from 'react';
import {
  Alert, Card, LinearProgress, Stack, Typography,
} from '@mui/material';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { CountPills, ModernTable, SegmentTabs, cardSx } from '../finance/modernUi.jsx';
import {
  ExportButton, Tag, cap, fmtDate, hoursText, litres,
} from './_fuelUi.jsx';

const LEVEL = { RED: ['Overdue', 'error'], AMBER: ['Late', 'warning'], NEW: ['New', 'info'] };

export default function LoadedNoFuelTab() {
  const { toast } = useToast();
  const { data, loading, error } = useApiData('/fleet/fuel-module/loaded-no-fuel');
  const [view, setView] = useState('nofuel');
  const [level, setLevel] = useState('all');
  const c = data?.counts || {};
  const t = data?.thresholds || {};
  const noFuel = (data?.noFuel || []).filter((r) => level === 'all' || r.level === level);
  const where = (r) => r.lastLocation || (r.lastPing ? `${r.lastPing.lat.toFixed(4)}, ${r.lastPing.lng.toFixed(4)}` : '—');
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <SegmentTabs value={view} onChange={setView} tabs={[['nofuel', `Loaded, no fuel (${c.noFuel ?? 0})`], ['stale', `No fuel update (${c.stale ?? 0})`]]} />
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {view === 'nofuel' ? `Late after ${t.amberHours ?? 4} h, overdue after ${t.redHours ?? 12} h from loading.` : `No fill or fuel reading for ${t.noUpdateHours ?? 24} h or more.`}
        </Typography>
        {view === 'nofuel' && <ExportButton kind="loaded-no-fuel" toast={toast} />}
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {loading && <LinearProgress sx={{ borderRadius: 1 }} />}
      {view === 'nofuel' && (
        <>
          <CountPills value={level} onChange={setLevel} items={[['all', 'All', 'primary', c.noFuel], ['RED', 'Overdue', 'error', c.red], ['AMBER', 'Late', 'warning', c.amber]]} />
          <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 } }}>
            <ModernTable
              rows={noFuel}
              rowKey="tripId"
              noun="trucks"
              empty="Every loaded truck has fuel issued or prepared."
              columns={[
                { key: 'level', label: '', render: (r) => <Tag tone={LEVEL[r.level][1]}>{LEVEL[r.level][0]}</Tag> },
                { key: 'number', label: 'Trip', render: (r) => <Stack><Typography fontWeight={800} fontSize="inherit">{r.number}</Typography><Typography variant="caption" color="text.secondary">{cap(r.status)}</Typography></Stack> },
                { key: 'horseReg', label: 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.horseReg || '—'}</Typography> },
                { key: 'driverName', label: 'Driver' },
                { key: 'routeName', label: 'Route' },
                { key: 'loadedAt', label: 'Loaded', render: (r) => fmtDate(r.loadedAt || r.departedAt) },
                { key: 'hoursSinceLoaded', label: 'Waiting', align: 'right', render: (r) => <Typography fontWeight={800} fontSize="inherit" color={r.level === 'RED' ? 'error.main' : undefined}>{hoursText(r.hoursSinceLoaded)}</Typography> },
                { key: 'allocatedLitres', label: 'Allocated', align: 'right', render: (r) => litres(r.allocatedLitres) },
                { key: 'pendingRequest', label: 'Request', render: (r) => (r.pendingRequest ? <Tag tone="info">{cap(r.pendingRequest)}</Tag> : <Typography variant="caption" color="text.secondary">none</Typography>) },
                { key: 'where', label: 'Last seen', render: where },
              ]}
            />
          </Card>
        </>
      )}
      {view === 'stale' && (
        <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 } }}>
          <ModernTable
            rows={data?.stale || []}
            rowKey="tripId"
            noun="trucks"
            empty="Every truck on the road has a recent fuel update."
            columns={[
              { key: 'number', label: 'Trip', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.number}</Typography> },
              { key: 'horseReg', label: 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.horseReg || '—'}</Typography> },
              { key: 'driverName', label: 'Driver' },
              { key: 'routeName', label: 'Route' },
              { key: 'issuedLitres', label: 'Issued', align: 'right', render: (r) => litres(r.issuedLitres) },
              { key: 'fills', label: 'Fills', align: 'right' },
              { key: 'lastFuelAt', label: 'Last fuel update', render: (r) => fmtDate(r.lastFuelAt) },
              { key: 'hoursSinceFuelUpdate', label: 'Since', align: 'right', render: (r) => hoursText(r.hoursSinceFuelUpdate) },
              { key: 'where', label: 'Last seen', render: where },
            ]}
          />
        </Card>
      )}
    </Stack>
  );
}

/*
 * A trip's fuel at a glance: what it was allocated, what has been issued and
 * what it cost, what is left, every fill, and the requests still waiting to be
 * issued. Issuing records the actual fill (litres, price, how it was paid),
 * which is what puts fuel on the trip's cost.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Card, LinearProgress, Skeleton, Stack, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import PendingIcon from '@mui/icons-material/PendingActionsOutlined';
import { api } from '../../api/client.js';
import IssueFuelDialog, { pointPlace } from './IssueFuelDialog.jsx';

const n = (v, d = 0) => (v == null || Number.isNaN(Number(v)) ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const REQUEST_LOOK = { REQUESTED: ['Awaiting approval', 'info'], APPROVED: ['Approved, not issued', 'warning'], ISSUED: ['Issued, fill not recorded', 'warning'] };

function Figure({ label, value, foot, tone }) {
  return (
    <Box sx={{ flex: 1, minWidth: 120 }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{label}</Typography>
      <Typography sx={{ fontSize: 20, fontWeight: 850, letterSpacing: '-0.02em', color: tone ? `${tone}.main` : 'text.primary', lineHeight: 1.25 }}>{value}</Typography>
      {foot && <Typography variant="caption" color="text.secondary">{foot}</Typography>}
    </Box>
  );
}

/**
 * @param trip       the trip (its fuel allocation, route, truck)
 * @param canIssue   may record fuel issued
 * @param version    bump to reload (e.g. after fuel is issued elsewhere on the page)
 * @param onChanged  after fuel is issued here
 */
export default function TripFuelCard({ trip, canIssue = false, version = 0, onChanged, onIssue }) {
  const [fuel, setFuel] = useState(null);
  const [issuing, setIssuing] = useState(null);
  const [points, setPoints] = useState([]);
  useEffect(() => {
    if (!trip?.routeId) { setPoints([]); return undefined; }
    let live = true;
    api.get(`/fleet/routes/${trip.routeId}/refuel-points`, { _silent: true })
      .then((r) => { if (live) setPoints(r.data.data || []); })
      .catch(() => { if (live) setPoints([]); });
    return () => { live = false; };
  }, [trip?.routeId]);

  const load = useCallback(async () => {
    if (!trip?.id) return;
    try {
      const { data } = await api.get(`/fleet/trips/${trip.id}/timeline`, { _silent: true });
      setFuel(data.data?.fuel || { totalLitres: 0, transactions: [], requests: [] });
    } catch { setFuel({ totalLitres: 0, transactions: [], requests: [] }); }
  }, [trip?.id]);
  useEffect(() => { load(); }, [load, version]);

  const allocated = trip?.fuelAllocationLitres != null ? Number(trip.fuelAllocationLitres) : (trip?.route?.plannedFuelLitres != null ? Number(trip.route.plannedFuelLitres) : null);
  const allocationSource = trip?.fuelAllocationLitres != null ? 'trip allocation' : allocated != null ? 'planned on the route' : null;
  const fills = [...(fuel?.transactions || [])].sort((a, b) => new Date(b.filledAt) - new Date(a.filledAt));
  const issued = Number(fuel?.totalLitres || 0);
  const left = allocated != null ? allocated - issued : null;
  const pct = allocated ? Math.min(100, (issued / allocated) * 100) : 0;
  const costBy = fills.reduce((m, f) => ({ ...m, [f.currency || 'TZS']: (m[f.currency || 'TZS'] || 0) + Number(f.totalAmount || 0) }), {});
  const cost = Object.entries(costBy).filter(([, v]) => v > 0).map(([c, v]) => `${c} ${n(v)}`).join(' + ');
  const waiting = (fuel?.requests || []).filter((r) => REQUEST_LOOK[r.status]);
  // A planned stop counts as filled when a fill was recorded at that station or place.
  const same = (a, b) => Boolean(a && b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const filledAt = (p) => fills.filter((f) => same(f.stationName, pointPlace(p)) || same(f.stationName, p.locationName));
  const done = () => { load(); onChanged?.(); };

  return (
    <Card sx={{
      p: { xs: 1.75, md: 2.25 }, mb: 2, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
      boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 6px 18px rgba(16,24,40,.04)' : 'none'),
    }}
    >
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.75 }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#f59e0b', bgcolor: alpha('#f59e0b', 0.14) }}><GasIcon fontSize="small" /></Box>
        <Typography sx={{ fontWeight: 850, fontSize: 16, flex: 1 }}>Fuel</Typography>
        {canIssue && (
          <Button size="small" variant="contained" color="warning" disableElevation startIcon={<GasIcon />} onClick={() => (onIssue ? onIssue() : setIssuing({}))} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>
            Issue fuel
          </Button>
        )}
      </Stack>

      {!fuel ? <Skeleton variant="rounded" height={90} sx={{ borderRadius: '12px' }} /> : (
        <>
          <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" sx={{ mb: 1.25 }}>
            <Figure label="Allocated" value={allocated != null ? `${n(allocated)} L` : '—'} foot={allocationSource || 'no allocation set'} />
            <Figure label="Issued" value={`${n(issued, 1)} L`} foot={`${fills.length} fill${fills.length === 1 ? '' : 's'}`} />
            <Figure label={left != null && left < 0 ? 'Over the allocation' : 'Left to issue'} value={left != null ? `${n(Math.abs(left), 1)} L` : '—'} tone={left != null && left < 0 ? 'error' : undefined} foot={left != null && left < 0 ? 'more fuel than allocated' : null} />
            <Figure label="Fuel cost" value={cost || '—'} foot={issued > 0 && Object.keys(costBy).length === 1 ? `avg ${n(Object.values(costBy)[0] / issued, 2)} per L` : null} />
          </Stack>
          {allocated ? (
            <LinearProgress
              variant="determinate" value={pct} color={left != null && left < 0 ? 'error' : pct >= 90 ? 'warning' : 'primary'}
              sx={{ height: 8, borderRadius: '6px', mb: 2, bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}
            />
          ) : <Box sx={{ mb: 1.5 }} />}

          {points.length > 0 && (
            <Box sx={{ mb: 1.75 }}>
              <Typography variant="caption" color="text.secondary" fontWeight={800} display="block" sx={{ mb: 0.75 }}>Planned refuelling on the route</Typography>
              <Stack spacing={0.75}>
                {points.map((p) => {
                  const got = filledAt(p);
                  const gotLitres = got.reduce((x, f) => x + Number(f.litres || 0), 0);
                  return (
                    <Stack key={p.id} direction="row" spacing={1.25} alignItems="center" sx={{ p: 1, px: 1.25, borderRadius: '10px', border: '1px solid', borderColor: (t) => (got.length ? alpha(t.palette.success.main, 0.4) : t.palette.divider), bgcolor: (t) => (got.length ? alpha(t.palette.success.main, 0.05) : 'transparent') }}>
                      <Box sx={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 900, flexShrink: 0, color: got.length ? '#fff' : 'text.secondary', bgcolor: got.length ? 'success.main' : (t) => alpha(t.palette.text.primary, 0.07) }}>{p.sequence}</Box>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={800} noWrap>{pointPlace(p)}{p.stationName && p.locationName && p.locationName !== p.stationName ? ` · ${p.locationName}` : ''}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {[p.expectedLitres != null ? `${n(p.expectedLitres)} L planned` : null, p.pricePerLitre != null ? `${p.currency || 'TZS'} ${n(p.pricePerLitre, 2)}/L` : 'no price set', p.expectedLitres != null && p.pricePerLitre != null ? `≈ ${p.currency || 'TZS'} ${n(p.expectedLitres * p.pricePerLitre)}` : null].filter(Boolean).join(' · ')}
                        </Typography>
                      </Box>
                      {got.length > 0 && <Typography variant="caption" fontWeight={800} color="success.main" sx={{ whiteSpace: 'nowrap' }}>{n(gotLitres, 1)} L filled</Typography>}
                      {canIssue && (
                        <Button size="small" variant={got.length ? 'text' : 'outlined'} color="warning" onClick={() => setIssuing({ point: p })} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}>
                          {got.length ? 'Fill again' : 'Issue here'}
                        </Button>
                      )}
                    </Stack>
                  );
                })}
              </Stack>
            </Box>
          )}

          {waiting.length > 0 && (
            <Stack spacing={0.75} sx={{ mb: 1.75 }}>
              {waiting.map((r) => {
                const [label, tone] = REQUEST_LOOK[r.status];
                return (
                  <Stack key={r.id} direction="row" spacing={1.25} alignItems="center" sx={{ p: 1, px: 1.25, borderRadius: '10px', border: '1px solid', borderColor: (t) => alpha(t.palette[tone].main, 0.35), bgcolor: (t) => alpha(t.palette[tone].main, 0.06) }}>
                    <PendingIcon sx={{ color: `${tone}.main`, fontSize: 20 }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={800}>Fuel request · {n(r.approvedLitres ?? r.requestedLitres)} L{r.isEmergency ? ' · emergency' : ''}</Typography>
                      <Typography variant="caption" color="text.secondary">{label}{r.stationName ? ` · ${r.stationName}` : ''} · {when(r.createdAt)}</Typography>
                    </Box>
                    {canIssue && ['APPROVED', 'ISSUED'].includes(r.status) && (
                      <Button size="small" variant="contained" color="warning" disableElevation onClick={() => setIssuing({ request: r })} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}>
                        {r.status === 'ISSUED' ? 'Record fill' : 'Issue'}
                      </Button>
                    )}
                  </Stack>
                );
              })}
            </Stack>
          )}

          {!fills.length ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>No fuel issued on this trip yet.</Typography>
          ) : (
            <Stack spacing={0.75}>
              {fills.map((f) => (
                <Stack key={f.id} direction="row" spacing={1.25} alignItems="center" sx={{ p: 1, px: 1.25, borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}>
                  <Box sx={{ width: 32, height: 32, borderRadius: '9px', display: 'grid', placeItems: 'center', color: '#f59e0b', bgcolor: alpha('#f59e0b', 0.12), flexShrink: 0 }}><GasIcon sx={{ fontSize: 18 }} /></Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={800}>{n(f.litres, 1)} L{f.pricePerLitre ? ` × ${n(f.pricePerLitre, 2)}` : ''}</Typography>
                    <Stack direction="row" spacing={1.25} useFlexGap flexWrap="wrap" sx={{ color: 'text.secondary' }}>
                      <Typography variant="caption">{when(f.filledAt)}</Typography>
                      {f.stationName && <Stack direction="row" spacing={0.25} alignItems="center"><PlaceIcon sx={{ fontSize: 13 }} /><Typography variant="caption">{f.stationName}</Typography></Stack>}
                      {f.odometer != null && <Tooltip title="Odometer"><Stack direction="row" spacing={0.25} alignItems="center"><SpeedIcon sx={{ fontSize: 13 }} /><Typography variant="caption">{n(f.odometer)} km</Typography></Stack></Tooltip>}
                    </Stack>
                  </Box>
                  {f.totalAmount != null && <Typography sx={{ fontWeight: 850, fontSize: 13.5, whiteSpace: 'nowrap' }}>{f.currency || 'TZS'} {n(f.totalAmount)}</Typography>}
                </Stack>
              ))}
            </Stack>
          )}
        </>
      )}

      <IssueFuelDialog
        open={!!issuing}
        request={issuing?.request || null}
        trip={issuing?.request ? null : trip}
        routeId={trip?.routeId || null}
        presetPoint={issuing?.point || null}
        truckLabel={trip?.vehicle?.registrationNumber || ''}
        onClose={() => setIssuing(null)}
        onSaved={done}
      />
    </Card>
  );
}

/*
 * Dispatch readiness: "can this truck go?" before a trip is assigned.
 *
 * Pick a route and a truck (the hooked trailer and the assigned driver come
 * with it) and, optionally, the expected arrival. The same compliance gate as
 * trip assignment and departure runs as a preview: nothing is saved.
 *
 *   left    the journey: route, truck, what goes with it, expected arrival
 *   right   the verdict, the figures, what blocks it, then every document
 *           checked, grouped by truck, trailer and driver
 *
 * Posts /fleet/compliance/trip-gate/preview (via onRun).
 */
import { Box, Button, ButtonBase, CircularProgress, IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import CancelIcon from '@mui/icons-material/CancelRounded';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import GppGoodIcon from '@mui/icons-material/GppGoodOutlined';
import GppBadIcon from '@mui/icons-material/GppBadOutlined';
import RouteIcon from '@mui/icons-material/AltRouteOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import { PageTitle } from '../dashboard/FigureTile.jsx';
import { SearchableTruckSelect } from '../fleet/SearchableTruckSelect.jsx';

const GREEN = '#16a34a'; const RED = '#dc2626'; const AMBER = '#d97706'; const SLATE = '#64748b';
const card = { p: { xs: 2, md: 2.25 }, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' };
const OWNERS = [['VEHICLE', 'Truck', LocalShippingIcon], ['TRAILER', 'Trailer', RvHookupIcon], ['DRIVER', 'Driver', PersonIcon]];

/** OK, blocks the trip, or a warning (failing but not blocking). Exported for the tests. */
export function verdictOf(c) {
  if (c.status === 'OK') return 'OK';
  return c.blocksTrip ? 'BLOCKS' : 'WARNING';
}
const VERDICT = { OK: ['Valid', GREEN, CheckCircleIcon], BLOCKS: ['Blocks trip', RED, CancelIcon], WARNING: ['Warning', AMBER, WarningIcon] };

/** Figures for the result. Exported for the tests. */
export function resultFigures(result) {
  const checked = result?.checked || [];
  return {
    checked: checked.length,
    ok: checked.filter((c) => verdictOf(c) === 'OK').length,
    blocks: checked.filter((c) => verdictOf(c) === 'BLOCKS').length,
    warnings: checked.filter((c) => verdictOf(c) === 'WARNING').length,
  };
}

function Step({ n, title, hint, children }) {
  return (
    <Box sx={{ display: 'flex', gap: 1.5 }}>
      <Box sx={{ width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, mt: 0.25, fontSize: 13, fontWeight: 900, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>{n}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{title}</Typography>
        {hint && <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1 }}>{hint}</Typography>}
        {children}
      </Box>
    </Box>
  );
}

function GoesWith({ icon: Icon, label, value, empty }) {
  const has = Boolean(value);
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1.1, borderRadius: '12px', border: '1px solid', borderColor: 'divider', bgcolor: has ? 'background.paper' : (t) => alpha(t.palette.text.primary, 0.025), minWidth: 0 }}>
      <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: has ? 'primary.main' : 'text.disabled', bgcolor: (t) => alpha(has ? t.palette.primary.main : t.palette.text.primary, has ? 0.1 : 0.05) }}><Icon sx={{ fontSize: 18 }} /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{label}</Typography>
        <Typography sx={{ fontSize: 13.5, fontWeight: 800, color: has ? 'text.primary' : 'text.secondary' }} noWrap>{value || empty}</Typography>
      </Box>
    </Stack>
  );
}

function Figure({ label, value, color }) {
  return (
    <Box sx={{ p: 1.25, borderRadius: '14px', bgcolor: alpha(color, 0.07), border: '1px solid', borderColor: alpha(color, 0.18) }}>
      <Typography sx={{ fontSize: 24, fontWeight: 900, lineHeight: 1.1, color }}>{value}</Typography>
      <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>{label}</Typography>
    </Box>
  );
}

/**
 * @param routes / trucks        the lists to pick from
 * @param sim / setSim           { routeId, vehicleId, trailerId, driverId, expectedArrival }
 * @param onSelectTruck          (vehicleId) → also fills trailer and driver
 * @param trailer / driver       what goes with the chosen truck, or null
 * @param truckSecondary / truckSearch   extra text and search fields for the truck picker
 * @param RouteSelect            the searchable route picker
 */
export default function DispatchReadiness({
  routes, trucks, sim, setSim, onSelectTruck, trailer: pickedTrailer, driver: pickedDriver, result, busy, onRun, onRefresh, refreshing,
  truckSecondary, truckSearch, RouteSelect, pretty, fmtDate,
}) {
  const figures = resultFigures(result);
  // What the server actually checked wins over what the page guessed.
  const trailer = result?.assets?.trailer || pickedTrailer;
  const driver = result?.assets?.driver || pickedDriver;
  const truck = trucks.find((t) => t.id === sim.vehicleId) || null;
  const route = routes.find((r) => r.id === sim.routeId) || null;
  const assetName = { VEHICLE: truck?.registrationNumber, TRAILER: trailer?.registrationNumber, DRIVER: driver?.name };
  const ready = Boolean(sim.routeId && sim.vehicleId);
  const status = busy ? ['Checking…', '#2563eb'] : result ? (result.eligible ? ['Ready for dispatch', GREEN] : ['Would be blocked', RED]) : ['Ready to check', SLATE];

  return (
    <Box>
      <PageTitle icon={FactCheckIcon} title="Dispatch Readiness" lede="Check a route and truck with the same compliance rules used at trip assignment and departure. Nothing is saved.">
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, px: 1.25, height: 34, borderRadius: 99, fontSize: 12.5, fontWeight: 800, color: status[1], border: '1px solid', borderColor: alpha(status[1], 0.3), bgcolor: alpha(status[1], 0.07) }}>
          <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: status[1] }} />{status[0]}
        </Box>
        <Tooltip title="Refresh trucks and routes"><span><IconButton aria-label="Refresh dispatch readiness" onClick={onRefresh} disabled={refreshing} sx={{ width: 38, height: 38, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
      </PageTitle>

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 5fr) minmax(0, 7fr)' }, alignItems: 'start' }}>
        {/* ── The journey ── */}
        <Box sx={card}>
          <Typography sx={{ fontSize: 16, fontWeight: 900 }}>Journey</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 2 }}>Three steps. The trailer and driver come with the truck.</Typography>
          <Stack spacing={2.25}>
            <Step n={1} title="Route" hint="Local or transit: it decides which documents count.">
              <RouteSelect routes={routes} value={sim.routeId} onChange={(id) => setSim({ ...sim, routeId: id })} pretty={pretty} />
            </Step>
            <Step n={2} title="Truck" hint="Its hooked trailer and assigned driver are checked too.">
              <SearchableTruckSelect vehicles={trucks} value={sim.vehicleId} onChange={onSelectTruck} label="Truck" getSecondaryText={truckSecondary} searchFields={truckSearch} />
              {sim.vehicleId && (
                <Box sx={{ display: 'grid', gap: 1, mt: 1.25, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                  <GoesWith icon={RvHookupIcon} label="Trailer" value={trailer?.registrationNumber} empty="No trailer hooked" />
                  <GoesWith icon={PersonIcon} label="Driver" value={driver?.name} empty={result ? 'No driver assigned' : 'Found when you run the check'} />
                </Box>
              )}
            </Step>
            <Step n={3} title="Expected arrival" hint="Optional. Documents must stay valid until then.">
              <TextField fullWidth size="small" type="datetime-local" value={sim.expectedArrival} onChange={(e) => setSim({ ...sim, expectedArrival: e.target.value })} inputProps={{ 'aria-label': 'Expected arrival' }} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />
            </Step>
            <Button variant="contained" disableElevation size="large" startIcon={busy ? <CircularProgress size={18} color="inherit" /> : <FactCheckIcon />} onClick={onRun} disabled={busy || !ready}
              sx={{ borderRadius: '14px', textTransform: 'none', fontWeight: 850, py: 1.2 }}>
              {busy ? 'Checking…' : 'Run readiness check'}
            </Button>
            {!ready && <Typography sx={{ fontSize: 12, color: 'text.secondary', textAlign: 'center', mt: -1 }}>Pick a route and a truck to check.</Typography>}
          </Stack>
        </Box>

        {/* ── The result ── */}
        <Box sx={{ ...card, minHeight: 360 }}>
          {!result ? (
            <Stack alignItems="center" justifyContent="center" spacing={1.25} sx={{ minHeight: 320, textAlign: 'center', px: 2 }}>
              <Box sx={{ width: 72, height: 72, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}><GppGoodIcon sx={{ fontSize: 36 }} /></Box>
              <Typography sx={{ fontSize: 17, fontWeight: 900 }}>Will this truck pass at dispatch?</Typography>
              <Typography sx={{ fontSize: 13.5, color: 'text.secondary', maxWidth: 420 }}>Pick a route and a truck, then run the check. You will see whether it can go, what would stop it, and every document checked for the truck, trailer and driver.</Typography>
            </Stack>
          ) : (
            <Stack spacing={1.75}>
              {/* Verdict */}
              <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 1.75, borderRadius: '16px', bgcolor: alpha(result.eligible ? GREEN : RED, 0.08), border: '1px solid', borderColor: alpha(result.eligible ? GREEN : RED, 0.25) }}>
                <Box sx={{ width: 52, height: 52, borderRadius: '16px', display: 'grid', placeItems: 'center', flexShrink: 0, color: '#fff', bgcolor: result.eligible ? GREEN : RED }}>{result.eligible ? <GppGoodIcon sx={{ fontSize: 30 }} /> : <GppBadIcon sx={{ fontSize: 30 }} />}</Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 19, fontWeight: 900, color: result.eligible ? GREEN : RED }}>{result.eligible ? 'Ready for dispatch' : `Would be blocked · ${figures.blocks} issue${figures.blocks === 1 ? '' : 's'}`}</Typography>
                  <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap sx={{ mt: 0.25, color: 'text.secondary' }}>
                    {[[LocalShippingIcon, truck?.registrationNumber], [RouteIcon, route?.name || result.operationLabel], [EventIcon, sim.expectedArrival ? `Arrival ${fmtDate(sim.expectedArrival)}` : `Valid ${result.minimumValidityDays}+ days`]].filter(([, v]) => v).map(([Icon, v]) => (
                      <Stack key={v} direction="row" spacing={0.5} alignItems="center"><Icon sx={{ fontSize: 15 }} /><Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>{v}</Typography></Stack>
                    ))}
                  </Stack>
                </Box>
              </Stack>

              {/* Figures */}
              <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(4, minmax(0,1fr))' }}>
                <Figure label="Checked" value={figures.checked} color="#4f46e5" />
                <Figure label="Valid" value={figures.ok} color={GREEN} />
                <Figure label="Block the trip" value={figures.blocks} color={figures.blocks ? RED : SLATE} />
                <Figure label="Warnings" value={figures.warnings} color={figures.warnings ? AMBER : SLATE} />
              </Box>
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                {result.operationLabel} rules · documents must have at least {result.minimumValidityDays} days left{result.requireVerifiedDocuments ? ' · only verified documents count' : ''}.
              </Typography>

              {/* What stops it */}
              {!!result.blockers?.length && (
                <Box>
                  <Typography sx={{ fontSize: 14, fontWeight: 900, color: RED, mb: 0.75 }}>What stops it</Typography>
                  <Stack spacing={0.75}>
                    {result.blockers.map((b, i) => (
                      <Stack key={i} direction="row" spacing={1} alignItems="flex-start" sx={{ p: 1.1, borderRadius: '12px', bgcolor: alpha(RED, 0.06), borderLeft: `3px solid ${RED}` }}>
                        <CancelIcon sx={{ color: RED, fontSize: 18, mt: 0.2 }} />
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>{b.message}</Typography>
                          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{pretty(b.ownerType === 'VEHICLE' ? 'Truck' : b.ownerType)}{assetName[b.ownerType] ? ` ${assetName[b.ownerType]}` : ''} · {pretty(b.typeCode || b.kind)}</Typography>
                        </Box>
                      </Stack>
                    ))}
                  </Stack>
                </Box>
              )}

              {/* Every document, by truck / trailer / driver */}
              {OWNERS.map(([owner, label, Icon]) => {
                const rows = (result.checked || []).filter((c) => c.ownerType === owner);
                if (!rows.length) return null;
                const bad = rows.filter((c) => c.status !== 'OK').length;
                return (
                  <Box key={owner} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '16px', overflow: 'hidden' }}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1.5, py: 1, bgcolor: (t) => alpha(t.palette.text.primary, 0.025), borderBottom: '1px solid', borderColor: 'divider' }}>
                      <Icon sx={{ fontSize: 18, color: 'primary.main' }} />
                      <Typography sx={{ fontSize: 14, fontWeight: 900, flex: 1 }}>{label}{assetName[owner] ? ` · ${assetName[owner]}` : ''}</Typography>
                      <Typography sx={{ fontSize: 12, fontWeight: 800, color: bad ? RED : GREEN }}>{bad ? `${bad} of ${rows.length} not valid` : `All ${rows.length} valid`}</Typography>
                    </Stack>
                    {rows.map((c, i) => {
                      const v = verdictOf(c); const [text, colour, VIcon] = VERDICT[v];
                      return (
                        <Stack key={i} direction="row" spacing={1.25} alignItems="center" sx={{ px: 1.5, py: 1, borderTop: i ? '1px solid' : 'none', borderColor: 'divider' }}>
                          <VIcon sx={{ fontSize: 19, color: colour, flexShrink: 0 }} />
                          <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Typography sx={{ fontSize: 13.5, fontWeight: 800 }} noWrap>{pretty(c.typeCode || c.kind)}</Typography>
                            <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>
                              {c.expiryDate ? `Expires ${fmtDate(c.expiryDate)}` : 'No document on file'}
                              {c.daysLeft != null ? ` · ${c.daysLeft < 0 ? `${-c.daysLeft} days ago` : `${c.daysLeft} days left`}` : ''}
                              {c.verificationStatus ? ` · ${pretty(c.verificationStatus)}` : ''}
                              {v !== 'OK' && c.reason ? ` · ${c.reason}` : ''}
                            </Typography>
                          </Box>
                          <Box component="span" sx={{ px: 1, py: 0.3, borderRadius: 99, fontSize: 11.5, fontWeight: 850, color: colour, bgcolor: alpha(colour, 0.1), whiteSpace: 'nowrap' }}>{text}</Box>
                        </Stack>
                      );
                    })}
                  </Box>
                );
              })}
              {!driver && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>No driver is assigned to this truck, so no driver documents were checked.</Typography>}
              {!(result.checked || []).length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No required documents apply to this route and truck.</Typography>}
              <ButtonBase onClick={onRun} sx={{ alignSelf: 'flex-start', fontSize: 12.5, fontWeight: 800, color: 'primary.main', borderRadius: '8px', px: 0.5 }}>Run again</ButtonBase>
            </Stack>
          )}
        </Box>
      </Box>
    </Box>
  );
}

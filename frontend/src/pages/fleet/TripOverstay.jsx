/*
 * Trips & Cargo → Overstay: every active trip on a route with an overstay rule,
 * how many of its allowed days it has used, and the drivers' delay explanations
 * waiting for review. Performance shows routes and drivers over time.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Button, ButtonBase, IconButton, InputAdornment, LinearProgress, Skeleton, Stack, TextField,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import RateReviewIcon from '@mui/icons-material/RateReviewOutlined';
import TuneIcon from '@mui/icons-material/TuneRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import { api } from '../../api/client.js';
import { overstayMeta, overstayLine, delayReasonLabel } from '../../components/fleet/OverstayBadge.jsx';
import ReasonDialog from '../../components/common/ReasonDialog.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { TRACTOR_PICTURE, TRUCK_PICTURE } from '../../components/dashboard/TruckPicture.jsx';

const driverName = (d) => d?.displayName || d?.operationalName || d?.externalName || 'Unassigned';

/** The colour of each overstay status, shared by the tiles, the pills and the bars. */
export const OVERSTAY_COLOUR = {
  OVERSTAY: '#dc2626', CRITICAL_OVERSTAY: '#991b1b', WARNING: '#f59e0b', ON_TRACK: '#16a34a', NOT_STARTED: '#64748b',
};
const RISK_COLOUR = { HIGH: '#dc2626', MEDIUM: '#f59e0b', LOW: '#16a34a' };
const REVIEW_LOOK = { PENDING_REVIEW: ['Awaiting review', '#7c3aed'], ACCEPTED: ['Accepted', '#16a34a'], RETURNED: ['Returned', '#dc2626'] };

/** The tiles' filters: which trips each one shows. */
export const FILTERS = {
  ALL: () => true,
  OVERSTAY: (r) => ['OVERSTAY', 'CRITICAL_OVERSTAY'].includes(r.overstay?.status),
  WARNING: (r) => r.overstay?.status === 'WARNING',
  ON_TRACK: (r) => r.overstay?.status === 'ON_TRACK',
  REVIEW: (r) => r.overstay?.reviewStatus === 'PENDING_REVIEW',
};

/** How much of the allowed days a trip has used, 0–100 (over the limit stays at 100). */
export const daysUsed = (os) => (os?.overstayDays ? Math.min(100, Math.round(((os.daysElapsed || 0) / os.overstayDays) * 100)) : 0);



function CardTitle({ children, action }) {
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.25 }}>
      <Typography sx={{ fontWeight: 850, fontSize: 15 }}>{children}</Typography>
      {action}
    </Stack>
  );
}

const tableSx = {
  width: '100%', borderCollapse: 'collapse',
  '& th': { textAlign: 'left', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 1, py: 1.1, whiteSpace: 'nowrap', borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'divider', bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
  '& td': { px: 1, py: 1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), verticalAlign: 'middle', fontSize: 13.5 },
  '& th.num, & td.num': { textAlign: 'right' },
};

function Empty({ title, subtitle, action }) {
  return (
    <Stack alignItems="center" spacing={0.75} sx={{ py: 5, px: 2, textAlign: 'center', color: 'text.secondary' }}>
      <Box component="img" src={TRUCK_PICTURE} alt="" aria-hidden sx={{ width: 200, opacity: 0.5, mb: 0.5 }} />
      <Typography sx={{ fontWeight: 800, fontSize: 14.5, color: 'text.primary' }}>{title}</Typography>
      {subtitle && <Typography sx={{ fontSize: 13, maxWidth: 440 }}>{subtitle}</Typography>}
      {action}
    </Stack>
  );
}

export default function TripOverstay() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const canReview = can('fleet.trip.assign') || can('fleet.trip.manage') || can('fleet.route.overstay.manage');
  const [view, setView] = useState('active');
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [returning, setReturning] = useState(null); // trip pending a "return for clarification" note
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [active, stats] = await Promise.all([
        api.get('/fleet/overstay/active'),
        api.get('/fleet/overstay/analytics').catch(() => ({ data: { data: null } })),
      ]);
      setRows(active.data.data || []);
      setSummary(active.data.meta?.summary || {});
      setAnalytics(stats.data?.data || null);
    } catch (e) { setError(e.response?.data?.message || 'Could not load overstay data'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const review = async (trip, action, note) => {
    setBusyId(trip.id);
    try {
      await api.post(`/fleet/trips/${trip.id}/overstay-review`, { action, note }, { _silent: true });
      toast.success(action === 'ACCEPT' ? 'Explanation accepted' : 'Returned to driver');
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit review'); }
    finally { setBusyId(null); }
  };
  const confirmReturn = async (note) => { const t = returning; setReturning(null); if (t) await review(t, 'RETURN', note); };

  const counts = useMemo(() => ({
    total: rows.length,
    overstay: (summary.OVERSTAY || 0) + (summary.CRITICAL_OVERSTAY || 0),
    warning: summary.WARNING || 0,
    onTrack: summary.ON_TRACK || 0,
    review: rows.filter(FILTERS.REVIEW).length,
  }), [summary, rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(FILTERS[filter]).filter((r) => !q || [r.number, r.routeName, r.vehicle?.registrationNumber, driverName(r.driver)].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [rows, filter, search]);

  const quiet = !loading && !error && counts.overstay === 0 && counts.warning === 0;
  const pick = (key) => () => { setView('active'); setFilter((f) => (f === key ? 'ALL' : key)); };

  return (
    <Box sx={pageSx}>
      <Deck label="Trip overstay">
        {/* ── Title ── */}
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><HourglassTopIcon /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>Trip Overstay</Typography>
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
                {quiet ? 'No active trip is over its route time or getting close.' : 'Every active trip against the days allowed on its route.'}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <ToggleButtonGroup
              size="small" exclusive value={view} onChange={(_e, v) => v && setView(v)} aria-label="View"
              sx={{ height: 38, bgcolor: 'background.paper', '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 750, px: 1.5, borderRadius: '12px' } }}
            >
              <ToggleButton value="active">Active trips</ToggleButton>
              <ToggleButton value="performance">Performance</ToggleButton>
            </ToggleButtonGroup>
            {!loading && !error && <StatusPill label={quiet ? 'All clear' : `${counts.overstay + counts.warning} need a look`} tone={quiet ? 'success' : counts.overstay ? 'error' : 'warning'} pulse={!quiet} />}
            <Tooltip title="Refresh"><span><IconButton aria-label="Refresh overstay" onClick={load} disabled={loading} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
            <Button variant="outlined" startIcon={<TuneIcon />} onClick={() => navigate('/fleet/routes')} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38 }}>Route rules</Button>
          </Stack>
        </Stack>

        {error && (
          <Glass sx={{ p: 2, mb: 1.75 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <Typography sx={{ fontWeight: 700 }}>{error}</Typography>
              <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700 }}>Try again</Button>
            </Stack>
          </Glass>
        )}

        {/* ── Figures: each narrows the list ── */}
        {loading && !rows.length ? (
          <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)', md: 'repeat(5, 1fr)' } }}>{[0, 1, 2, 3, 4].map((k) => <Skeleton key={k} variant="rounded" height={78} sx={{ borderRadius: '16px' }} />)}</Box>
        ) : (
          <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))', md: 'repeat(5, minmax(0, 1fr))' } }}>
            <FigureTile icon={HourglassTopIcon} color="#4f46e5" value={counts.total} label="Active trips" hint="Active trips on a route with an overstay rule" active={view === 'active' && filter === 'ALL'} onClick={pick('ALL')} />
            <FigureTile icon={ReportProblemIcon} color={OVERSTAY_COLOUR.OVERSTAY} value={counts.overstay} label="Overstay" hint="Past the days allowed on the route" active={filter === 'OVERSTAY'} onClick={pick('OVERSTAY')} />
            <FigureTile icon={WarningAmberIcon} color={OVERSTAY_COLOUR.WARNING} value={counts.warning} label="Approaching" hint="Close to the limit" active={filter === 'WARNING'} onClick={pick('WARNING')} />
            <FigureTile icon={CheckCircleIcon} color={OVERSTAY_COLOUR.ON_TRACK} value={counts.onTrack} label="On track" hint="Well within the limit" active={filter === 'ON_TRACK'} onClick={pick('ON_TRACK')} />
            <FigureTile icon={RateReviewIcon} color="#7c3aed" value={counts.review} label="Awaiting review" hint="Delay explanations from drivers to accept or return" active={filter === 'REVIEW'} onClick={pick('REVIEW')} />
          </Box>
        )}

        {view === 'active' ? (
          <Glass sx={{ overflow: 'hidden' }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ px: 2, pt: 1.75, pb: 1.5 }}>
              <Typography sx={{ fontWeight: 850, fontSize: 15 }}>
                {filter === 'ALL' ? 'Active trips' : { OVERSTAY: 'Over the limit', WARNING: 'Approaching the limit', ON_TRACK: 'On track', REVIEW: 'Explanations awaiting review' }[filter]}
                <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, fontSize: 13, ml: 0.75 }}>({shown.length})</Box>
              </Typography>
              <TextField
                size="small" placeholder="Search trip, route, truck or driver" value={search} onChange={(e) => setSearch(e.target.value)}
                sx={{ width: { xs: '100%', sm: 300 } }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }}
              />
            </Stack>
            {loading && !rows.length ? (
              <Box sx={{ px: 2, pb: 2 }}>{[0, 1, 2].map((k) => <Skeleton key={k} height={52} />)}</Box>
            ) : !rows.length ? (
              <Empty
                title="No active trips with an overstay rule"
                subtitle="Set the days allowed on a route, and every trip on it shows here with the days it has used."
                action={<Button variant="contained" disableElevation startIcon={<RouteIcon />} onClick={() => navigate('/fleet/routes')} sx={{ mt: 1, borderRadius: '10px', textTransform: 'none', fontWeight: 750 }}>Set days on a route</Button>}
              />
            ) : !shown.length ? (
              <Empty title="No trips match" subtitle="Clear the search or pick another figure above." action={<Button onClick={() => { setFilter('ALL'); setSearch(''); }} sx={{ textTransform: 'none', fontWeight: 750 }}>Show all trips</Button>} />
            ) : (
              <Box sx={{ overflowX: 'auto' }}>
                <Box component="table" sx={{ ...tableSx, minWidth: 980 }}>
                  <thead>
                    <tr><th>Truck</th><th>Route</th><th>Driver</th><th style={{ width: 210 }}>Days used</th><th>Status</th><th>Delay explanation</th><th aria-label="Actions" /></tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const os = r.overstay || {};
                      const meta = overstayMeta(os.status);
                      const colour = OVERSTAY_COLOUR[os.status] || OVERSTAY_COLOUR.NOT_STARTED;
                      const reviewLook = REVIEW_LOOK[os.reviewStatus];
                      const over = ['OVERSTAY', 'CRITICAL_OVERSTAY'].includes(os.status);
                      return (
                        <Box component="tr" key={r.id} sx={{ ...(over && { bgcolor: alpha(colour, 0.04) }), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) } }}>
                          <td>
                            <Stack direction="row" spacing={1} alignItems="center">
                              <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 36, height: 26, objectFit: 'contain', flexShrink: 0 }} />
                              <Box sx={{ minWidth: 0 }}>
                                <Typography sx={{ fontWeight: 850, fontSize: 14 }} noWrap>{r.vehicle?.registrationNumber || '—'}</Typography>
                                <Typography sx={{ fontSize: 12, color: 'primary.main', fontWeight: 700 }} noWrap>{r.number} <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}>· {pretty(r.status)}</Box></Typography>
                              </Box>
                            </Stack>
                          </td>
                          <td><Typography sx={{ fontSize: 13.5, maxWidth: 190 }} noWrap title={r.routeName}>{r.routeName || '—'}</Typography></td>
                          <td><Typography sx={{ fontSize: 13.5, maxWidth: 150 }} noWrap>{driverName(r.driver)}</Typography></td>
                          <td>
                            <Stack spacing={0.4}>
                              <Stack direction="row" justifyContent="space-between">
                                <Typography sx={{ fontSize: 12.5, fontWeight: 800 }}>{os.daysElapsed ?? 0} of {os.overstayDays ?? '—'} days</Typography>
                                {over && <Typography sx={{ fontSize: 12, fontWeight: 800, color: colour }}>+{os.daysOverstay}</Typography>}
                              </Stack>
                              <LinearProgress variant="determinate" value={daysUsed(os)} sx={{ height: 7, borderRadius: 99, bgcolor: alpha(colour, 0.14), '& .MuiLinearProgress-bar': { bgcolor: colour, borderRadius: 99 } }} />
                            </Stack>
                          </td>
                          <td><Tooltip title={overstayLine(os)}><span><SoftPill label={meta.label} color={colour} /></span></Tooltip></td>
                          <td style={{ maxWidth: 280 }}>
                            {os.explanation ? (
                              <Stack spacing={0.4} alignItems="flex-start">
                                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                                  <Box component="span" sx={{ px: 0.9, py: 0.2, borderRadius: '8px', fontSize: 11.5, fontWeight: 750, border: '1px solid', borderColor: 'divider' }}>{delayReasonLabel(os.reason)}</Box>
                                  {reviewLook && <SoftPill label={reviewLook[0]} color={reviewLook[1]} />}
                                </Stack>
                                <Typography sx={{ fontSize: 12.5, color: 'text.secondary', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} title={os.explanation}>{os.explanation}</Typography>
                              </Stack>
                            ) : <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{over ? 'Waiting for the driver' : '—'}</Typography>}
                            {/* What the TC recorded on their overstay register for this trip */}
                            {(r.records || []).slice(0, 1).map((rec) => (
                              <Tooltip key={rec.id} title={[rec.reason, rec.location].filter(Boolean).join(' · ')}>
                                <Box component="span" sx={{ mt: 0.5, display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 0.9, py: 0.25, borderRadius: '8px', fontSize: 11.5, fontWeight: 750, color: '#6d28d9', bgcolor: 'rgba(109,40,217,.08)' }}>
                                  TC recorded: {String(rec.category || 'OTHER').replace(/_/g, ' ').toLowerCase()}{(r.records || []).length > 1 ? ` +${r.records.length - 1}` : ''}
                                </Box>
                              </Tooltip>
                            ))}
                          </td>
                          <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                            <Stack direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center">
                              {canReview && os.reviewStatus === 'PENDING_REVIEW' && (
                                <>
                                  <Button size="small" variant="contained" disableElevation color="success" startIcon={<FactCheckIcon />} disabled={busyId === r.id} onClick={() => review(r, 'ACCEPT')} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Accept</Button>
                                  <Button size="small" variant="outlined" color="error" disabled={busyId === r.id} onClick={() => setReturning(r)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Return</Button>
                                </>
                              )}
                              <Tooltip title="Open trip"><IconButton size="small" aria-label={`Open ${r.number}`} onClick={() => navigate(`/fleet/trips/${r.id}/updates`)} sx={{ color: 'primary.main' }}><ArrowForwardIcon fontSize="small" /></IconButton></Tooltip>
                            </Stack>
                          </td>
                        </Box>
                      );
                    })}
                  </tbody>
                </Box>
              </Box>
            )}
          </Glass>
        ) : (
          <Performance analytics={analytics} loading={loading} />
        )}
      </Deck>

      <ReasonDialog
        open={!!returning}
        title="Return explanation for clarification"
        description={returning ? `Tell the driver of trip ${returning.number} what extra detail you need. They'll be notified and can resubmit.` : undefined}
        label="What should the driver clarify?"
        confirmLabel="Return to driver"
        confirmColor="warning"
        loading={busyId === returning?.id}
        onCancel={() => setReturning(null)}
        onConfirm={confirmReturn}
      />
    </Box>
  );
}

const pct = (v) => (v != null ? `${v}%` : '—');

function OnTimeBar({ value }) {
  const colour = value == null ? OVERSTAY_COLOUR.NOT_STARTED : value >= 80 ? OVERSTAY_COLOUR.ON_TRACK : value >= 50 ? OVERSTAY_COLOUR.WARNING : OVERSTAY_COLOUR.OVERSTAY;
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="flex-end" sx={{ minWidth: 110 }}>
      <LinearProgress variant="determinate" value={value || 0} sx={{ flex: 1, maxWidth: 70, height: 6, borderRadius: 99, bgcolor: alpha(colour, 0.14), '& .MuiLinearProgress-bar': { bgcolor: colour, borderRadius: 99 } }} />
      <Typography sx={{ fontSize: 12.5, fontWeight: 800, width: 38, textAlign: 'right' }}>{pct(value)}</Typography>
    </Stack>
  );
}

function Performance({ analytics, loading }) {
  if (loading && !analytics) return <Skeleton variant="rounded" height={260} sx={{ borderRadius: '22px' }} />;
  if (!analytics) return <Glass><Empty title="No performance yet" subtitle="Once trips finish on routes with overstay rules, routes and drivers are measured here." /></Glass>;
  const { overall = {}, mostDelayedRoutes = [], bestRoutes = [], riskDrivers = [] } = analytics;
  const none = <Typography sx={{ fontSize: 13, color: 'text.secondary', px: 2, pb: 2 }}>Nothing measured yet.</Typography>;
  return (
    <Stack spacing={1.75}>
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' } }}>
        <FigureTile icon={RouteIcon} color="#4f46e5" value={overall.trips || 0} label="Trips measured" />
        <FigureTile icon={CheckCircleIcon} color={OVERSTAY_COLOUR.ON_TRACK} value={overall.onTime || 0} label="On time" />
        <FigureTile icon={ReportProblemIcon} color={OVERSTAY_COLOUR.OVERSTAY} value={overall.overstay || 0} label="Overstayed" />
        <FigureTile icon={HourglassTopIcon} color="#0891b2" value={pct(overall.onTimePct)} label="On-time performance" />
      </Box>
      <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
        <Glass sx={{ overflow: 'hidden' }}>
          <Box sx={{ px: 2, pt: 1.75 }}><CardTitle>Most delayed routes</CardTitle></Box>
          {!mostDelayedRoutes.length ? none : (
            <Box component="table" sx={tableSx}>
              <thead><tr><th>Route</th><th className="num">Trips</th><th className="num">Overstay</th><th className="num">On time</th></tr></thead>
              <tbody>{mostDelayedRoutes.map((r) => <tr key={r.id}><td><Typography sx={{ fontSize: 13.5, fontWeight: 700 }} noWrap>{r.name}</Typography></td><td className="num">{r.trips}</td><td className="num" style={{ color: r.overstay ? OVERSTAY_COLOUR.OVERSTAY : undefined, fontWeight: 800 }}>{r.overstay}</td><td className="num"><OnTimeBar value={r.onTimePct} /></td></tr>)}</tbody>
            </Box>
          )}
        </Glass>
        <Glass sx={{ overflow: 'hidden' }}>
          <Box sx={{ px: 2, pt: 1.75 }}><CardTitle>Best performing routes</CardTitle></Box>
          {!bestRoutes.length ? none : (
            <Box component="table" sx={tableSx}>
              <thead><tr><th>Route</th><th className="num">Trips</th><th className="num">Avg days</th><th className="num">On time</th></tr></thead>
              <tbody>{bestRoutes.map((r) => <tr key={r.id}><td><Typography sx={{ fontSize: 13.5, fontWeight: 700 }} noWrap>{r.name}</Typography></td><td className="num">{r.trips}</td><td className="num">{r.avgDurationDays}</td><td className="num"><OnTimeBar value={r.onTimePct} /></td></tr>)}</tbody>
            </Box>
          )}
        </Glass>
      </Box>
      <Glass sx={{ overflow: 'hidden' }}>
        <Box sx={{ px: 2, pt: 1.75 }}><CardTitle>Driver overstay risk</CardTitle></Box>
        {!riskDrivers.length ? none : (
          <Box sx={{ overflowX: 'auto' }}>
            <Box component="table" sx={{ ...tableSx, minWidth: 640 }}>
              <thead><tr><th>Driver</th><th className="num">Trips</th><th className="num">Overstay</th><th className="num">Avg days over</th><th className="num">On time</th><th className="num">Risk</th></tr></thead>
              <tbody>{riskDrivers.map((d) => <tr key={d.id}><td><Typography sx={{ fontSize: 13.5, fontWeight: 700 }} noWrap>{d.name}</Typography></td><td className="num">{d.trips}</td><td className="num">{d.overstay}</td><td className="num">{d.avgOverstayDays}</td><td className="num"><OnTimeBar value={d.onTimePct} /></td><td className="num"><SoftPill label={pretty(d.risk)} color={RISK_COLOUR[d.risk] || OVERSTAY_COLOUR.NOT_STARTED} /></td></tr>)}</tbody>
            </Box>
          </Box>
        )}
      </Glass>
    </Stack>
  );
}

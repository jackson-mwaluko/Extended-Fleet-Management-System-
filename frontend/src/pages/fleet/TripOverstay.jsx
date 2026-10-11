import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Chip, CircularProgress, Grid, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, Typography, Button, Alert, Tabs, Tab, Tooltip, IconButton,
} from '@mui/material';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import OverstayBadge, { overstayMeta, overstayLine, delayReasonLabel } from '../../components/fleet/OverstayBadge.jsx';
import ReasonDialog from '../../components/common/ReasonDialog.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';

const driverName = (d) => d?.displayName || d?.operationalName || d?.externalName || 'Unassigned';
const riskColor = (r) => (r === 'HIGH' ? 'error' : r === 'MEDIUM' ? 'warning' : 'success');

export default function TripOverstay() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const canReview = can('fleet.trip.assign') || can('fleet.trip.manage') || can('fleet.route.overstay.manage');
  const [tab, setTab] = useState(0);
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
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
    overstay: summary.OVERSTAY || 0,
    warning: summary.WARNING || 0,
    onTrack: summary.ON_TRACK || 0,
    total: rows.length,
  }), [summary, rows]);

  const quiet = !loading && counts.overstay === 0 && counts.warning === 0;

  return (
    <Box sx={pageSx}>
      <Deck label="Trip overstay">
      <Hero
        compact
        kicker="Fleet"
        title="Trip overstay"
        lede={quiet ? 'No active trip is over its route time or getting close.' : 'Live overstay status of every active trip, from the days set on each route.'}
        status={<StatusPill label={quiet ? 'All clear' : 'Needs a look'} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh overstay"
        actions={<Button size="small" variant="outlined" onClick={() => navigate('/fleet/routes')} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}>Configure route rules</Button>}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
        <Stat icon={HourglassTopIcon} label="Active trips" value={counts.total} tone="info" />
        <Stat label="Overstay" value={counts.overstay} tone={counts.overstay ? 'error' : 'info'} />
        <Stat label="Approaching" value={counts.warning} tone={counts.warning ? 'warning' : 'info'} />
        <Stat label="On track" value={counts.onTrack} tone={counts.onTrack ? 'success' : 'info'} />
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="Active overstay" />
        <Tab label="Performance analytics" />
      </Tabs>

      {loading ? (
        <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>
      ) : tab === 0 ? (
        !rows.length ? (
          <Glass sx={{ py: 5, px: 3 }}><EmptyState icon={HourglassTopIcon} title="No active trips with an overstay rule"
            subtitle="Set overstay days on a route, then trips on that route will show their status here." /></Glass>
        ) : (
          <Card>
            <CardContent sx={{ p: 0 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Trip</TableCell>
                    <TableCell>Route</TableCell>
                    <TableCell>Truck</TableCell>
                    <TableCell>Driver</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Delay explanation</TableCell>
                    <TableCell align="right"> </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r) => {
                    const os = r.overstay;
                    return (
                      <TableRow hover key={r.id} sx={{ ...(os.status === 'OVERSTAY' && { bgcolor: (t) => `${t.palette.error.main}0d` }) }}>
                        <TableCell><Typography variant="body2" fontWeight={800}>{r.number}</Typography><Typography variant="caption" color="text.secondary">{pretty(r.status)}</Typography></TableCell>
                        <TableCell>{r.routeName}</TableCell>
                        <TableCell>{r.vehicle?.registrationNumber || '—'}</TableCell>
                        <TableCell>{driverName(r.driver)}</TableCell>
                        <TableCell>
                          <Stack spacing={0.3}>
                            <Chip size="small" color={overstayMeta(os.status).color} label={overstayMeta(os.status).label} sx={{ width: 'fit-content', fontWeight: 800 }} />
                            <Typography variant="caption" color="text.secondary">{overstayLine(os)}</Typography>
                          </Stack>
                        </TableCell>
                        <TableCell sx={{ maxWidth: 260 }}>
                          {os.explanation ? (
                            <Stack spacing={0.3}>
                              <Chip size="small" variant="outlined" label={delayReasonLabel(os.reason)} sx={{ width: 'fit-content' }} />
                              <Typography variant="caption">{os.explanation}</Typography>
                              {os.reviewStatus === 'PENDING_REVIEW' && <Chip size="small" color="warning" label="Awaiting review" sx={{ width: 'fit-content' }} />}
                              {os.reviewStatus === 'ACCEPTED' && <Chip size="small" color="success" label="Accepted" sx={{ width: 'fit-content' }} />}
                              {os.reviewStatus === 'RETURNED' && <Chip size="small" color="error" label="Returned" sx={{ width: 'fit-content' }} />}
                            </Stack>
                          ) : <Typography variant="caption" color="text.secondary">No explanation yet</Typography>}
                        </TableCell>
                        <TableCell align="right">
                          <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                            {canReview && os.reviewStatus === 'PENDING_REVIEW' && (
                              <>
                                <Tooltip title="Accept explanation"><span><IconButton size="small" color="success" disabled={busyId === r.id} onClick={() => review(r, 'ACCEPT')}><FactCheckIcon fontSize="small" /></IconButton></span></Tooltip>
                                <Button size="small" color="error" disabled={busyId === r.id} onClick={() => setReturning(r)}>Return</Button>
                              </>
                            )}
                            <Button size="small" onClick={() => navigate(`/fleet/trips/${r.id}/updates`)}>Open</Button>
                          </Stack>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )
      ) : (
        <AnalyticsTab analytics={analytics} />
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

function AnalyticsTab({ analytics }) {
  if (!analytics) return <Card><CardContent><EmptyState icon={HourglassTopIcon} title="No analytics yet" subtitle="Once trips run on routes with overstay rules, performance appears here." /></CardContent></Card>;
  const { overall, mostDelayedRoutes = [], bestRoutes = [], riskDrivers = [] } = analytics;
  return (
    <Stack spacing={2.5}>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5 }}>
        <Stat label="Trips measured" value={overall?.trips || 0} tone="info" />
        <Stat label="On-time" value={overall?.onTime || 0} tone={(overall?.onTime || 0) ? 'success' : 'info'} />
        <Stat label="Overstay" value={overall?.overstay || 0} tone={(overall?.overstay || 0) ? 'error' : 'info'} />
        <Stat label="On-time performance" value={overall?.onTimePct != null ? `${overall.onTimePct}%` : '—'} tone="info" />
      </Box>

      <Grid container spacing={2.5}>
        <Grid item xs={12} md={6}>
          <Card sx={{ height: '100%' }}><CardContent>
            <Typography variant="subtitle1" fontWeight={850} sx={{ mb: 1 }}>Most delayed routes</Typography>
            {!mostDelayedRoutes.length ? <Typography variant="body2" color="text.secondary">No data.</Typography> : (
              <Table size="small"><TableHead><TableRow><TableCell>Route</TableCell><TableCell align="right">Trips</TableCell><TableCell align="right">Overstay</TableCell><TableCell align="right">On-time</TableCell></TableRow></TableHead>
                <TableBody>{mostDelayedRoutes.map((r) => <TableRow key={r.id}><TableCell>{r.name}</TableCell><TableCell align="right">{r.trips}</TableCell><TableCell align="right">{r.overstay}</TableCell><TableCell align="right">{r.onTimePct != null ? `${r.onTimePct}%` : '—'}</TableCell></TableRow>)}</TableBody>
              </Table>
            )}
          </CardContent></Card>
        </Grid>
        <Grid item xs={12} md={6}>
          <Card sx={{ height: '100%' }}><CardContent>
            <Typography variant="subtitle1" fontWeight={850} sx={{ mb: 1 }}>Best performing routes</Typography>
            {!bestRoutes.length ? <Typography variant="body2" color="text.secondary">No data.</Typography> : (
              <Table size="small"><TableHead><TableRow><TableCell>Route</TableCell><TableCell align="right">Trips</TableCell><TableCell align="right">Avg days</TableCell><TableCell align="right">On-time</TableCell></TableRow></TableHead>
                <TableBody>{bestRoutes.map((r) => <TableRow key={r.id}><TableCell>{r.name}</TableCell><TableCell align="right">{r.trips}</TableCell><TableCell align="right">{r.avgDurationDays}</TableCell><TableCell align="right">{r.onTimePct != null ? `${r.onTimePct}%` : '—'}</TableCell></TableRow>)}</TableBody>
              </Table>
            )}
          </CardContent></Card>
        </Grid>
        <Grid item xs={12}>
          <Card><CardContent>
            <Typography variant="subtitle1" fontWeight={850} sx={{ mb: 1 }}>Driver overstay risk</Typography>
            {!riskDrivers.length ? <Typography variant="body2" color="text.secondary">No data.</Typography> : (
              <Table size="small"><TableHead><TableRow><TableCell>Driver</TableCell><TableCell align="right">Trips</TableCell><TableCell align="right">Overstay</TableCell><TableCell align="right">Avg overstay days</TableCell><TableCell align="right">On-time</TableCell><TableCell align="right">Risk</TableCell></TableRow></TableHead>
                <TableBody>{riskDrivers.map((d) => <TableRow key={d.id}><TableCell>{d.name}</TableCell><TableCell align="right">{d.trips}</TableCell><TableCell align="right">{d.overstay}</TableCell><TableCell align="right">{d.avgOverstayDays}</TableCell><TableCell align="right">{d.onTimePct != null ? `${d.onTimePct}%` : '—'}</TableCell><TableCell align="right"><Chip size="small" color={riskColor(d.risk)} label={d.risk} /></TableCell></TableRow>)}</TableBody>
              </Table>
            )}
          </CardContent></Card>
        </Grid>
      </Grid>
    </Stack>
  );
}

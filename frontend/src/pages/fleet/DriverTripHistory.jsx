import DriverWorkspaceSkeleton from './DriverWorkspaceSkeleton.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Card, CardContent, Chip, Collapse, Divider, Grid, IconButton, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/SearchOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { tripStatusColor } from './_shared.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { pageSx, PageHero, softCard } from './_ui.jsx';

const n = (value, decimals = 1) => Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: decimals });
const money = (value, currency = 'TZS') => `${currency} ${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const dt = (value, lang = 'en') => value ? new Date(value).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined) : '—';

function chipSx(color) {
  if (!color || color === 'default') return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), color: 'text.secondary' };
  return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[color].main, 0.15), color: `${color}.main` };
}

function Info({ label, value }) {
  return <Box><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={750}>{value || '—'}</Typography></Box>;
}

export default function DriverTripHistory() {
  const { lang, tStatus } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const [searchParams] = useSearchParams();
  const [trips, setTrips] = useState(null);
  const [vehicle, setVehicle] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [openId, setOpenId] = useState(searchParams.get('open') || '');
  const scrolledRef = useRef(false);

  useEffect(() => {
    api.get('/fleet/me/my-truck')
      .then(({ data }) => { setTrips(data.data?.tripHistory || []); setVehicle(data.data?.vehicle || null); })
      .catch((e) => setError(e.response?.data?.message || L('Could not load trip history')));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const wanted = searchParams.get('open');
    if (!wanted || !trips?.length || scrolledRef.current) return;
    if (!trips.some((t) => t.id === wanted)) return;
    scrolledRef.current = true;
    setOpenId(wanted);
    setTimeout(() => document.getElementById(`trip-${wanted}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
  }, [trips, searchParams]);

  const statuses = useMemo(() => ['ALL', ...new Set((trips || []).map((t) => t.status).filter(Boolean))], [trips]);
  const filtered = useMemo(() => (trips || []).filter((t) => {
    if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return [t.number, t.origin, t.destination, t.client?.name, t.cargoDescription].some((v) => String(v || '').toLowerCase().includes(q));
  }), [trips, query, statusFilter]);

  if (trips === null && !error) return <Box sx={pageSx}><DriverWorkspaceSkeleton label={L('Loading trip history')} /></Box>;

  return (
    <Box sx={pageSx}>
      <PageHero icon={HistoryIcon} title={L('Trip History')} subtitle={vehicle ? `${vehicle.registrationNumber} · ${L('Every completed safari for your assigned truck')}` : L('Every completed safari for your assigned truck')} />

      {error && <Alert severity="warning" sx={{ borderRadius: 3, mb: 2 }}>{error}</Alert>}

      {trips && (
        <Card sx={{ ...softCard, mb: 2 }}><CardContent sx={{ p: 1.6, '&:last-child': { pb: 1.6 } }}>
          <Grid container spacing={1.2} alignItems="center">
            <Grid item xs={12} sm={7}>
              <TextField
                fullWidth size="small" placeholder={L('Search trip number, route, client or cargo…')}
                value={query} onChange={(e) => setQuery(e.target.value)}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }}
              />
            </Grid>
            <Grid item xs={12} sm={5}>
              <Stack direction="row" spacing={.7} flexWrap="wrap" useFlexGap>
                {statuses.map((s) => (
                  <Chip key={s} clickable size="small" label={s === 'ALL' ? L('All') : tStatus(s)} color={statusFilter === s ? 'primary' : 'default'} variant={statusFilter === s ? 'filled' : 'outlined'} onClick={() => setStatusFilter(s)} sx={{ fontWeight: 700 }} />
                ))}
              </Stack>
            </Grid>
          </Grid>
        </CardContent></Card>
      )}

      {!trips ? null : !filtered.length ? (
        <EmptyState title={L('No completed trips')} subtitle={query || statusFilter !== 'ALL' ? L('Nothing matches this filter.') : L('Your assigned truck trip history will appear here.')} />
      ) : (
        <Stack spacing={1.2}>
          {filtered.map((t) => {
            const open = openId === t.id;
            const diff = t.loadedTonnes != null && t.offloadedTonnes != null ? Number(t.loadedTonnes) - Number(t.offloadedTonnes) : null;
            return (
              <Card key={t.id} id={`trip-${t.id}`} sx={{ ...softCard, scrollMarginTop: 88, borderColor: open ? (th) => alpha(th.palette.primary.main, 0.4) : undefined }}>
                <CardContent sx={{ p: 1.8, '&:last-child': { pb: 1.8 } }}>
                  <Stack
                    direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1.2}
                    sx={{ cursor: 'pointer' }} onClick={() => setOpenId(open ? '' : t.id)}
                  >
                    <Box minWidth={0}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <RouteIcon fontSize="small" color="primary" />
                        <Typography fontWeight={900}>{t.number}</Typography>
                        <Chip size="small" label={tStatus(t.status)} sx={chipSx(tripStatusColor(t.status))} />
                      </Stack>
                      <Typography variant="body2" color="text.secondary" sx={{ mt: .35 }}>{t.origin || '—'} → {t.destination || '—'}</Typography>
                      <Typography variant="caption" color="text.secondary">{t.route?.name || L('Custom route')} · {t.client?.name || L('Client not recorded')} · {t.cargoDescription || t.cargoCategory || L('Cargo not recorded')}</Typography>
                    </Box>
                    <Stack direction="row" spacing={2} alignItems="center">
                      <Grid container spacing={2} sx={{ maxWidth: { sm: 320 } }}>
                        <Grid item xs={4}>
                          <Typography variant="caption" color="text.secondary" display="block">{L('Loaded')}</Typography>
                          <Typography fontWeight={800}>{t.loadedTonnes ? `${n(t.loadedTonnes, 2)} t` : '—'}</Typography>
                        </Grid>
                        <Grid item xs={4}>
                          <Typography variant="caption" color="text.secondary" display="block">{L('Offloaded')}</Typography>
                          <Typography fontWeight={800}>{t.offloadedTonnes ? `${n(t.offloadedTonnes, 2)} t` : '—'}</Typography>
                        </Grid>
                        <Grid item xs={4}>
                          <Typography variant="caption" color="text.secondary" display="block">{L('Completed')}</Typography>
                          <Typography fontWeight={800}>{t.actualArrival ? new Date(t.actualArrival).toLocaleDateString(lang === 'sw' ? 'sw-TZ' : undefined) : '—'}</Typography>
                        </Grid>
                      </Grid>
                      <IconButton size="small" aria-label={open ? L('Collapse') : L('Expand')} sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: '150ms' }}>
                        <ExpandMoreIcon />
                      </IconButton>
                    </Stack>
                  </Stack>

                  <Collapse in={open}>
                    <Divider sx={{ my: 1.6, borderColor: (th) => alpha(th.palette.divider, 0.7) }} />
                    <Grid container spacing={1.6}>
                      <Grid item xs={6} sm={3}><Info label={L('Route distance')} value={t.standardDistanceKm ? `${n(t.standardDistanceKm)} km` : '—'} /></Grid>
                      <Grid item xs={6} sm={3}><Info label={L('Mileage allowance')} value={t.mileageAllowance ? money(t.mileageAllowance, t.currency) : '—'} /></Grid>
                      <Grid item xs={6} sm={3}><Info label={L('Tonnage difference')} value={diff != null ? `${n(diff, 2)} t` : '—'} /></Grid>
                      <Grid item xs={6} sm={3}><Info label={L('Priority')} value={t.priority} /></Grid>
                    </Grid>

                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 2, mb: 1 }}>
                      <LocalShippingIcon fontSize="small" color="action" />
                      <Typography variant="subtitle2" fontWeight={900}>{L('Journey milestones')}</Typography>
                    </Stack>
                    <Grid container spacing={1.6}>
                      <Grid item xs={6} sm={3}><Info label={L('Dispatch')} value={dt(t.actualDeparture, lang)} /></Grid>
                      <Grid item xs={6} sm={3}><Info label={L('Border arrival')} value={dt(t.borderArrivalAt, lang)} /></Grid>
                      <Grid item xs={6} sm={3}><Info label={L('Border exit')} value={dt(t.borderExitAt, lang)} /></Grid>
                      <Grid item xs={6} sm={3}><Info label={L('Offloading site')} value={dt(t.offloadingSiteArrivalAt, lang)} /></Grid>
                      <Grid item xs={6} sm={3}><Info label={L('Expected arrival')} value={dt(t.expectedArrival, lang)} /></Grid>
                      <Grid item xs={6} sm={3}><Info label={L('Completed')} value={dt(t.actualArrival, lang)} /></Grid>
                    </Grid>

                    {(t.loadedTonnes != null || t.offloadedTonnes != null) && (
                      <Box sx={{ mt: 2, p: 1.4, borderRadius: 3, bgcolor: (th) => alpha(th.palette.primary.main, 0.05), border: '1px solid', borderColor: (th) => alpha(th.palette.primary.main, 0.15) }}>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <PaidIcon fontSize="small" color="primary" />
                          <Typography variant="body2" fontWeight={800}>
                            {n(t.loadedTonnes, 2)} t {L('loaded')} → {t.offloadedTonnes != null ? `${n(t.offloadedTonnes, 2)} t ${L('offloaded')}` : L('offloaded tonnes not recorded')}
                            {diff != null && ` · ${L('difference')} ${n(diff, 2)} t`}
                          </Typography>
                        </Stack>
                      </Box>
                    )}
                  </Collapse>
                </CardContent>
              </Card>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}

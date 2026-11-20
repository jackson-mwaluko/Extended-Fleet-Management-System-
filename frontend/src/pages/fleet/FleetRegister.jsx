/*
 * Fleet Register: the Fleet Asset Officer's dashboard. Only for that duty
 * (fleet.register.view; Super Admin holds every permission).
 *
 *   top       trucks and trailers, each with its picture, total and status mix
 *   figures   added in 30 days and this month, new ones without compliance
 *             documents, trucks without a TC or driver
 *   chart     trucks and trailers added per week
 *   gallery   latest additions as cards: picture, plate, make, date added, who
 *             added it, its driver (avatar) or hooked truck, compliance
 *   actions   add a truck or trailer, or bulk-upload a spreadsheet of them
 *
 * Every new truck or trailer also notifies Compliance. Reads /fleet/register/summary.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, ButtonBase, InputAdornment, MenuItem, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ChartTooltip, Legend } from 'recharts';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import AddCircleIcon from '@mui/icons-material/AddCircleOutline';
import EventIcon from '@mui/icons-material/EventOutlined';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUserOutlined';
import PersonOffIcon from '@mui/icons-material/PersonOffOutlined';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import LockIcon from '@mui/icons-material/LockOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import FleetBulkImport from '../../components/fleet/FleetBulkImport.jsx';
import { FigureTile, PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { AssetPicture, DriverAvatar } from '../../components/fleet/AssetVisuals.jsx';
import ViewToggle, { useViewMode } from '../../components/common/ViewToggle.jsx';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';

const date = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const card = { borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' };
const TRAILER_COLOUR = '#0891b2';

/** Rows the filters keep. Exported for the tests. */
export function filterRecent(rows, { kind = 'ALL', search = '', compliance = 'ALL' } = {}) {
  const q = search.trim().toLowerCase().replace(/\s+/g, '');
  return rows.filter((r) => (kind === 'ALL' || r.kind === kind)
    && (compliance === 'ALL' || (compliance === 'MISSING' ? !r.complianceDocuments : r.complianceDocuments > 0))
    && (!q || [r.registrationNumber, r.description, r.chassisNumber, r.company, r.addedBy, r.coordinator, r.hookedTo, r.driver?.name].filter(Boolean).join(' ').toLowerCase().replace(/\s+/g, '').includes(q)));
}

/** The big trucks / trailers card: picture, total, status mix. */
function FleetCard({ kind, total, inactive, status, colour, onClick, active }) {
  const entries = Object.entries(status || {}).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = entries.reduce((n, [, v]) => n + v, 0) || 1;
  return (
    <ButtonBase onClick={onClick} sx={{ ...card, p: 2, display: 'grid', gridTemplateColumns: '150px minmax(0,1fr)', gap: 2, alignItems: 'center', textAlign: 'left', borderColor: active ? colour : 'divider', boxShadow: active ? `0 0 0 2px ${alpha(colour, 0.25)}` : card.boxShadow }}>
      <AssetPicture kind={kind} height={104} />
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 13, fontWeight: 800, color: 'text.secondary' }}>{kind === 'TRUCK' ? 'Total trucks' : 'Total trailers'}</Typography>
        <Typography sx={{ fontSize: 34, fontWeight: 900, lineHeight: 1.05, letterSpacing: '-0.03em', color: colour }}>{total ?? '—'}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mb: 1 }}>{inactive || 0} inactive not counted</Typography>
        <Box sx={{ display: 'flex', height: 7, borderRadius: 99, overflow: 'hidden', bgcolor: alpha(colour, 0.1) }}>
          {entries.map(([s, n], i) => <Box key={s} title={`${pretty(s)}: ${n}`} sx={{ width: `${(n / sum) * 100}%`, bgcolor: alpha(colour, 1 - i * 0.22) }} />)}
        </Box>
        <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
          {entries.map(([s, n], i) => (
            <Stack key={s} direction="row" spacing={0.5} alignItems="center"><Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: alpha(colour, 1 - i * 0.22) }} /><Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{pretty(s)} {n}</Typography></Stack>
          ))}
        </Stack>
      </Box>
    </ButtonBase>
  );
}

/** One added truck or trailer. */
function AdditionCard({ r, onOpen }) {
  const missing = !r.complianceDocuments;
  return (
    <ButtonBase onClick={onOpen} sx={{ ...card, p: 1.25, display: 'flex', flexDirection: 'column', alignItems: 'stretch', textAlign: 'left', opacity: r.isActive ? 1 : 0.6, transition: 'transform .15s, box-shadow .15s', '&:hover': { transform: 'translateY(-2px)', boxShadow: '0 20px 34px -26px rgba(15,23,42,.55)' } }}>
      <Box sx={{ position: 'relative' }}>
        <AssetPicture kind={r.kind} photoUrl={r.photoUrl} height={118} />
        <Box sx={{ position: 'absolute', left: 8, bottom: 8, px: 1, py: 0.25, borderRadius: '8px', bgcolor: 'rgba(15,23,42,.78)', color: '#fff', fontSize: 13, fontWeight: 900, letterSpacing: '.03em' }}>{r.registrationNumber}</Box>
        <Box sx={{ position: 'absolute', right: 8, top: 8, px: 0.9, py: 0.2, borderRadius: 99, fontSize: 11, fontWeight: 850, color: r.kind === 'TRUCK' ? 'primary.main' : TRAILER_COLOUR, bgcolor: 'background.paper' }}>{r.kind === 'TRUCK' ? 'Truck' : 'Trailer'}</Box>
      </Box>
      <Box sx={{ px: 0.5, pt: 1.1 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 850 }} noWrap>{r.description || 'No make / model yet'}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>Added {date(r.createdAt)}{r.addedBy ? ` · by ${r.addedBy}` : ''}</Typography>
      </Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 0.5, pt: 1, mt: 'auto' }}>
        {r.kind === 'TRUCK' ? (
          r.driver ? <><DriverAvatar photoUrl={r.driver.photoUrl} size={26} /><Typography sx={{ fontSize: 12, fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>{r.driver.name}</Typography></>
            : <Typography sx={{ fontSize: 12, color: 'warning.main', fontWeight: 700, flex: 1 }}>No driver yet</Typography>
        ) : (
          <><RvHookupIcon sx={{ fontSize: 18, color: TRAILER_COLOUR }} /><Typography sx={{ fontSize: 12, fontWeight: 700, flex: 1, minWidth: 0, color: r.hookedTo ? 'text.primary' : 'text.secondary' }} noWrap>{r.hookedTo ? `On ${r.hookedTo}` : 'Not hooked'}</Typography></>
        )}
        <Box component="span" sx={{ px: 0.9, py: 0.25, borderRadius: 99, fontSize: 11, fontWeight: 850, flexShrink: 0, color: missing ? '#b91c1c' : '#15803d', bgcolor: alpha(missing ? '#dc2626' : '#16a34a', 0.1) }}>{missing ? 'No documents' : `${r.complianceDocuments} docs`}</Box>
      </Stack>
    </ButtonBase>
  );
}

/** The same truck or trailer as one row, for the list view. */
const LIST_COLUMNS = '64px minmax(110px,.8fr) 80px minmax(140px,1.2fr) 120px minmax(120px,1fr) minmax(130px,1fr) 110px';
function AdditionRow({ r, onOpen }) {
  const missing = !r.complianceDocuments;
  return (
    <ButtonBase onClick={onOpen} sx={{ display: 'grid', gridTemplateColumns: { xs: '64px minmax(0,1fr) 100px', md: LIST_COLUMNS }, gap: 1.25, alignItems: 'center', px: 1.25, py: 0.9, textAlign: 'left', width: '100%', borderTop: '1px solid', borderColor: 'divider', opacity: r.isActive ? 1 : 0.6, '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) } }}>
      <AssetPicture kind={r.kind} photoUrl={r.photoUrl} height={38} sx={{ width: 64, borderRadius: '9px' }} />
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 900, letterSpacing: '.02em' }} noWrap>{r.registrationNumber}</Typography>
        <Typography sx={{ display: { md: 'none' }, fontSize: 11.5, color: 'text.secondary' }} noWrap>{r.kind === 'TRUCK' ? 'Truck' : 'Trailer'} · {date(r.createdAt)}</Typography>
      </Box>
      <Typography sx={{ display: { xs: 'none', md: 'block' }, fontSize: 12, fontWeight: 800, color: r.kind === 'TRUCK' ? 'primary.main' : TRAILER_COLOUR }}>{r.kind === 'TRUCK' ? 'Truck' : 'Trailer'}</Typography>
      <Typography sx={{ display: { xs: 'none', md: 'block' }, fontSize: 12.5 }} noWrap>{r.description || <Box component="span" sx={{ color: 'text.secondary' }}>No make / model yet</Box>}</Typography>
      <Typography sx={{ display: { xs: 'none', md: 'block' }, fontSize: 12.5 }} noWrap>{date(r.createdAt)}</Typography>
      <Typography sx={{ display: { xs: 'none', md: 'block' }, fontSize: 12.5, color: 'text.secondary' }} noWrap>{r.addedBy || '—'}</Typography>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ display: { xs: 'none', md: 'flex' }, minWidth: 0 }}>
        {r.kind === 'TRUCK' ? (
          r.driver ? <><DriverAvatar photoUrl={r.driver.photoUrl} size={24} /><Typography sx={{ fontSize: 12, fontWeight: 700, minWidth: 0 }} noWrap>{r.driver.name}</Typography></>
            : <Typography sx={{ fontSize: 12, color: 'warning.main', fontWeight: 700 }}>No driver yet</Typography>
        ) : <Typography sx={{ fontSize: 12, fontWeight: 700, color: r.hookedTo ? 'text.primary' : 'text.secondary' }} noWrap>{r.hookedTo ? `On ${r.hookedTo}` : 'Not hooked'}</Typography>}
      </Stack>
      <Box component="span" sx={{ justifySelf: 'start', px: 0.9, py: 0.25, borderRadius: 99, fontSize: 11, fontWeight: 850, whiteSpace: 'nowrap', color: missing ? '#b91c1c' : '#15803d', bgcolor: alpha(missing ? '#dc2626' : '#16a34a', 0.1) }}>{missing ? 'No documents' : `${r.complianceDocuments} docs`}</Box>
    </ButtonBase>
  );
}

export default function FleetRegister() {
  const navigate = useNavigate();
  const theme = useTheme();
  const { toast } = useToast();
  const { can, loading: permsLoading } = useFleetPermissions();
  const allowed = can('fleet.register.view');
  const [data, setData] = useState(null);
  const [days, setDays] = useState(90);
  const [kind, setKind] = useState('ALL');
  const [compliance, setCompliance] = useState('ALL');
  const [search, setSearch] = useState('');
  const [view, setView] = useViewMode('fleetRegister');

  const load = useCallback(async () => {
    try { const r = await api.get('/fleet/register/summary', { params: { days }, _silent: true }); setData(r.data.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load the Fleet Register'); setData((d) => d || { totals: {}, added: {}, gaps: {}, perWeek: [], recent: [] }); }
  }, [days, toast]);
  useEffect(() => { if (allowed) load(); }, [load, allowed]);

  const rows = useMemo(() => filterRecent(data?.recent || [], { kind, search, compliance }), [data, kind, search, compliance]);
  const canBulk = can('fleet.data.import') || can('fleet.asset.import');
  const t = data?.totals || {}; const a = data?.added || {}; const g = data?.gaps || {};
  const headBtn = { borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38, whiteSpace: 'nowrap' };

  if (!permsLoading && !allowed) {
    return (
      <Box sx={pageSx}>
        <Stack alignItems="center" spacing={1} sx={{ ...card, py: 6, textAlign: 'center' }}>
          <LockIcon sx={{ fontSize: 36, color: 'text.disabled' }} />
          <Typography sx={{ fontWeight: 900 }}>The Fleet Register is for Fleet Asset Officers</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Ask your administrator for the Fleet Asset Officer duty in Settings → Fleet Access.</Typography>
        </Stack>
      </Box>
    );
  }

  return (
    <Box sx={pageSx}>
      <PageTitle icon={Inventory2Icon} title="Fleet Register" lede="Every truck and trailer on the books, what was added and when, and what Compliance still needs.">
        <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} sx={{ ...headBtn, borderColor: 'divider', color: 'text.primary' }}>Refresh</Button>
        {canBulk && <FleetBulkImport buttonLabel="Bulk upload trucks" buttonSx={headBtn} title="Bulk upload trucks" description="Import trucks with duplicate protection across truck/trailer registration and chassis numbers." templateUrl="/fleet/import/vehicles/template" previewUrl="/fleet/import/vehicles/preview" importUrl="/fleet/import/vehicles" helpLines={['Registration and chassis numbers are normalized before duplicate checks.', 'Compliance is told about every new truck so they add its documents.']} onDone={load} />}
        {canBulk && <FleetBulkImport buttonLabel="Bulk upload trailers" buttonSx={headBtn} title="Bulk upload trailers" description="Import trailers using registration number as the primary key." templateUrl="/fleet/import/trailers/template" previewUrl="/fleet/import/trailers/preview" importUrl="/fleet/import/trailers" helpLines={['Re-importing the same registration updates it.', 'Compliance is told about every new trailer so they add its documents.']} onDone={load} />}
        {can('fleet.trailer.create') && <Button variant="outlined" startIcon={<AddIcon />} onClick={() => navigate('/fleet/trailers?new=1')} sx={{ ...headBtn, borderColor: 'divider', color: 'text.primary' }}>Add trailer</Button>}
        {can('fleet.vehicle.create') && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => navigate('/fleet/vehicles?new=1')} sx={{ ...headBtn, color: '#fff' }}>Add truck</Button>}
      </PageTitle>

      {/* ── Trucks and trailers, with their pictures ── */}
      <Box sx={{ display: 'grid', gap: 1.5, mb: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
        {!data ? [0, 1].map((k) => <Skeleton key={k} variant="rounded" height={136} sx={{ borderRadius: '20px' }} />) : <>
          <FleetCard kind="TRUCK" total={t.trucks} inactive={t.trucksInactive} status={t.truckStatus} colour={theme.palette.primary.main} active={kind === 'TRUCK'} onClick={() => setKind((k) => (k === 'TRUCK' ? 'ALL' : 'TRUCK'))} />
          <FleetCard kind="TRAILER" total={t.trailers} inactive={t.trailersInactive} status={t.trailerStatus} colour={TRAILER_COLOUR} active={kind === 'TRAILER'} onClick={() => setKind((k) => (k === 'TRAILER' ? 'ALL' : 'TRAILER'))} />
        </>}
      </Box>

      {/* ── Figures, one row ── */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 1.5, gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0,1fr))' } }}>
        <FigureTile icon={AddCircleIcon} color="#16a34a" value={data ? (a.trucks30 || 0) + (a.trailers30 || 0) : null} label="Added in 30 days" hint={data ? `${a.trucks30 || 0} trucks · ${a.trailers30 || 0} trailers` : undefined} />
        <FigureTile icon={EventIcon} color="#7c3aed" value={data ? (a.trucksMonth || 0) + (a.trailersMonth || 0) : null} label="Added this month" hint={data ? `${a.trucks7 || 0} trucks · ${a.trailers7 || 0} trailers this week` : undefined} />
        <FigureTile icon={VerifiedUserIcon} color="#dc2626" value={data ? g.withoutCompliance : null} label="No compliance documents" hint="New ones Compliance still has to fill" onClick={() => setCompliance((c) => (c === 'MISSING' ? 'ALL' : 'MISSING'))} active={compliance === 'MISSING'} />
        <FigureTile icon={PersonOffIcon} color="#d97706" value={data ? g.trucksNoTc : null} label="Trucks without a TC" hint={data ? `${g.trucksNoDriver || 0} without a driver · ${g.trailersUnhooked || 0} trailers unhooked` : undefined} />
      </Box>

      {/* ── Added per week ── */}
      <Box sx={{ ...card, p: 2, mb: 1.5 }}>
        <Typography sx={{ fontSize: 16, fontWeight: 900 }}>Added per week</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1 }}>Trucks and trailers added, last {days} days</Typography>
        {!data ? <Skeleton variant="rounded" height={200} /> : (
          <Box sx={{ height: 200 }}>
            <ResponsiveContainer>
              <BarChart data={data.perWeek} margin={{ left: -18, right: 6, top: 6 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.palette.divider} />
                <XAxis dataKey="weekStart" tickFormatter={(v) => new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <ChartTooltip labelFormatter={(v) => `Week of ${date(v)}`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="trucks" name="Trucks" fill={theme.palette.primary.main} radius={[6, 6, 0, 0]} />
                <Bar dataKey="trailers" name="Trailers" fill={TRAILER_COLOUR} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Box>
        )}
      </Box>

      {/* ── Latest additions, as cards ── */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ mb: 1.25 }}>
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 900 }}>Latest additions</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{data ? `${rows.length} of ${data.recent.length} added in the last ${days} days` : 'Loading…'}</Typography>
        </Box>
        <TextField size="small" placeholder="Search plate, make, driver, who added…" value={search} onChange={(e) => setSearch(e.target.value)} inputProps={{ 'aria-label': 'Search additions' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px', bgcolor: 'background.paper' } }} sx={{ minWidth: { md: 280 } }} />
        <TextField select size="small" label="Type" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 120 }}>
          <MenuItem value="ALL">All</MenuItem><MenuItem value="TRUCK">Trucks</MenuItem><MenuItem value="TRAILER">Trailers</MenuItem>
        </TextField>
        <TextField select size="small" label="Compliance" value={compliance} onChange={(e) => setCompliance(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="ALL">All</MenuItem><MenuItem value="MISSING">Documents missing</MenuItem><MenuItem value="HAS">Has documents</MenuItem>
        </TextField>
        <TextField select size="small" label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} sx={{ minWidth: 140 }}>
          {[[30, 'Last 30 days'], [90, 'Last 3 months'], [180, 'Last 6 months'], [365, 'Last 12 months']].map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
        </TextField>
        <ViewToggle value={view} onChange={setView} sx={{ alignSelf: { xs: 'flex-start', md: 'center' } }} />
      </Stack>
      {view === 'list' ? (
        <Box sx={{ ...card, overflow: 'hidden' }}>
          <Box sx={{ display: { xs: 'none', md: 'grid' }, gridTemplateColumns: LIST_COLUMNS, gap: 1.25, px: 1.25, py: 1, bgcolor: (th) => alpha(th.palette.text.primary, 0.03), '& > *': { fontSize: 11.5, fontWeight: 850, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '.04em' } }}>
            <span /><span>Plate</span><span>Type</span><span>Make / model</span><span>Added</span><span>Added by</span><span>Driver / truck</span><span>Compliance</span>
          </Box>
          {!data && [0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rectangular" height={56} sx={{ borderTop: '1px solid', borderColor: 'divider' }} />)}
          {rows.map((r) => <AdditionRow key={`${r.kind}-${r.id}`} r={r} onOpen={() => navigate(r.kind === 'TRUCK' ? `/fleet/vehicles/${r.id}/360` : `/fleet/trailers/${r.id}`)} />)}
        </Box>
      ) : (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
          {!data && [0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rounded" height={230} sx={{ borderRadius: '20px' }} />)}
          {rows.map((r) => <AdditionCard key={`${r.kind}-${r.id}`} r={r} onOpen={() => navigate(r.kind === 'TRUCK' ? `/fleet/vehicles/${r.id}/360` : `/fleet/trailers/${r.id}`)} />)}
        </Box>
      )}
      {data && !rows.length && <Typography sx={{ color: 'text.secondary', textAlign: 'center', py: 4 }}>Nothing added in this period matches.</Typography>}
    </Box>
  );
}

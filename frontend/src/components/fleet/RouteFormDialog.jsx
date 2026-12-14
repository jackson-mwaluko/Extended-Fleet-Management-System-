/*
 * Create / edit route — a sectioned, scrollable dialog: basics, the most
 * profitable path, border crossings, tolls & other charges, economics,
 * refuelling points and rest stops. Header and footer stay put; section
 * chips jump to a section instead of scrolling through everything.
 */
import { useRef, useState } from 'react';
import {
  Autocomplete, Box, Button, Chip, DialogContent, FormControlLabel, Grid, IconButton, InputAdornment, MenuItem, Stack, Switch, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { Dialog, DialogActions } from '../common/ModernDialog.jsx';
import { alpha, useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import CheckIcon from '@mui/icons-material/CheckRounded';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import StraightenIcon from '@mui/icons-material/StraightenOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import NotificationsIcon from '@mui/icons-material/NotificationsNoneOutlined';
import BorderIcon from '@mui/icons-material/FenceOutlined';
import PaidIcon from '@mui/icons-material/PaymentsOutlined';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import HotelIcon from '@mui/icons-material/HotelOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import TollIcon from '@mui/icons-material/TollOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import GlobeIcon from '@mui/icons-material/PublicOutlined';
import NotesIcon from '@mui/icons-material/DescriptionOutlined';
import ParkingIcon from '@mui/icons-material/LocalParkingOutlined';
import PlaceField from './PlaceField.jsx';
import { CHARGE_KINDS, EconomicsPanel, PathRecommendation, blankCharge } from './RouteEconomics.jsx';
import { HOWO_PICTURE } from '../dashboard/TruckPicture.jsx';
import StationPicker, { stationPrice } from './StationPicker.jsx';

export const blankPoint = () => ({ locationName: '', stationName: '', expectedLitres: '', distanceFromOriginKm: '', pricePerLitre: '', currency: 'TZS', region: '', country: '' });
const COUNTRIES = ['Tanzania (TZ)', 'Zambia (ZM)', 'DR Congo (CD)', 'Malawi (MW)', 'Kenya (KE)', 'Uganda (UG)', 'Rwanda (RW)', 'Burundi (BI)', 'Mozambique (MZ)', 'Zimbabwe (ZW)', 'South Africa (ZA)'];
const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
const fmtN = (v, d = 0) => (v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));
export const blankBorder = () => ({ borderIn: '', borderOut: '' });
export const blankStop = () => ({ locationName: '', type: 'OVERNIGHT', dayNumber: '', distanceFromOriginKm: '', country: '', notes: '' });
export const crosses = (op) => ['CROSS_BORDER', 'TRANSIT'].includes(op);
export const OPS = [
  ['LOCAL', 'Local / domestic'],
  ['CROSS_BORDER', 'Cross-border'],
  ['TRANSIT', 'Transit goods (C28 applies)'],
  ['CUSTOMS_CONTROL', 'Customs control — non-transit (C40 applies)'],
];
const BASES = [['PER_TRIP', 'Per trip'], ['PER_KM', 'Per km'], ['PER_TONNE', 'Per tonne'], ['PER_DAY', 'Per day'], ['PER_CROSSING', 'Per border crossing']];
const CHARGE_ICON = { WEIGHBRIDGE: ScaleIcon, TOLL: TollIcon, TOLL_GATE: TollIcon };

const field = { '& .MuiOutlinedInput-root': { borderRadius: '12px', bgcolor: 'background.paper' } };

function Num({ n, color }) {
  return (
    <Box sx={{ width: 30, height: 30, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 14, color, bgcolor: (t) => alpha(color || t.palette.primary.main, 0.14) }}>{n}</Box>
  );
}

/** A coloured section card with an icon tile, title, subtitle and an action. */
function Section({ id, sectionRef, icon: Icon, color, title, subtitle, action, children }) {
  return (
    <Box
      id={id}
      ref={sectionRef}
      sx={{
        scrollMarginTop: 12, mb: 2, p: { xs: 1.75, sm: 2.25 }, borderRadius: 4,
        bgcolor: (t) => alpha(color, t.palette.mode === 'light' ? 0.05 : 0.1),
        border: '1px solid', borderColor: (t) => alpha(color, t.palette.mode === 'light' ? 0.18 : 0.3),
      }}
    >
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: children ? 2 : 0 }}>
        <Box sx={{ width: 44, height: 44, flexShrink: 0, borderRadius: 3, display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.14) }}><Icon /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={850} sx={{ fontSize: 17 }}>{title}</Typography>
          {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
        </Box>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

function AddButton({ children, onClick, disabled }) {
  return (
    <Button size="small" variant="outlined" startIcon={<AddIcon />} onClick={onClick} disabled={disabled} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 700, whiteSpace: 'nowrap', bgcolor: 'background.paper' }}>
      {children}
    </Button>
  );
}

function Empty({ children }) {
  return <Typography variant="body2" color="text.secondary" sx={{ pl: { sm: 7 } }}>{children}</Typography>;
}

const iconAdorn = (Icon) => ({ startAdornment: <InputAdornment position="start"><Icon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> });

/** A country picked from the region's list, or typed. */
function CountryField({ value, onChange }) {
  return (
    <Autocomplete
      freeSolo options={COUNTRIES} value={value || ''} inputValue={value || ''}
      onInputChange={(_e, v) => onChange(v)} onChange={(_e, v) => onChange(v || '')}
      renderInput={(params) => (
        <TextField {...params} fullWidth label="Country" placeholder="e.g. Tanzania (TZ)"
          InputProps={{ ...params.InputProps, startAdornment: <><InputAdornment position="start"><GlobeIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment>{params.InputProps.startAdornment}</> }}
        />
      )}
    />
  );
}

export default function RouteFormDialog({ open, form, setForm, onClose, onSave, saving, onOpenRoute }) {
  const [eco, setEco] = useState(null);
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('sm'));
  const refs = { basics: useRef(null), path: useRef(null), borders: useRef(null), charges: useRef(null), economics: useRef(null), fuel: useRef(null), stops: useRef(null) };
  const C = {
    basics: theme.palette.primary.main,
    path: theme.palette.info.main,
    borders: theme.palette.warning.main,
    charges: theme.palette.secondary?.main || '#7c4dff',
    economics: theme.palette.success.main,
    fuel: '#16a34a',
    stops: '#2563eb',
  };
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const listSet = (key, i, k, v) => setForm((f) => ({ ...f, [key]: f[key].map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));
  const listDel = (key, i) => setForm((f) => ({ ...f, [key]: f[key].filter((_x, j) => j !== i) }));
  const listAdd = (key, item, extra = {}) => setForm((f) => ({ ...f, [key]: [...(f[key] || []), item], ...extra }));
  const crossing = crosses(form.complianceOperation) || form.isCrossBorder;
  // Every border post entered under Border Crossings, in crossing order, for border-fee charges.
  const borderPosts = (form.borders || []).flatMap((b, k) => [
    b.borderIn?.trim() && { post: b.borderIn.trim(), side: 'in', n: k + 1, other: b.borderOut?.trim() },
    b.borderOut?.trim() && { post: b.borderOut.trim(), side: 'out', n: k + 1, other: b.borderIn?.trim() },
  ].filter(Boolean)).filter((p, k, all) => all.findIndex((x) => x.post === p.post) === k);
  const points = (form.refuelPoints || []).filter((p, i) => i > 0 || p.locationName || p.stationName || p.expectedLitres || form.refuelPoints.length > 1);
  const jump = (k) => refs[k].current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const NAV = [['basics', 'Details'], ['path', 'Best path'], ['borders', `Borders${form.borders?.length ? ` (${form.borders.length})` : ''}`], ['charges', `Charges${form.charges?.length ? ` (${form.charges.length})` : ''}`], ['economics', 'Economics'], ['fuel', 'Refuelling'], ['stops', 'Rest stops']];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullScreen={mobile}
      maxWidth="lg"
      fullWidth
      scroll="paper"
      PaperProps={{ sx: { borderRadius: mobile ? 0 : 5, maxHeight: mobile ? '100%' : 'calc(100% - 48px)', bgcolor: (t) => (t.palette.mode === 'light' ? '#fbfaff' : 'background.paper'), backgroundImage: 'none' } }}
    >
      {/* Header: title, close, and the live origin → destination banner. */}
      <Box sx={{ px: { xs: 2, sm: 3.5 }, pt: { xs: 2, sm: 3 }, pb: 1.5, borderBottom: 1, borderColor: 'divider' }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', color: '#fff', background: `linear-gradient(135deg, ${theme.palette.primary.main}, ${alpha(theme.palette.primary.main, 0.6)})`, boxShadow: `0 8px 20px ${alpha(theme.palette.primary.main, 0.3)}` }}>
            <RouteIcon />
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 22, fontWeight: 850, lineHeight: 1.2 }}>{form.id ? 'Edit Route' : 'Create New Route'}</Typography>
            <Typography variant="body2" color="text.secondary">Define route details, crossings, charges, refuelling and rest stops.</Typography>
          </Box>
          <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
        </Stack>

        <Box sx={{
          mt: 2, position: 'relative', overflow: 'hidden', borderRadius: 4, minHeight: 84, display: 'flex', alignItems: 'center', px: { xs: 2, sm: 3 },
          background: (t) => `linear-gradient(100deg, ${alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.08 : 0.18)} 0%, ${alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.16 : 0.28)} 55%, ${alpha(t.palette.secondary?.main || t.palette.primary.main, 0.22)} 100%)`,
        }}
        >
          <Stack direction="row" spacing={{ xs: 1.5, sm: 3 }} alignItems="center" sx={{ position: 'relative', zIndex: 1, maxWidth: { sm: '62%' } }}>
            {[['Origin', form.origin], ['Destination', form.destination]].map(([label, value], i) => (
              <Stack key={label} direction="row" spacing={1.5} alignItems="center">
                {i === 1 && <ArrowIcon sx={{ color: 'text.secondary', mr: { sm: 1.5 } }} />}
                <Box sx={{ width: 40, height: 40, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'background.paper', color: 'primary.main', boxShadow: 1 }}><PlaceIcon /></Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="caption" color="text.secondary">{label}</Typography>
                  <Typography fontWeight={850} noWrap sx={{ fontSize: { xs: 15, sm: 18 }, maxWidth: { xs: 110, sm: 220 } }}>{value || '—'}</Typography>
                </Box>
              </Stack>
            ))}
            {form.distanceKm && <Chip size="small" label={`${Number(form.distanceKm).toLocaleString()} km`} sx={{ fontWeight: 800, bgcolor: 'background.paper', display: { xs: 'none', md: 'inline-flex' } }} />}
          </Stack>
          <Box component="img" src={HOWO_PICTURE} alt="" aria-hidden sx={{ position: 'absolute', right: { sm: 8, md: 32 }, bottom: -6, height: 92, display: { xs: 'none', sm: 'block' }, opacity: 0.95, pointerEvents: 'none' }} />
        </Box>

        <Stack direction="row" spacing={0.75} sx={{ mt: 1.5, overflowX: 'auto', pb: 0.5 }}>
          {NAV.map(([k, label]) => <Chip key={k} label={label} onClick={() => jump(k)} variant="outlined" sx={{ fontWeight: 700, borderColor: alpha(C[k], 0.4), color: C[k], flexShrink: 0 }} />)}
        </Stack>
      </Box>

      <DialogContent sx={{ px: { xs: 1.5, sm: 3.5 }, py: 2.5 }}>
        {/* Basics */}
        <Section id="route-basics" sectionRef={refs.basics} icon={LayersIcon} color={C.basics} title="Basic Route Details">
          <Grid container spacing={2} sx={field}>
            <Grid item xs={12}><TextField fullWidth label="Route name" placeholder="e.g. Dar – Tunduma" helperText="Leave empty to name it Origin → Destination" value={form.name} onChange={(e) => set({ name: e.target.value })} /></Grid>
            <Grid item xs={12} sm={6}><PlaceField label="Origin *" icon={PlaceIcon} placeholder="Select or type origin" value={form.origin} onChange={(v) => set({ origin: v })} helperText="Pick a place or type a new one" size="medium" /></Grid>
            <Grid item xs={12} sm={6}><PlaceField label="Destination *" icon={PlaceIcon} placeholder="Select or type destination" value={form.destination} onChange={(v) => set({ destination: v })} size="medium" /></Grid>
            <Grid item xs={6} md={2.4}><TextField fullWidth type="number" label="Distance (km)" placeholder="e.g. 1,250" value={form.distanceKm} onChange={(e) => set({ distanceKm: e.target.value })} InputProps={iconAdorn(StraightenIcon)} /></Grid>
            <Grid item xs={6} md={2.4}><TextField fullWidth type="number" label="Expected hours" placeholder="e.g. 48" value={form.expectedHours} onChange={(e) => set({ expectedHours: e.target.value })} InputProps={iconAdorn(ScheduleIcon)} /></Grid>
            <Grid item xs={6} md={2.4}><TextField fullWidth type="number" label="Overstay after (days)" placeholder="e.g. 2" value={form.overstayDays} onChange={(e) => set({ overstayDays: e.target.value })} InputProps={iconAdorn(EventIcon)} inputProps={{ min: 0, max: 365 }} /></Grid>
            <Grid item xs={6} md={2.4}><TextField fullWidth type="number" label="Warn after (days)" placeholder="e.g. 1" value={form.warningDays} onChange={(e) => set({ warningDays: e.target.value })} InputProps={iconAdorn(NotificationsIcon)} inputProps={{ min: 0, max: 365 }} /></Grid>
            <Grid item xs={12} md={2.4}>
              <TextField select fullWidth label="Compliance class" value={form.complianceOperation || (form.isCrossBorder ? 'CROSS_BORDER' : 'LOCAL')} onChange={(e) => setForm((f) => ({ ...f, complianceOperation: e.target.value, isCrossBorder: crosses(e.target.value), borders: crosses(e.target.value) && !(f.borders || []).length ? [blankBorder()] : f.borders }))}>
                {OPS.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={6} md={3}><TextField fullWidth type="number" label="Driver mileage (per km)" value={form.mileageRate ?? ''} onChange={(e) => set({ mileageRate: e.target.value })} /></Grid>
            <Grid item xs={6} md={3}><TextField fullWidth type="number" label="Route allowance (per trip)" value={form.allowanceRate ?? ''} onChange={(e) => set({ allowanceRate: e.target.value })} /></Grid>
          </Grid>
        </Section>

        {/* Best path between the two places */}
        <Box ref={refs.path} sx={{ scrollMarginTop: 12, mb: 2 }}>
          {form.origin && form.destination
            ? <PathRecommendation form={form} onOpenRoute={onOpenRoute} />
            : (
              <Section icon={InsightsIcon} color={C.path} title="Most Profitable Path" subtitle="Choose the origin and destination to compare every saved path between them." />
            )}
        </Box>

        {/* Border crossings */}
        <Section
          id="route-borders" sectionRef={refs.borders} icon={BorderIcon} color={C.borders} title="Border Crossings"
          subtitle={`Add all borders on this route in the order the truck will cross them.${crossing ? '' : ' Adding one makes this a cross-border route.'}`}
          action={<AddButton disabled={(form.borders || []).length >= 6} onClick={() => listAdd('borders', blankBorder(), crosses(form.complianceOperation) ? {} : { complianceOperation: 'CROSS_BORDER', isCrossBorder: true })}>Add Border Crossing</AddButton>}
        >
          {!(form.borders || []).length && <Empty>A local route has no border crossings.</Empty>}
          <Stack spacing={1.5}>
            {(form.borders || []).map((b, i) => (
              <Stack key={i} direction="row" spacing={1.5} alignItems="center" sx={field}>
                <Num n={i + 1} color={C.borders} />
                <TextField fullWidth label="Border in (post) *" placeholder="e.g. Tunduma (TZ)" value={b.borderIn} onChange={(e) => listSet('borders', i, 'borderIn', e.target.value)} />
                <ArrowIcon sx={{ color: 'text.secondary', display: { xs: 'none', sm: 'block' } }} />
                <TextField fullWidth label="Border out (post) *" placeholder="e.g. Nakonde (ZM)" value={b.borderOut} onChange={(e) => listSet('borders', i, 'borderOut', e.target.value)} />
                <IconButton aria-label={`Remove border ${i + 1}`} onClick={() => listDel('borders', i)}><DeleteIcon /></IconButton>
              </Stack>
            ))}
          </Stack>
        </Section>

        {/* Tolls, toll gates, weighbridges & other charges */}
        <Section
          id="route-charges" sectionRef={refs.charges} icon={PaidIcon} color={C.charges} title="Road Tolls, Toll Gates, Weighbridges & Other Charges"
          subtitle="Charges paid on this route (the system applies them to every trip automatically)."
          action={<AddButton onClick={() => listAdd('charges', blankCharge())}>Add Charge</AddButton>}
        >
          {!(form.charges || []).length && <Empty>No charges yet. Add each toll gate, weighbridge, border fee or other charge with its amount.</Empty>}
          <Stack spacing={1.5}>
            {(form.charges || []).map((c, i) => {
              const Icon = CHARGE_ICON[c.code] || PaidIcon;
              const place = c.location || c.label || '';
              const setPlace = (v) => setForm((f) => ({ ...f, charges: f.charges.map((x, j) => (j === i ? { ...x, location: v, label: v } : x)) }));
              const setType = (code) => setForm((f) => ({
                ...f,
                charges: f.charges.map((x, j) => {
                  if (j !== i) return x;
                  // A border fee is paid at one of the route's border posts: start with the first.
                  const first = code === 'BORDER_FEE' && !borderPosts.some((p) => p.post === (x.location || x.label)) ? borderPosts[0]?.post : null;
                  return first ? { ...x, code, location: first, label: first } : { ...x, code };
                }),
              }));
              const orphan = c.code === 'BORDER_FEE' && place && !borderPosts.some((p) => p.post === place);
              return (
                <Grid container spacing={1.5} key={c.id || i} alignItems="center" sx={field}>
                  <Grid item xs={12} sm={6} md={2.6}>
                    <TextField select fullWidth label="Type" value={c.code} onChange={(e) => setType(e.target.value)} InputProps={iconAdorn(Icon)}>
                      {CHARGE_KINDS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
                    </TextField>
                  </Grid>
                  <Grid item xs={12} sm={6} md={3.2}>
                    {c.code === 'BORDER_FEE' ? (
                      <TextField
                        select fullWidth label="Border post *" value={place} onChange={(e) => setPlace(e.target.value)}
                        disabled={!borderPosts.length && !place}
                        SelectProps={{ displayEmpty: true, renderValue: (v) => v || (borderPosts.length ? 'Choose a border post' : 'Add a border crossing first') }}
                        InputLabelProps={{ shrink: true }}
                        error={!!orphan}
                        helperText={orphan ? 'No longer among this route’s borders' : !borderPosts.length ? 'Border posts come from Border Crossings above' : undefined}
                        inputProps={{ 'aria-label': `Border post for charge ${i + 1}` }}
                      >
                        {borderPosts.map((p) => (
                          <MenuItem key={`${p.post}-${p.side}-${p.n}`} value={p.post}>
                            <Stack>
                              <Typography variant="body2" fontWeight={700}>{p.post}</Typography>
                              <Typography variant="caption" color="text.secondary">Crossing {p.n} · border {p.side}{p.other ? ` (${p.side === 'in' ? 'out' : 'in'}: ${p.other})` : ''}</Typography>
                            </Stack>
                          </MenuItem>
                        ))}
                        {orphan && <MenuItem value={place}>{place}</MenuItem>}
                      </TextField>
                    ) : (
                      <TextField fullWidth label="Name / place *" placeholder={c.code === 'WEIGHBRIDGE' ? 'e.g. Kisarawe Weighbridge' : 'e.g. Ruvu Toll Gate'} value={place} onChange={(e) => setPlace(e.target.value)} />
                    )}
                  </Grid>
                  <Grid item xs={5} md={2}><TextField fullWidth type="number" label="Amount *" placeholder="0.00" value={c.amount} onChange={(e) => listSet('charges', i, 'amount', e.target.value)} /></Grid>
                  <Grid item xs={3} md={1.4}><TextField select fullWidth label="Currency" value={c.currency || 'TZS'} onChange={(e) => listSet('charges', i, 'currency', e.target.value)}>{['TZS', 'USD', 'ZMW', 'KES', 'CDF'].map((x) => <MenuItem key={x} value={x}>{x}</MenuItem>)}</TextField></Grid>
                  <Grid item xs={4} md={2.2}><TextField select fullWidth label="Charged" value={c.basis} onChange={(e) => listSet('charges', i, 'basis', e.target.value)}>{BASES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}</TextField></Grid>
                  <Grid item xs={12} md={0.6} sx={{ textAlign: 'right' }}><IconButton aria-label={`Remove charge ${i + 1}`} onClick={() => listDel('charges', i)}><DeleteIcon /></IconButton></Grid>
                </Grid>
              );
            })}
          </Stack>
        </Section>

        {/* Live economics */}
        <Box ref={refs.economics} sx={{ scrollMarginTop: 12, mb: 2 }}>
          {form.distanceKm || form.origin
            ? <EconomicsPanel form={form} onData={setEco} />
            : <Section icon={InsightsIcon} color={C.economics} title="Route Economics" subtitle="Fuel, cost per km, predicted income and contribution appear once the distance is entered." />}
        </Box>

        {/* Refuelling points: total fuel first, then what each station supplies and costs */}
        {(() => {
          const rows = (form.refuelPoints || []).map((pt, i) => ({ pt, i })).filter(({ pt }) => points.includes(pt));
          const total = num(form.plannedFuelLitres);
          const suggested = eco?.fuel?.suggestedLitres ?? null;
          const placed = rows.reduce((t, { pt }) => t + (num(pt.expectedLitres) || 0), 0);
          const cost = rows.reduce((t, { pt }) => t + (num(pt.expectedLitres) || 0) * (num(pt.pricePerLitre) || 0), 0);
          const priced = rows.filter(({ pt }) => num(pt.expectedLitres) && num(pt.pricePerLitre));
          const pricedLitres = priced.reduce((t, { pt }) => t + num(pt.expectedLitres), 0);
          const avg = pricedLitres ? cost / pricedLitres : null;
          const rest = total ? Math.max(0, total - pricedLitres) : 0;
          const totalCost = cost + (avg ? rest * avg : 0);
          const ccy = priced[0]?.pt.currency || 'TZS';
          return (
            <Section
              id="route-fuel" sectionRef={refs.fuel} icon={GasIcon} color={C.fuel} title="Refuelling Points" subtitle="Set the total fuel for the route, then the stations, their litres and fuel price."
              action={<AddButton onClick={() => listAdd('refuelPoints', blankPoint())}>Add Refuelling Point</AddButton>}
            >
              {/* Total fuel for the route */}
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2, p: 1.5, borderRadius: 3, bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => alpha(C.fuel, 0.25) }}>
                <TextField
                  type="number" label="Total fuel for this route (L)" value={form.plannedFuelLitres ?? ''} onChange={(e) => set({ plannedFuelLitres: e.target.value })}
                  InputProps={iconAdorn(GasIcon)} sx={{ ...field, minWidth: 240 }}
                />
                {suggested != null && (
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography variant="body2" color="text.secondary">Suggested <b>{fmtN(suggested)} L</b> ({fmtN(form.distanceKm)} km × {eco.fuel.litresPer100Km ?? '—'} L/100km)</Typography>
                    {Number(form.plannedFuelLitres) !== suggested && <Button size="small" onClick={() => set({ plannedFuelLitres: String(suggested) })}>Use</Button>}
                  </Stack>
                )}
                <Box sx={{ flex: 1 }} />
                {total != null && (
                  <Chip
                    color={Math.abs(placed - total) < 1 ? 'success' : placed > total ? 'warning' : 'default'}
                    label={placed > total ? `${fmtN(placed - total)} L more than the total` : `${fmtN(placed)} of ${fmtN(total)} L placed at stations`}
                    sx={{ fontWeight: 700 }}
                  />
                )}
              </Stack>
              {!rows.length && <Empty>No refuelling points yet.</Empty>}
              <Stack spacing={1.5}>
                {rows.map(({ pt, i }, n) => {
                  const lineCost = (num(pt.expectedLitres) || 0) * (num(pt.pricePerLitre) || 0);
                  return (
                    <Stack key={pt.id || i} direction="row" spacing={1.5} alignItems="center">
                      <Num n={n + 1} color={C.fuel} />
                      <Grid container spacing={1.5} sx={field}>
                        <Grid item xs={12} sm={6} md={3}>
                          <StationPicker
                            size="medium" label="Fuel station *" placeholder="e.g. Lake Oil – Chalinze" value={pt.stationName || ''} stationId={pt.stationId || null}
                            onChange={(st, name) => setForm((f) => ({
                              ...f,
                              refuelPoints: f.refuelPoints.map((x, j) => {
                                if (j !== i) return x;
                                if (!st) return { ...x, stationId: null, stationName: name };
                                const price = stationPrice(st);
                                return {
                                  ...x, stationId: st.id, stationName: st.name,
                                  locationName: x.locationName || st.town || st.region || '', region: x.region || st.region || '', country: x.country || st.country || '',
                                  pricePerLitre: price ? String(price.pricePerLitre) : x.pricePerLitre, currency: price?.currency || st.currency || x.currency,
                                };
                              }),
                            }))}
                          />
                        </Grid>
                        <Grid item xs={12} sm={6} md={2}><TextField fullWidth label="Place" placeholder="e.g. Chalinze" value={pt.locationName} onChange={(e) => listSet('refuelPoints', i, 'locationName', e.target.value)} /></Grid>
                        <Grid item xs={4} md={1.5}><TextField fullWidth type="number" label="Litres" placeholder="e.g. 400" value={pt.expectedLitres ?? ''} onChange={(e) => listSet('refuelPoints', i, 'expectedLitres', e.target.value)} /></Grid>
                        <Grid item xs={4} md={1.5}><TextField fullWidth type="number" label="Distance (km)" placeholder="e.g. 120" value={pt.distanceFromOriginKm ?? ''} onChange={(e) => listSet('refuelPoints', i, 'distanceFromOriginKm', e.target.value)} /></Grid>
                        <Grid item xs={4} md={1.6}><TextField fullWidth type="number" label={`Price / L (${pt.currency || 'TZS'})`} placeholder="e.g. 3,200" value={pt.pricePerLitre ?? ''} onChange={(e) => listSet('refuelPoints', i, 'pricePerLitre', e.target.value)} /></Grid>
                        <Grid item xs={6} md={1.4}>
                          <TextField fullWidth label={`Cost (${pt.currency || 'TZS'})`} value={lineCost ? fmtN(lineCost) : '0.00'} InputProps={{ readOnly: true }} sx={{ '& .MuiOutlinedInput-root': { bgcolor: (t) => alpha(C.fuel, t.palette.mode === 'light' ? 0.06 : 0.12) }, '& input': { fontWeight: 800 } }} />
                        </Grid>
                        <Grid item xs={6} md={1}><TextField fullWidth label="Country" value={pt.country || ''} onChange={(e) => listSet('refuelPoints', i, 'country', e.target.value)} /></Grid>
                      </Grid>
                      <IconButton aria-label={`Remove refuelling point ${n + 1}`} onClick={() => (form.refuelPoints.length === 1 ? setForm((f) => ({ ...f, refuelPoints: [blankPoint()] })) : listDel('refuelPoints', i))}><DeleteIcon /></IconButton>
                    </Stack>
                  );
                })}
              </Stack>
              {(cost > 0 || total) && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="flex-end" sx={{ mt: 2, pt: 1.5, borderTop: '1px dashed', borderColor: (t) => alpha(C.fuel, 0.35) }}>
                  {avg != null && <Typography variant="body2" color="text.secondary">Average price <b>{fmtN(avg, 2)} {ccy}/L</b></Typography>}
                  {rest > 0 && avg != null && <Typography variant="body2" color="text.secondary">{fmtN(rest)} L not placed, costed at the average</Typography>}
                  <Typography variant="body2" fontWeight={850}>Fuel expense for the route: {totalCost ? `${fmtN(totalCost)} ${ccy}` : '—'}</Typography>
                </Stack>
              )}
            </Section>
          );
        })()}

        {/* Rest & parking stops */}
        <Section
          id="route-stops" sectionRef={refs.stops} icon={HotelIcon} color={C.stops} title="Rest & Parking Stops" subtitle="Approved places where drivers can rest, park or stay overnight."
          action={<AddButton onClick={() => listAdd('restStops', blankStop())}>Add Rest / Parking Stop</AddButton>}
        >
          {!(form.restStops || []).length && <Empty>No rest or parking stops yet.</Empty>}
          <Stack spacing={2}>
            {(form.restStops || []).map((s, i) => (
              <Stack key={i} direction="row" spacing={1.5} alignItems="flex-start">
                <Box sx={{ pt: 1.25 }}><Num n={i + 1} color={C.stops} /></Box>
                <Grid container spacing={1.5} sx={field}>
                  <Grid item xs={12} md={4}><TextField fullWidth required label="Location / stop" placeholder="e.g. Mbeya Truck Park" value={s.locationName} onChange={(e) => listSet('restStops', i, 'locationName', e.target.value)} InputProps={iconAdorn(ParkingIcon)} /></Grid>
                  <Grid item xs={6} md={3}>
                    <TextField select fullWidth label="Stop type" value={s.type} onChange={(e) => listSet('restStops', i, 'type', e.target.value)}>
                      <MenuItem value="REST">Rest stop</MenuItem><MenuItem value="PARKING">Parking</MenuItem><MenuItem value="OVERNIGHT">Overnight rest</MenuItem>
                    </TextField>
                  </Grid>
                  <Grid item xs={3} md={2.5}>
                    <TextField select fullWidth label="Journey day" value={s.dayNumber ?? ''} onChange={(e) => listSet('restStops', i, 'dayNumber', e.target.value)} InputProps={iconAdorn(EventIcon)} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
                      <MenuItem value="">—</MenuItem>
                      {Array.from({ length: 14 }, (_x, d) => <MenuItem key={d + 1} value={d + 1}>Day {d + 1}</MenuItem>)}
                    </TextField>
                  </Grid>
                  <Grid item xs={3} md={2.5}><TextField fullWidth type="number" label="Km from start" placeholder="e.g. 540" value={s.distanceFromOriginKm ?? ''} onChange={(e) => listSet('restStops', i, 'distanceFromOriginKm', e.target.value)} inputProps={{ min: 0 }} /></Grid>
                  <Grid item xs={12} md={4}><CountryField value={s.country} onChange={(v) => listSet('restStops', i, 'country', v)} /></Grid>
                  <Grid item xs={12} md={8}><TextField fullWidth label="Access, parking & rest instructions" placeholder="e.g. Secure parking, showers, accommodation available" value={s.notes || ''} onChange={(e) => listSet('restStops', i, 'notes', e.target.value)} InputProps={iconAdorn(NotesIcon)} /></Grid>
                </Grid>
                <IconButton aria-label="Remove rest stop" sx={{ mt: 0.75 }} onClick={() => listDel('restStops', i)}><DeleteIcon /></IconButton>
              </Stack>
            ))}
          </Stack>
        </Section>
      </DialogContent>

      <DialogActions sx={{ px: { xs: 2, sm: 3.5 }, py: 2, borderTop: 1, borderColor: 'divider', gap: 1, flexWrap: 'wrap' }}>
        <FormControlLabel
          control={<Switch checked={form.isActive !== false} onChange={(e) => set({ isActive: e.target.checked })} />}
          label={(
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Typography variant="body2" fontWeight={700}>Set as active route</Typography>
              <Tooltip title="Only active routes can be chosen for new trips and shipments."><InfoIcon fontSize="small" sx={{ color: 'text.secondary' }} /></Tooltip>
            </Stack>
          )}
        />
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} variant="outlined" sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 700, px: 3 }}>Cancel</Button>
        <Button onClick={onSave} variant="contained" disabled={saving} startIcon={<CheckIcon />} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800, px: 3 }}>
          {saving ? 'Saving…' : 'Save Route'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

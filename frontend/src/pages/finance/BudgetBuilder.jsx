/*
 * Budget Builder: calculate a draft from FleetOps data. Four steps:
 *   1 Baseline       what the last 12 months show, gaps, one-off months to exclude
 *   2 Routes & fuel  trips, tonnes, rates, km and litres per route; fuel price
 *   3 Other accounts last year's months ±%, by hand, or left out
 *   4 Scenarios      base / downside / upside, what changes, apply chosen accounts
 * The server recalculates everything when applying; nothing typed here is saved
 * until Apply. Ask AI (when the backend has a key) proposes driver changes the
 * user reviews before they reach the drivers.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, DialogContent, IconButton, MenuItem, Stack, Switch, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogTitle } from '../../components/common/ModernDialog.jsx';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { fmt } from './_ui.jsx';
import BudgetAiPanel from './BudgetAiPanel.jsx';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const METHOD_LABEL = { ROUTES: 'From routes', BASELINE: 'Last 12 months ±%', MANUAL: 'By hand', NONE: 'Leave out' };
const CONF = { HIGH: ['Good history', 'success'], MEDIUM: ['Some history', 'warning'], LOW: ['Too few trips', 'error'] };
const errText = (e, f) => e?.response?.data?.message || f;
const cellSx = { '& td, & th': { whiteSpace: 'nowrap', px: 1 } };
const numIn = (v) => String(v ?? '').replace(/[^\d.-]/g, '');

/** Set every month of an array to one value (pure). */
export const sameEveryMonth = (v) => Array(12).fill(Number(v) || 0);

function Num({ label, value, onChange, width = 92, ...rest }) {
  return <TextField size="small" value={value ?? ''} onChange={(e) => onChange(numIn(e.target.value))} inputProps={{ 'aria-label': label, inputMode: 'decimal', style: { textAlign: 'right', width, padding: '6px 8px' } }} {...rest} />;
}

function BaselineStep({ baseline, drivers, setDrivers }) {
  const excluded = new Map(drivers.exclusions.map((e) => [`${e.key}|${e.month}`, e]));
  const toggle = (key, month, label) => setDrivers((d) => {
    const id = `${key}|${month}`;
    const has = d.exclusions.some((e) => `${e.key}|${e.month}` === id);
    return { ...d, exclusions: has ? d.exclusions.filter((e) => `${e.key}|${e.month}` !== id) : [...d.exclusions, { key, month, reason: `One-off ${label.toLowerCase()} in ${MONTHS[month - 1]}` }] };
  });
  const from = new Date(baseline.window.from); const to = new Date(baseline.window.to);
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">{`Baseline: ${from.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })} – ${to.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}, in ${baseline.currency}. The journal is the target; trips, fuel and routes give the drivers.`}</Typography>
      {baseline.gaps.map((g, i) => <Alert key={`${g.code}${i}`} severity={['NO_ROUTES', 'NO_FUEL_PRICE', 'NO_RATE'].includes(g.code) ? 'warning' : 'info'}>{g.message}</Alert>)}
      <Box>
        <Typography fontWeight={800} sx={{ mb: 1 }}>Routes</Typography>
        <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '12px' }}>
          <Table size="small" sx={cellSx}>
            <TableHead><TableRow>{['Route', 'Trips', 'History', 'Per month', 'Tonnes/trip', 'Rate/t', 'Revenue/trip', 'Km/trip', 'L/km', 'Fuel/trip', 'Driver/trip'].map((h) => <TableCell key={h} align={h === 'Route' || h === 'History' ? 'left' : 'right'}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {baseline.routes.length === 0 && <TableRow><TableCell colSpan={11}><Typography variant="body2" color="text.secondary">No delivered trips on a saved route.</Typography></TableCell></TableRow>}
              {baseline.routes.map((r) => {
                const [t, c] = CONF[r.confidence];
                return (
                  <TableRow key={r.routeId}>
                    <TableCell><Typography variant="body2" fontWeight={700}>{r.label}</Typography></TableCell>
                    <TableCell align="right">{r.trips}</TableCell>
                    <TableCell><Chip size="small" label={t} color={c} variant="outlined" /></TableCell>
                    <TableCell align="right">{r.avgTripsPerMonth}</TableCell>
                    <TableCell align="right">{r.tonnesPerTrip || '—'}</TableCell>
                    <TableCell align="right">{r.ratePerTonne ? fmt(r.ratePerTonne) : '—'}</TableCell>
                    <TableCell align="right">{fmt(r.revenuePerTrip)}</TableCell>
                    <TableCell align="right">{fmt(r.kmPerTrip)}</TableCell>
                    <TableCell align="right"><Tooltip title={r.litresSource === 'FILLS' ? `From ${r.fuelTrips} trips' fuel fills` : r.litresSource === 'ROUTE_STANDARD' ? 'From the route standard (no fills)' : 'No data'}><span>{r.litresPerKm ?? '—'}</span></Tooltip></TableCell>
                    <TableCell align="right">{r.fuelCostPerTrip ? fmt(r.fuelCostPerTrip) : '—'}</TableCell>
                    <TableCell align="right">{fmt(r.driverPerTrip)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
        <Typography variant="caption" color="text.secondary">{`Fuel price: ${baseline.fuelPrice.price ? `${baseline.currency} ${fmt(baseline.fuelPrice.price)}/L` : 'none'}${baseline.fuelPrice.ageDays != null ? ` · latest fill ${baseline.fuelPrice.ageDays} days ago` : ''}${baseline.unroutedTrips ? ` · ${baseline.unroutedTrips} trip${baseline.unroutedTrips === 1 ? '' : 's'} without a saved route` : ''}`}</Typography>
      </Box>
      <Box>
        <Typography fontWeight={800} sx={{ mb: 0.5 }}>Accounts in the journal</Typography>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>Click a month to leave it out as a one-off; it is replaced by the account's typical month. Months flagged ⚑ look unusually large.</Typography>
        <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '12px' }}>
          <Table size="small" sx={cellSx}>
            <TableHead><TableRow><TableCell>Account</TableCell>{MONTHS.map((m) => <TableCell key={m} align="right">{m}</TableCell>)}<TableCell align="right">12 months</TableCell><TableCell align="right">Routes explain</TableCell></TableRow></TableHead>
            <TableBody>
              {baseline.accounts.map((a) => (
                <TableRow key={a.key}>
                  <TableCell><Typography variant="body2" fontWeight={700}>{a.label}</Typography><Typography variant="caption" color={a.monthsWithData < 6 && a.total ? 'warning.main' : 'text.secondary'}>{`${a.monthsWithData} of 12 months`}</Typography></TableCell>
                  {a.months.map((v, i) => {
                    const ex = excluded.has(`${a.key}|${i + 1}`);
                    const odd = a.unusual.includes(i + 1);
                    return (
                      <TableCell key={i} align="right" onClick={v ? () => toggle(a.key, i + 1, a.label) : undefined} aria-label={v ? `${ex ? 'Include' : 'Exclude'} ${a.label} ${MONTHS[i]}` : undefined} role={v ? 'button' : undefined}
                        sx={{ cursor: v ? 'pointer' : 'default', color: v ? 'text.primary' : 'text.disabled', textDecoration: ex ? 'line-through' : 'none', bgcolor: odd ? 'warning.light' : 'transparent', fontWeight: odd ? 800 : 400 }}>
                        {v ? `${odd ? '⚑ ' : ''}${fmt(v)}` : '·'}
                      </TableCell>
                    );
                  })}
                  <TableCell align="right"><Typography variant="body2" fontWeight={800}>{fmt(a.total)}</Typography></TableCell>
                  <TableCell align="right">{a.routeShare == null ? '' : `${a.routeShare}%`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Box>
    </Stack>
  );
}

function RoutesStep({ drivers, setDrivers, currency }) {
  const [open, setOpen] = useState(null);
  const setRoute = (i, k, v) => setDrivers((d) => ({ ...d, routes: d.routes.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }));
  const setFuel = (k, v) => setDrivers((d) => ({ ...d, fuel: { ...d.fuel, [k]: v } }));
  const setChange = (i, k, v) => setFuel('changes', drivers.fuel.changes.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  return (
    <Stack spacing={2.5}>
      <Box>
        <Typography fontWeight={800} sx={{ mb: 1 }}>Fuel price</Typography>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <Num label="Fuel price per litre" value={drivers.fuel.price} onChange={(v) => setFuel('price', v)} width={110} />
          <Typography variant="body2" color="text.secondary">{`${currency} per litre, from January`}</Typography>
          {drivers.fuel.changes.map((c, i) => (
            <Stack key={i} direction="row" spacing={0.5} alignItems="center">
              <TextField select size="small" value={c.fromMonth} onChange={(e) => setChange(i, 'fromMonth', Number(e.target.value))} inputProps={{ 'aria-label': `Change ${i + 1} month` }}>
                {MONTHS.map((m, j) => <MenuItem key={m} value={j + 1}>{`From ${m}`}</MenuItem>)}
              </TextField>
              <Num label={`Change ${i + 1} percent`} value={c.pct} onChange={(v) => setChange(i, 'pct', v)} width={60} />
              <Typography variant="body2">%</Typography>
              <IconButton size="small" aria-label={`Remove change ${i + 1}`} onClick={() => setFuel('changes', drivers.fuel.changes.filter((_, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton>
            </Stack>
          ))}
          <Button size="small" startIcon={<AddIcon />} onClick={() => setFuel('changes', [...drivers.fuel.changes, { fromMonth: 4, pct: 5 }])}>Price change</Button>
        </Stack>
      </Box>
      <Box>
        <Typography fontWeight={800} sx={{ mb: 0.5 }}>Routes</Typography>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>Revenue = trips × tonnes × rate per tonne (per-tonne work) or trips × revenue per trip. Fuel = trips × (loaded km × L/km + empty km × L/km) × fuel price.</Typography>
        <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '12px' }}>
          <Table size="small" sx={cellSx}>
            <TableHead><TableRow>{['Use', 'Route', 'Trips / month', 'Billed', 'Tonnes', 'Rate/t', 'Rev/trip', 'Km loaded', 'Km empty', 'L/km loaded', 'L/km empty', 'Driver', 'Border', 'Loading'].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {drivers.routes.length === 0 && <TableRow><TableCell colSpan={14}><Typography variant="body2" color="text.secondary">No routes to build from.</Typography></TableCell></TableRow>}
              {drivers.routes.map((r, i) => {
                const same = r.tripsPerMonth.every((x) => Number(x) === Number(r.tripsPerMonth[0]));
                return [
                  <TableRow key={r.routeId || i} sx={{ opacity: r.include ? 1 : 0.55 }}>
                    <TableCell><Switch size="small" checked={r.include} onChange={(e) => setRoute(i, 'include', e.target.checked)} inputProps={{ 'aria-label': `Use ${r.label}` }} /></TableCell>
                    <TableCell><Typography variant="body2" fontWeight={700}>{r.label}</Typography></TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        {same
                          ? <Num label={`${r.label} trips per month`} value={r.tripsPerMonth[0]} onChange={(v) => setRoute(i, 'tripsPerMonth', sameEveryMonth(v))} width={60} />
                          : <Typography variant="body2">{`${r.tripsPerMonth.reduce((s, x) => s + Number(x || 0), 0)} a year`}</Typography>}
                        <Button size="small" onClick={() => setOpen(open === i ? null : i)}>{open === i ? 'Done' : 'By month'}</Button>
                      </Stack>
                    </TableCell>
                    <TableCell>
                      <TextField select size="small" value={r.rateBasis} onChange={(e) => setRoute(i, 'rateBasis', e.target.value)} inputProps={{ 'aria-label': `${r.label} billed` }}>
                        <MenuItem value="PER_TON">Per tonne</MenuItem><MenuItem value="PER_TRIP">Per trip</MenuItem>
                      </TextField>
                    </TableCell>
                    <TableCell><Num label={`${r.label} tonnes per trip`} value={r.tonnesPerTrip} onChange={(v) => setRoute(i, 'tonnesPerTrip', v)} width={56} disabled={r.rateBasis !== 'PER_TON'} /></TableCell>
                    <TableCell><Num label={`${r.label} rate per tonne`} value={r.ratePerTonne} onChange={(v) => setRoute(i, 'ratePerTonne', v)} disabled={r.rateBasis !== 'PER_TON'} /></TableCell>
                    <TableCell><Num label={`${r.label} revenue per trip`} value={r.revenuePerTrip} onChange={(v) => setRoute(i, 'revenuePerTrip', v)} disabled={r.rateBasis === 'PER_TON'} width={104} /></TableCell>
                    <TableCell><Num label={`${r.label} loaded km`} value={r.loadedKm} onChange={(v) => setRoute(i, 'loadedKm', v)} width={64} /></TableCell>
                    <TableCell><Num label={`${r.label} empty km`} value={r.emptyKm} onChange={(v) => setRoute(i, 'emptyKm', v)} width={64} /></TableCell>
                    <TableCell><Num label={`${r.label} litres per km loaded`} value={r.litresPerKmLoaded} onChange={(v) => setRoute(i, 'litresPerKmLoaded', v)} width={56} /></TableCell>
                    <TableCell><Num label={`${r.label} litres per km empty`} value={r.litresPerKmEmpty} onChange={(v) => setRoute(i, 'litresPerKmEmpty', v)} width={56} /></TableCell>
                    <TableCell><Num label={`${r.label} driver cost per trip`} value={r.driverPerTrip} onChange={(v) => setRoute(i, 'driverPerTrip', v)} /></TableCell>
                    <TableCell><Num label={`${r.label} border cost per trip`} value={r.borderPerTrip} onChange={(v) => setRoute(i, 'borderPerTrip', v)} /></TableCell>
                    <TableCell><Num label={`${r.label} loading cost per trip`} value={r.loadingPerTrip} onChange={(v) => setRoute(i, 'loadingPerTrip', v)} /></TableCell>
                  </TableRow>,
                  open === i && (
                    <TableRow key={`${r.routeId || i}-months`}>
                      <TableCell colSpan={14}>
                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                          {MONTHS.map((m, j) => <Stack key={m} alignItems="center"><Typography variant="caption">{m}</Typography><Num label={`${r.label} trips ${m}`} value={r.tripsPerMonth[j]} onChange={(v) => setRoute(i, 'tripsPerMonth', r.tripsPerMonth.map((x, k) => (k === j ? v : x)))} width={52} /></Stack>)}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  ),
                ];
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Box>
    </Stack>
  );
}

function AccountsStep({ baseline, accounts, drivers, setDrivers }) {
  const [adding, setAdding] = useState('');
  const base = new Map(baseline.accounts.map((a) => [a.key, a]));
  const byKey = new Map(accounts.map((a) => [a.key, a]));
  const keys = Object.keys(drivers.accounts);
  const setAcc = (k, patch) => setDrivers((d) => ({ ...d, accounts: { ...d.accounts, [k]: { ...d.accounts[k], ...patch } }, manual: patch.method === 'MANUAL' && !d.manual[k] ? { ...d.manual, [k]: Array(12).fill(0) } : d.manual }));
  const setManual = (k, j, v) => setDrivers((d) => ({ ...d, manual: { ...d.manual, [k]: d.manual[k].map((x, i) => (i === j ? v : x)) } }));
  const free = accounts.filter((a) => !drivers.accounts[a.key]);
  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">Revenue, fuel, driver, border and loading can come from the routes. Everything else from the last 12 months (with a change), by hand, or left out.</Typography>
      <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '12px' }}>
        <Table size="small" sx={cellSx}>
          <TableHead><TableRow><TableCell>Account</TableCell><TableCell>Method</TableCell><TableCell align="right">Change %</TableCell><TableCell align="right">Last 12 months</TableCell><TableCell>By hand (each month)</TableCell></TableRow></TableHead>
          <TableBody>
            {keys.map((k) => {
              const a = drivers.accounts[k];
              const b = base.get(k);
              return (
                <TableRow key={k}>
                  <TableCell><Typography variant="body2" fontWeight={700}>{byKey.get(k)?.label || k}</Typography><Typography variant="caption" color="text.secondary">{byKey.get(k)?.type === 'INCOME' ? 'Income' : byKey.get(k)?.group}</Typography></TableCell>
                  <TableCell>
                    <TextField select size="small" value={a.method} onChange={(e) => setAcc(k, { method: e.target.value })} inputProps={{ 'aria-label': `${byKey.get(k)?.label || k} method` }} sx={{ minWidth: 170 }}>
                      {['ROUTES', 'BASELINE', 'MANUAL', 'NONE'].filter((m) => m !== 'ROUTES' || b?.routeModelled).map((m) => <MenuItem key={m} value={m}>{METHOD_LABEL[m]}</MenuItem>)}
                    </TextField>
                  </TableCell>
                  <TableCell align="right">{a.method === 'BASELINE' ? <Num label={`${byKey.get(k)?.label || k} change`} value={a.pct} onChange={(v) => setAcc(k, { pct: v })} width={56} /> : '—'}</TableCell>
                  <TableCell align="right">{b ? fmt(b.total) : '—'}</TableCell>
                  <TableCell>
                    {a.method === 'MANUAL' && (
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        {MONTHS.map((m, j) => <Num key={m} label={`${byKey.get(k)?.label || k} ${m}`} value={drivers.manual[k]?.[j]} onChange={(v) => setManual(k, j, v)} width={72} />)}
                      </Stack>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
      {free.length > 0 && (
        <Stack direction="row" spacing={1}>
          <TextField select size="small" label="Add account" value={adding} onChange={(e) => setAdding(e.target.value)} sx={{ minWidth: 280 }}>
            {free.map((a) => <MenuItem key={a.key} value={a.key}>{`${a.type === 'INCOME' ? 'Income' : 'Cost'} · ${a.label}`}</MenuItem>)}
          </TextField>
          <Button disabled={!adding} startIcon={<AddIcon />} onClick={() => { setDrivers((d) => ({ ...d, accounts: { ...d.accounts, [adding]: { method: 'MANUAL', pct: 0 } }, manual: { ...d.manual, [adding]: Array(12).fill(0) } })); setAdding(''); }}>Add</Button>
        </Stack>
      )}
    </Stack>
  );
}

function ScenarioStep({ calc, calcError, drivers, setDrivers, picked, setPicked, currency }) {
  const setScen = (s, k, v) => setDrivers((d) => ({ ...d, scenarios: { ...d.scenarios, [s]: { ...d.scenarios[s], [k]: v } } }));
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
        {['downside', 'upside'].map((s) => (
          <Stack key={s} direction="row" spacing={1} alignItems="center">
            <Typography fontWeight={800} sx={{ textTransform: 'capitalize', minWidth: 72 }}>{s}</Typography>
            {[['volumePct', 'Volume'], ['fuelPct', 'Fuel price'], ['ratePct', 'Rates']].map(([k, l]) => (
              <Stack key={k} direction="row" spacing={0.5} alignItems="center"><Typography variant="caption">{l}</Typography><Num label={`${s} ${l}`} value={drivers.scenarios[s][k]} onChange={(v) => setScen(s, k, v)} width={52} /><Typography variant="caption">%</Typography></Stack>
            ))}
          </Stack>
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary">Scenarios move route volumes, fuel price and rates. Accounts from last year or by hand stay the same in every scenario.</Typography>
      {calcError && <Alert severity="error">{calcError}</Alert>}
      {calc && (
        <>
          {calc.warnings.map((w) => <Alert key={w.key} severity="warning">{w.message}</Alert>)}
          <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '12px' }}>
            <Table size="small" sx={cellSx}>
              <TableHead><TableRow><TableCell>{`Net (${currency})`}</TableCell>{MONTHS.map((m) => <TableCell key={m} align="right">{m}</TableCell>)}<TableCell align="right">Year</TableCell></TableRow></TableHead>
              <TableBody>
                {['base', 'downside', 'upside'].map((s) => (
                  <TableRow key={s}>
                    <TableCell sx={{ textTransform: 'capitalize', fontWeight: 800 }}>{s}</TableCell>
                    {calc.scenarios[s].months.map((m) => <TableCell key={m.month} align="right" sx={{ color: m.net < 0 ? 'error.main' : 'text.primary' }}>{fmt(m.net)}</TableCell>)}
                    <TableCell align="right" sx={{ fontWeight: 800, color: calc.scenarios[s].total.net < 0 ? 'error.main' : 'text.primary' }}>{fmt(calc.scenarios[s].total.net)}</TableCell>
                  </TableRow>
                ))}
                <TableRow><TableCell>Trips</TableCell>{calc.trips.map((t, i) => <TableCell key={i} align="right">{t}</TableCell>)}<TableCell align="right">{Math.round(calc.trips.reduce((s, x) => s + x, 0) * 10) / 10}</TableCell></TableRow>
              </TableBody>
            </Table>
          </TableContainer>
          <Box>
            <Typography fontWeight={800} sx={{ mb: 0.5 }}>What changes in the draft</Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>Ticked accounts are replaced with the calculated months (each with a note on how it was worked out). Unticked accounts and accounts not listed keep what the draft has.</Typography>
            <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '12px' }}>
              <Table size="small" sx={cellSx}>
                <TableHead><TableRow><TableCell padding="checkbox" /><TableCell>Account</TableCell><TableCell>How</TableCell><TableCell align="right">In the draft</TableCell><TableCell align="right">Calculated</TableCell><TableCell align="right">Change</TableCell></TableRow></TableHead>
                <TableBody>
                  {calc.diff.map((d) => {
                    const row = calc.rows.find((r) => r.key === d.key);
                    return (
                      <TableRow key={d.key}>
                        <TableCell padding="checkbox"><Checkbox size="small" checked={picked.has(d.key)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(d.key); else n.delete(d.key); return n; })} inputProps={{ 'aria-label': `Apply ${d.label}` }} /></TableCell>
                        <TableCell><Typography variant="body2" fontWeight={700}>{d.label}</Typography></TableCell>
                        <TableCell><Tooltip title={row?.note || ''}><Typography variant="caption">{METHOD_LABEL[row?.method] || ''}</Typography></Tooltip></TableCell>
                        <TableCell align="right">{fmt(d.current)}</TableCell>
                        <TableCell align="right"><Typography variant="body2" fontWeight={800}>{fmt(d.proposed)}</Typography></TableCell>
                        <TableCell align="right" sx={{ color: d.change === 0 ? 'text.secondary' : 'text.primary' }}>{d.change === 0 ? '—' : `${d.change > 0 ? '+' : '−'}${fmt(Math.abs(d.change))}`}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </Box>
        </>
      )}
    </Stack>
  );
}

export default function BudgetBuilder({ open, onClose, budget, accounts, onApplied }) {
  const { toast } = useToast();
  const [step, setStep] = useState(0);
  const [start, setStart] = useState(null);
  const [drivers, setDrivers] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [calc, setCalc] = useState(null);
  const [calcError, setCalcError] = useState('');
  const [picked, setPicked] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const pickedFor = useRef(null);

  const load = async (refresh = false) => {
    setLoadError(''); setStart(null);
    try {
      const { data } = await api.get('/finance/budgets/builder/start', { params: { budgetId: budget.id, ...(refresh ? { refresh: '1' } : {}) } });
      setStart(data.data);
      setDrivers(data.data.drivers);
    } catch (e) { setLoadError(errText(e, 'Could not read the FleetOps data')); }
  };
  useEffect(() => { if (open && budget) { setStep(0); setCalc(null); pickedFor.current = null; load(); } }, [open, budget?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Recalculate on the server when on the last step, shortly after drivers change.
  const driversKey = useMemo(() => JSON.stringify(drivers), [drivers]);
  useEffect(() => {
    if (step !== 3 || !drivers) return undefined;
    const t = setTimeout(async () => {
      try {
        const { data } = await api.post('/finance/budgets/builder/calculate', { budgetId: budget.id, drivers });
        setCalc(data.data); setCalcError('');
        if (pickedFor.current == null) { setPicked(new Set(data.data.rows.map((r) => r.key))); pickedFor.current = true; }
      } catch (e) { setCalcError(errText(e, 'Could not calculate')); }
    }, 400);
    return () => clearTimeout(t);
  }, [step, driversKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(`/finance/budgets/${budget.id}/build`, { drivers, accounts: [...picked], baseUpdatedAt: budget.updatedAt });
      toast.success(`Applied ${data.data.applied.length} account${data.data.applied.length === 1 ? '' : 's'} to the draft`);
      onApplied();
    } catch (e) { toast.error(errText(e, 'Could not apply')); } finally { setBusy(false); }
  };

  const ready = start && drivers;
  return (
    <Dialog open={open} onClose={onClose} fullScreen>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6" fontWeight={850}>{`Build from FleetOps data · ${budget?.fiscalYear} v${budget?.version}`}</Typography>
          <Typography variant="caption" color="text.secondary">{start?.savedDrivers ? `Continuing from the drivers saved${start.builtAt ? ` on ${new Date(start.builtAt).toLocaleDateString()}` : ''}` : 'Starting from the last 12 months'}</Typography>
        </Box>
        {ready && start.aiEnabled && <Button size="small" variant="outlined" onClick={() => setAiOpen(true)}>Ask AI</Button>}
        {ready && <Button size="small" onClick={() => load(true)}>Re-read data</Button>}
        <IconButton aria-label="Close builder" onClick={onClose}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {loadError && <Alert severity="error">{loadError}</Alert>}
        {!ready && !loadError && <Typography color="text.secondary">Reading trips, fuel and the journal…</Typography>}
        {ready && (
          <>
            <Tabs value={step} onChange={(_, v) => setStep(v)} sx={{ mb: 2 }} variant="scrollable">
              <Tab label="1 · Baseline" /><Tab label="2 · Routes & fuel" /><Tab label="3 · Other accounts" /><Tab label="4 · Scenarios & apply" />
            </Tabs>
            {step === 0 && <BaselineStep baseline={start.baseline} drivers={drivers} setDrivers={setDrivers} />}
            {step === 1 && <RoutesStep drivers={drivers} setDrivers={setDrivers} currency={start.baseline.currency} />}
            {step === 2 && <AccountsStep baseline={start.baseline} accounts={accounts} drivers={drivers} setDrivers={setDrivers} />}
            {drivers.notes && <Alert severity="info" sx={{ mb: 2, whiteSpace: 'pre-line' }}>{`Note for the draft's assumptions: ${drivers.notes}`}</Alert>}
            {step === 3 && <ScenarioStep calc={calc} calcError={calcError} drivers={drivers} setDrivers={setDrivers} picked={picked} setPicked={setPicked} currency={start.baseline.currency} />}
            <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 3 }}>
              {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
              {step < 3 && <Button variant="contained" onClick={() => setStep(step + 1)}>Next</Button>}
              {step === 3 && <Button variant="contained" onClick={apply} disabled={busy || !calc || !picked.size}>{`Apply ${picked.size} account${picked.size === 1 ? '' : 's'} to the draft`}</Button>}
            </Stack>
          </>
        )}
      </DialogContent>
      {ready && (
        <BudgetAiPanel
          open={aiOpen} onClose={() => setAiOpen(false)} budgetId={budget.id} drivers={drivers} currency={start.baseline.currency}
          onUse={(next, n) => { setDrivers(next); setAiOpen(false); setStep(3); toast.success(`Added ${n} change${n === 1 ? '' : 's'} to the builder: check them, then apply`); }}
        />
      )}
    </Dialog>
  );
}

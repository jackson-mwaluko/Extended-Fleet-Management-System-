/*
 * Workshop → Reports: maintenance cost per truck and per km, downtime,
 * upcoming services, parts used, tyre life, stock value (low and slow-moving
 * lines), workshop fuel, and the maintenance budget against what was spent.
 * Each table downloads as CSV. The budget is set here by the Workshop Manager
 * or Finance (Setting workshop.budget.<company>).
 */
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, DialogContent, LinearProgress, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import TireIcon from '@mui/icons-material/TireRepairOutlined';
import FuelIcon from '@mui/icons-material/LocalGasStationOutlined';
import SavingsIcon from '@mui/icons-material/SavingsOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, PageTitle } from '../../components/dashboard/FigureTile.jsx';

const fmt = (v, d = 0) => (v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const btn = { textTransform: 'none', fontWeight: 800, borderRadius: '10px' };

/** Rows as CSV (exported for the tests). */
export function toCsv(columns, rows) {
  const cell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [columns.map((c) => cell(c.label)).join(','), ...rows.map((r) => columns.map((c) => cell(c.csv ? c.csv(r) : r[c.key])).join(','))].join('\n');
}
function download(name, columns, rows) {
  const url = URL.createObjectURL(new Blob([toCsv(columns, rows)], { type: 'text/csv' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

function Section({ icon: Icon, title, hint, columns, rows, file, empty = 'Nothing in this period.' }) {
  return (
    <Box sx={{ p: 2, borderRadius: '18px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }} component="section" aria-label={title}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <Icon sx={{ color: 'primary.main' }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 850, fontSize: 15 }}>{title}</Typography>
          {hint && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{hint}</Typography>}
        </Box>
        {rows.length > 0 && <Button size="small" startIcon={<DownloadIcon />} onClick={() => download(file, columns, rows)} sx={btn}>CSV</Button>}
      </Stack>
      {rows.length ? (
        <TableContainer sx={{ maxHeight: 360 }}>
          <Table size="small" stickyHeader>
            <TableHead><TableRow>{columns.map((c) => <TableCell key={c.label} align={c.num ? 'right' : 'left'} sx={{ fontWeight: 800, whiteSpace: 'nowrap' }}>{c.label}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={r.id || r.vehicleId || r.itemId || r.brand || r.month || i}>
                  {columns.map((c) => <TableCell key={c.label} align={c.num ? 'right' : 'left'} sx={{ whiteSpace: 'nowrap' }}>{c.render ? c.render(r) : c.num ? fmt(r[c.key], c.dp) : (r[c.key] ?? '—')}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : <Typography sx={{ fontSize: 13, color: 'text.secondary', py: 2 }}>{empty}</Typography>}
    </Box>
  );
}

function BudgetDialog({ current, months, currency, onClose, onSaved }) {
  const { toast } = useToast();
  const [f, setF] = useState({ monthly: current?.monthly ?? '', months: Object.fromEntries(months.map((m) => [m, current?.months?.[m] ?? ''])) });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/workshop/settings/budget', { currency: current?.currency || currency, monthly: f.monthly, months: { ...(current?.months || {}), ...f.months } }, { _silent: true });
      toast.success('Maintenance budget saved'); onSaved();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the budget'); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>Maintenance budget</DialogTitle>
      <DialogContent>
        <Stack spacing={1.25} sx={{ pt: 1 }}>
          <TextField size="small" type="number" label={`Every month (${currency})`} value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value })} helperText="Used for any month without its own figure" />
          {months.map((m) => (
            <TextField key={m} size="small" type="number" label={`${m} (optional)`} value={f.months[m]} onChange={(e) => setF({ ...f, months: { ...f.months, [m]: e.target.value } })} />
          ))}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy} onClick={save} sx={btn}>Save budget</Button>
      </DialogActions>
    </Dialog>
  );
}

export default function WorkshopReports() {
  const today = new Date();
  const [range, setRange] = useState({ from: iso(new Date(today.getFullYear(), today.getMonth() - 2, 1)), to: iso(today) });
  const { data, loading, error, refresh } = useApiData('/workshop/reports', { params: range });
  const budgetMeta = useApiData('/workshop/settings/budget');
  const [editBudget, setEditBudget] = useState(false);
  const d = data || null;
  const ccy = d?.currency || 'TZS';
  const months = useMemo(() => (d?.budget?.rows || []).map((r) => r.month), [d]);

  const s = d?.summary || {};
  const budgetTotal = d?.budget?.total;
  return (
    <Deck label="Workshop reports">
      <PageTitle icon={AssessmentIcon} title="Workshop Reports" lede="Maintenance cost, downtime, services, parts, tyres, stock and budget for a period.">
        <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
      </PageTitle>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading && !d && <Skeleton variant="rounded" height={120} sx={{ mb: 2 }} />}
      {d && (
        <>
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0,1fr))', lg: 'repeat(6, minmax(0,1fr))' }, mb: 2 }}>
            <FigureTile icon={PaidIcon} color="#4f46e5" value={`${ccy} ${fmt(s.totalCost)}`} label={`Maintenance cost · ${s.jobs} jobs`} />
            <FigureTile icon={RouteIcon} color="#0891b2" value={s.costPerKm == null ? '—' : `${ccy} ${fmt(s.costPerKm, 2)}`} label="Cost per km" hint="Trucks with odometer readings in the period" />
            <FigureTile icon={TimerIcon} color="#dc2626" value={fmt(s.downtimeDays, 1)} label="Truck-days in the workshop" />
            <FigureTile icon={EventIcon} color="#d97706" value={`${s.overdueServices} / ${s.dueSoonServices}`} label="Services overdue / due soon" />
            <FigureTile icon={Inventory2Icon} color="#16a34a" value={s.stockValue == null ? '—' : `${ccy} ${fmt(s.stockValue)}`} label="Stock value now" />
            <FigureTile icon={SavingsIcon} color="#7c3aed" value={budgetTotal?.usedPct == null ? '—' : `${budgetTotal.usedPct}%`} label="Budget used" />
          </Box>
          {Object.keys(d.otherCurrencies || {}).length > 0 && (
            <Alert severity="info" sx={{ mb: 2 }}>Job cards in other currencies are not added in: {Object.entries(d.otherCurrencies).map(([c, v]) => `${c} ${fmt(v)}`).join(', ')}.</Alert>
          )}
          {loading && <LinearProgress sx={{ mb: 1 }} />}
          <Stack spacing={2}>
            <Box sx={{ p: 2, borderRadius: '18px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }} component="section" aria-label="Budget vs actual">
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <SavingsIcon sx={{ color: 'primary.main' }} />
                <Typography sx={{ fontWeight: 850, fontSize: 15, flex: 1 }}>Budget vs actual</Typography>
                {budgetMeta.data?.canEdit && <Button size="small" variant="outlined" onClick={() => setEditBudget(true)} sx={btn}>{d.budget.setting ? 'Change budget' : 'Set a budget'}</Button>}
              </Stack>
              {!d.budget.setting && <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 1 }}>No maintenance budget is set yet. Actual cost is shown per month.</Typography>}
              <Table size="small">
                <TableHead><TableRow>{['Month', 'Budget', 'Actual', 'Variance', 'Used'].map((h, i) => <TableCell key={h} align={i ? 'right' : 'left'} sx={{ fontWeight: 800 }}>{h}</TableCell>)}</TableRow></TableHead>
                <TableBody>
                  {d.budget.rows.map((r) => (
                    <TableRow key={r.month}>
                      <TableCell>{r.month}</TableCell>
                      <TableCell align="right">{fmt(r.budget)}</TableCell>
                      <TableCell align="right">{fmt(r.actual)}</TableCell>
                      <TableCell align="right" sx={{ color: r.variance > 0 ? 'error.main' : 'success.main', fontWeight: 700 }}>{r.variance == null ? '—' : `${r.variance > 0 ? '+' : ''}${fmt(r.variance)}`}</TableCell>
                      <TableCell align="right">{r.usedPct == null ? '—' : `${r.usedPct}%`}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1 }}>Actual: job card costs plus workshop fuel, in {ccy}.</Typography>
            </Box>
            <Section icon={PaidIcon} title="Maintenance cost per truck" hint={d.basis} file="maintenance-cost-per-truck.csv" rows={d.costPerVehicle}
              columns={[
                { label: 'Truck', key: 'registrationNumber' }, { label: 'Jobs', key: 'jobs', num: true }, { label: 'Labour', key: 'labour', num: true },
                { label: 'Parts', key: 'parts', num: true }, { label: `Total (${ccy})`, key: 'total', num: true }, { label: 'km', key: 'km', num: true },
                { label: 'Cost per km', key: 'costPerKm', num: true, dp: 2 }, { label: 'Days down', key: 'downtimeDays', num: true, dp: 1 },
              ]} />
            <Section icon={TimerIcon} title="Downtime" file="workshop-downtime.csv" rows={d.downtime}
              columns={[{ label: 'Truck', key: 'registrationNumber' }, { label: 'Days in the workshop', key: 'days', num: true, dp: 1 }, { label: 'Job cards', key: 'jobs', num: true }]} />
            <Section icon={EventIcon} title="Upcoming services" hint="Overdue first, then due soon" file="upcoming-services.csv" rows={d.upcomingServices} empty="No services overdue or due soon."
              columns={[
                { label: 'Truck', key: 'registrationNumber' }, { label: 'Service', key: 'taskName' },
                { label: 'Status', key: 'status', render: (r) => (r.status === 'OVERDUE' ? 'Overdue' : 'Due soon'), csv: (r) => r.status },
                { label: 'Why', key: 'reasons', render: (r) => (r.reasons || []).join(' · ') || '—', csv: (r) => (r.reasons || []).join('; ') },
              ]} />
            <Section icon={Inventory2Icon} title="Spare parts used" hint="Issued from Stores, less returns" file="parts-used.csv" rows={d.partsUsed.byItem}
              columns={[{ label: 'Item', key: 'name' }, { label: 'SKU', key: 'sku' }, { label: 'Quantity', key: 'qty', num: true, dp: 3 }, { label: 'Unit', key: 'unit' }, { label: `Cost (${ccy})`, key: 'cost', num: true }]} />
            <Section icon={TireIcon} title="Tyre life by brand" hint="km each tyre ran, from its fit and removal history" file="tyre-life.csv" rows={d.tyreLife}
              columns={[{ label: 'Brand', key: 'brand' }, { label: 'Tyres', key: 'tyres', num: true }, { label: 'Scrapped', key: 'scrapped', num: true }, { label: 'Average km', key: 'avgKm', num: true }, { label: 'Cost per km', key: 'costPerKm', num: true, dp: 3 }]} />
            <Section icon={Inventory2Icon} title="Low stock" file="low-stock.csv" rows={d.stock?.low || []} empty="Nothing is below its reorder level."
              columns={[{ label: 'Item', key: 'name' }, { label: 'Free', key: 'free', num: true, dp: 3 }, { label: 'Reorder at', key: 'reorderLevel', num: true, dp: 3 }, { label: 'Unit', key: 'unit' }]} />
            <Section icon={Inventory2Icon} title="Slow-moving stock" hint="Not issued for 90 days or more" file="slow-moving-stock.csv" rows={d.stock?.slowMoving || []}
              columns={[{ label: 'Item', key: 'name' }, { label: 'On hand', key: 'quantity', num: true, dp: 3 }, { label: `Value (${ccy})`, key: 'value', num: true }, { label: 'Days idle', key: 'idleDays', num: true }]} />
            <Section icon={FuelIcon} title="Workshop fuel" hint="Road tests and engine runs on job cards, kept apart from trip fuel" file="workshop-fuel.csv" rows={d.workshopFuel}
              columns={[{ label: 'Truck', key: 'registrationNumber' }, { label: 'Litres', key: 'litres', num: true, dp: 2 }, { label: 'Cost', key: 'cost', num: true }]} />
          </Stack>
        </>
      )}
      {editBudget && d && (
        <BudgetDialog current={d.budget.setting} months={months} currency={ccy} onClose={() => setEditBudget(false)} onSaved={() => { setEditBudget(false); refresh(); budgetMeta.refresh?.(); }} />
      )}
    </Deck>
  );
}

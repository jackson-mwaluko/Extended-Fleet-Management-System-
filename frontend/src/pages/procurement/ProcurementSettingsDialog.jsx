/*
 * Stores & Procurement → Purchasing → Settings (Super Admin): the printed PO and
 * LPO (how long an LPO stays valid, and the conditions printed on both: the
 * standard wording or the company's own), the price tolerance on orders, and how
 * quotes are scored. API: PUT /stores/procurement/settings.
 */
import { useState } from 'react';
import { Alert, Box, Button, DialogContent, Divider, IconButton, InputAdornment, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { DialogActions } from '../../components/common/ModernDialog.jsx';
import SettingsIcon from '@mui/icons-material/TuneRounded';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { FormShell } from '../../components/common/FormShell.jsx';
import { TYPE } from '../../theme/typeScale.js';

export const MAX_CONDITIONS = 15;
const CRITERIA = [['price', 'Price'], ['quality', 'Quality'], ['delivery', 'Delivery time'], ['warranty', 'Warranty'], ['terms', 'Payment terms']];
// A unit after a number field, at the shared text size.
const unit = (t) => ({ endAdornment: <InputAdornment position="end"><Typography sx={{ fontSize: TYPE.body }} color="text.secondary">{t}</Typography></InputAdornment> });
const DEFAULT_WEIGHTS = { price: 50, quality: 20, delivery: 15, warranty: 10, terms: 5 };

/** What is wrong with the form, or '' (pure; the server checks the same). */
export function settingsError({ lpoValidDays, conditions, custom, priceTolerancePct, weights }) {
  const days = Number(lpoValidDays);
  if (!Number.isInteger(days) || days < 1 || days > 365) return 'An LPO is valid for 1 to 365 days';
  if (custom) {
    const list = conditions.map((c) => c.trim()).filter(Boolean);
    if (!list.length) return 'Add at least one condition, or use the standard wording';
    if (list.length > MAX_CONDITIONS) return `At most ${MAX_CONDITIONS} conditions`;
    if (list.some((c) => c.length > 400)) return 'Keep each condition under 400 characters';
  }
  const pct = Number(priceTolerancePct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return 'The price tolerance is 0 to 100%';
  const w = Object.values(weights).map(Number);
  if (w.some((v) => !Number.isFinite(v) || v < 0 || v > 100)) return 'Each scoring weight is 0 to 100';
  if (!w.some((v) => v > 0)) return 'Give at least one scoring criterion a weight';
  return '';
}

export default function ProcurementSettingsDialog({ settings = {}, standardConditions = [], onClose, onSaved }) {
  const { toast } = useToast();
  const [lpoValidDays, setDays] = useState(String(settings.lpoValidDays ?? 30));
  const [custom, setCustom] = useState(!!settings.poConditions?.length);
  const [conditions, setConditions] = useState(settings.poConditions?.length ? settings.poConditions : standardConditions);
  const [priceTolerancePct, setTolerance] = useState(String(settings.priceTolerancePct ?? 10));
  const [weights, setWeights] = useState({ ...DEFAULT_WEIGHTS, ...(settings.evaluationWeights || {}) });
  const [busy, setBusy] = useState(false);
  const form = { lpoValidDays, conditions, custom, priceTolerancePct, weights };
  const err = settingsError(form);
  const setRow = (i, v) => setConditions((cs) => cs.map((c, k) => (k === i ? v : c)));
  const move = (i, d) => setConditions((cs) => { const n = [...cs]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const weightSum = Object.values(weights).reduce((t, v) => t + (Number(v) || 0), 0);

  const save = async () => {
    setBusy(true);
    try {
      const { data } = await api.put('/stores/procurement/settings', {
        lpoValidDays: Number(lpoValidDays),
        poConditions: custom ? conditions.map((c) => c.trim()).filter(Boolean) : null,
        priceTolerancePct: Number(priceTolerancePct),
        evaluationWeights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Number(v) || 0])),
      }, { _silent: true });
      toast.success('Procurement settings saved');
      onSaved?.(data.data);
    } catch (e) { toast.error(e?.response?.data?.message || 'Could not save the settings'); } finally { setBusy(false); }
  };

  return (
    <FormShell onClose={onClose} maxWidth="md" icon={SettingsIcon} eyebrow="Stores & Procurement" title="Procurement settings" subtitle="The printed purchase orders, the price tolerance on orders, and how quotes are scored.">
      <DialogContent>
        <Stack spacing={2}>
          <Typography sx={{ fontSize: TYPE.section, fontWeight: 800 }}>Printed PO and LPO</Typography>
          <TextField size="small" type="number" label="An LPO is valid for" value={lpoValidDays} onChange={(e) => setDays(e.target.value)} sx={{ maxWidth: 240 }}
            InputProps={unit('days')} inputProps={{ min: 1, max: 365 }}
            helperText="Printed as the LPO's 'Valid until' date and in its last condition." />
          <Box>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, flex: 1 }}>Conditions</Typography>
              {custom
                ? <Button size="small" onClick={() => { setCustom(false); setConditions(standardConditions); }}>Use the standard wording</Button>
                : <Button size="small" variant="outlined" onClick={() => setCustom(true)}>Write our own</Button>}
            </Stack>
            {!custom ? (
              <Box sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'action.hover' }}>
                {standardConditions.map((c, i) => <Typography key={c} sx={{ fontSize: TYPE.body, mb: 0.5 }}>{`${i + 1}. ${c}`}</Typography>)}
                <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{`An LPO adds: "This Local Purchase Order is valid for ${lpoValidDays || '?'} days from the date of issue."`}</Typography>
              </Box>
            ) : (
              <Stack spacing={1}>
                {conditions.map((c, i) => (
                  // eslint-disable-next-line react/no-array-index-key
                  <Stack key={i} direction="row" spacing={0.5} alignItems="flex-start">
                    <Typography sx={{ fontSize: TYPE.body, pt: 1, width: 22 }} color="text.secondary">{`${i + 1}.`}</Typography>
                    <TextField size="small" fullWidth multiline value={c} onChange={(e) => setRow(i, e.target.value)} inputProps={{ 'aria-label': `Condition ${i + 1}`, maxLength: 400 }} />
                    <Tooltip title="Move up"><span><IconButton size="small" aria-label={`Move condition ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><UpIcon fontSize="small" /></IconButton></span></Tooltip>
                    <Tooltip title="Move down"><span><IconButton size="small" aria-label={`Move condition ${i + 1} down`} disabled={i === conditions.length - 1} onClick={() => move(i, 1)}><DownIcon fontSize="small" /></IconButton></span></Tooltip>
                    <IconButton size="small" aria-label={`Remove condition ${i + 1}`} onClick={() => setConditions((cs) => cs.filter((_, k) => k !== i))}><DeleteIcon fontSize="small" /></IconButton>
                  </Stack>
                ))}
                <Stack direction="row" alignItems="center" spacing={1}>
                  <Button size="small" startIcon={<AddIcon />} disabled={conditions.length >= MAX_CONDITIONS} onClick={() => setConditions((cs) => [...cs, ''])}>Add a condition</Button>
                  <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{`"order number" prints as "LPO number" on an LPO, and the LPO's validity is added as the last condition.`}</Typography>
                </Stack>
              </Stack>
            )}
          </Box>

          <Divider />
          <Typography sx={{ fontSize: TYPE.section, fontWeight: 800 }}>Orders and quotes</Typography>
          <TextField size="small" type="number" label="Orders may exceed the approved amount by" value={priceTolerancePct} onChange={(e) => setTolerance(e.target.value)} sx={{ maxWidth: 320 }}
            InputProps={unit('%')} inputProps={{ min: 0, max: 100 }} />
          <Box>
            <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, mb: 1 }}>How quotes are scored</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              {CRITERIA.map(([k, label]) => (
                <TextField key={k} size="small" type="number" label={label} value={weights[k]} onChange={(e) => setWeights((w) => ({ ...w, [k]: e.target.value }))}
                  InputProps={unit('%')} inputProps={{ min: 0, max: 100 }} sx={{ flex: 1 }} />
              ))}
            </Stack>
            <Typography sx={{ fontSize: TYPE.small, mt: 0.5 }} color="text.secondary">{weightSum === 100 ? 'Adds up to 100%.' : `Adds up to ${weightSum}%: the weights are scaled to 100% when quotes are scored.`}</Typography>
          </Box>
          {err && <Alert severity="warning" sx={{ borderRadius: '12px' }}>{err}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !!err} onClick={save}>Save settings</Button>
      </DialogActions>
    </FormShell>
  );
}

/*
 * Supplier payment terms (procurement phase 3), shared by the supplier's quote,
 * the purchase order and Finance:
 *  - PaymentPlanEditor: full or part advance, on delivery, 30/60/90-day (or any)
 *    credit, instalments, or a custom arrangement; or the terms as written.
 *  - PlanSchedule: the parts of an order with their amounts and due dates.
 *  - describePlan / scheduleOf / planError: the same rules as the server
 *    (backend services/procurement/paymentTerms.service.js), for the form.
 */
import {
  Box, Button, IconButton, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { money } from '../../components/payments/PaymentRequestParts.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { FieldTheme, formFieldsSx } from '../../components/common/FormShell.jsx';

export const PLAN_TYPES = {
  FULL_ADVANCE: 'Full payment in advance',
  PART_ADVANCE: 'Part advance, balance later',
  ON_DELIVERY: 'Payment on delivery',
  CREDIT: 'Credit after delivery',
  INSTALMENTS: 'Instalments',
  CUSTOM: 'Custom arrangement',
};
export const TRIGGERS = { ON_ORDER: 'On order (advance)', ON_DELIVERY: 'On delivery', AFTER_DELIVERY: 'Days after delivery', ON_DATE: 'On a date' };
const ADVANCE = ['ON_ORDER', 'ON_DATE'];

/** The parts of a plan (pure). */
export function scheduleOf(plan) {
  if (!plan?.type) return [];
  const credit = Number(plan.creditDays) || 0;
  const adv = Number(plan.advancePct) || 0;
  switch (plan.type) {
    case 'FULL_ADVANCE': return [{ label: 'Full advance', pct: 100, trigger: 'ON_ORDER' }];
    case 'ON_DELIVERY': return [{ label: 'On delivery', pct: 100, trigger: 'ON_DELIVERY' }];
    case 'CREDIT': return [{ label: `${credit} days credit`, pct: 100, trigger: 'AFTER_DELIVERY', days: credit }];
    case 'PART_ADVANCE': return [
      { label: `${adv}% advance`, pct: adv, trigger: 'ON_ORDER' },
      credit ? { label: `Balance ${credit} days after delivery`, pct: 100 - adv, trigger: 'AFTER_DELIVERY', days: credit } : { label: 'Balance on delivery', pct: 100 - adv, trigger: 'ON_DELIVERY' },
    ];
    default: return (plan.milestones || []).map((m, i) => ({ ...m, label: m.label || `Instalment ${i + 1}`, pct: Number(m.pct) || 0, days: m.days === '' || m.days == null ? undefined : Number(m.days) }));
  }
}

/** The plan in words (pure). */
export function describePlan(plan) {
  if (!plan?.type) return '';
  const part = (m) => (m.trigger === 'ON_ORDER' ? `${m.pct}% in advance` : m.trigger === 'ON_DELIVERY' ? `${m.pct}% on delivery` : m.trigger === 'AFTER_DELIVERY' ? `${m.pct}% ${m.days ?? '?'} days after delivery` : `${m.pct}% on ${m.date || '?'}`);
  if (plan.type === 'FULL_ADVANCE') return 'Full payment in advance';
  if (plan.type === 'ON_DELIVERY') return 'Payment on delivery';
  if (plan.type === 'CREDIT') return `${plan.creditDays || '?'} days credit after delivery`;
  if (plan.type === 'PART_ADVANCE') return `${plan.advancePct || '?'}% advance, balance ${Number(plan.creditDays) ? `${plan.creditDays} days after delivery` : 'on delivery'}`;
  return `${plan.type === 'CUSTOM' ? 'Custom' : 'Instalments'}: ${scheduleOf(plan).map(part).join(', ')}`;
}

/** What is wrong with a plan, or '' (pure; the server checks the same). */
export function planError(plan) {
  if (!plan?.type) return '';
  if (plan.type === 'CREDIT' && !(Number(plan.creditDays) > 0)) return 'Enter the days of credit';
  if (plan.type === 'PART_ADVANCE' && !(Number(plan.advancePct) > 0 && Number(plan.advancePct) < 100)) return 'The advance is between 1% and 99%';
  if (['INSTALMENTS', 'CUSTOM'].includes(plan.type)) {
    const rows = plan.milestones || [];
    if (!rows.length) return 'Add the instalments';
    for (const [i, m] of rows.entries()) {
      if (!(Number(m.pct) > 0)) return `Instalment ${i + 1}: enter its share`;
      if (m.trigger === 'AFTER_DELIVERY' && (m.days === '' || m.days == null)) return `Instalment ${i + 1}: enter the days after delivery`;
      if (m.trigger === 'ON_DATE' && !m.date) return `Instalment ${i + 1}: enter the date`;
    }
    const sum = rows.reduce((t, m) => t + (Number(m.pct) || 0), 0);
    if (Math.abs(sum - 100) > 0.01) return `The instalments add up to ${Math.round(sum * 100) / 100}%: they must make 100%`;
  }
  return '';
}

/** How many parts are paid ahead of the bill, as advance payment requests (pure). */
export const advanceParts = (plan) => scheduleOf(plan).filter((p) => ADVANCE.includes(p.trigger));

const small = { fontSize: TYPE.small };
const blankRow = (trigger = 'ON_DELIVERY') => ({ label: '', pct: '', trigger, days: '', date: '' });

/**
 * The terms editor. `value` is the plan (or null for terms as written, kept in
 * `text` / `onText` when given).
 */
export function PaymentPlanEditor({ value, onChange, text = null, onText = null, total = null, currency = 'TZS' }) {
  const plan = value || null;
  const set = (patch) => onChange({ ...(plan || {}), ...patch });
  const pick = (type) => {
    if (!type) return onChange(null);
    if (type === 'CREDIT') return onChange({ type, creditDays: plan?.creditDays || 30 });
    if (type === 'PART_ADVANCE') return onChange({ type, advancePct: plan?.advancePct || 30, creditDays: plan?.creditDays ?? 30 });
    if (type === 'INSTALMENTS' || type === 'CUSTOM') return onChange({ type, milestones: plan?.milestones?.length ? plan.milestones : [{ ...blankRow('ON_ORDER'), label: 'Deposit', pct: 30 }, { ...blankRow('ON_DELIVERY'), pct: 40 }, { ...blankRow('AFTER_DELIVERY'), pct: 30, days: 30 }] });
    return onChange({ type });
  };
  const rows = plan?.milestones || [];
  const setRow = (i, patch) => set({ milestones: rows.map((m, k) => (k === i ? { ...m, ...patch } : m)) });
  const err = planError(plan);
  const adv = advanceParts(plan);
  return (
    <FieldTheme>
    <Stack spacing={1.25} sx={formFieldsSx}>
      <TextField select size="small" label="Payment terms" value={plan?.type || ''} onChange={(e) => pick(e.target.value)}>
        {onText && <MenuItem value="" sx={{ fontSize: TYPE.body }}>As written (not structured)</MenuItem>}
        {Object.entries(PLAN_TYPES).map(([k, v]) => <MenuItem key={k} value={k} sx={{ fontSize: TYPE.body }}>{v}</MenuItem>)}
      </TextField>
      {!plan && onText && <TextField size="small" label="Terms as written" value={text || ''} onChange={(e) => onText(e.target.value)} placeholder="e.g. 50% advance, rest on delivery" />}
      {(plan?.type === 'CREDIT' || plan?.type === 'PART_ADVANCE') && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
          {plan.type === 'PART_ADVANCE' && <TextField size="small" type="number" label="Advance (%)" value={plan.advancePct ?? ''} onChange={(e) => set({ advancePct: e.target.value })} sx={{ width: { sm: 140 } }} inputProps={{ min: 1, max: 99 }} />}
          <ToggleButtonGroup size="small" exclusive value={[0, 30, 60, 90].includes(Number(plan.creditDays)) ? Number(plan.creditDays) : 'other'} onChange={(_, v) => { if (v !== null && v !== 'other') set({ creditDays: v }); }} aria-label="Days of credit">
            {(plan.type === 'PART_ADVANCE' ? [0, 30, 60, 90] : [30, 60, 90]).map((d) => <ToggleButton key={d} value={d} sx={{ textTransform: 'none', fontSize: TYPE.small, px: 1.5 }}>{d ? `${d} days` : 'On delivery'}</ToggleButton>)}
          </ToggleButtonGroup>
          <TextField size="small" type="number" label={plan.type === 'PART_ADVANCE' ? 'Balance after (days)' : 'Credit (days)'} value={plan.creditDays ?? ''} onChange={(e) => set({ creditDays: e.target.value })} sx={{ width: { sm: 160 } }} inputProps={{ min: 0, max: 365 }} />
        </Stack>
      )}
      {(plan?.type === 'INSTALMENTS' || plan?.type === 'CUSTOM') && (
        <Stack spacing={1}>
          {rows.map((m, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <Stack key={i} direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }}>
              <TextField size="small" label="Label" value={m.label || ''} onChange={(e) => setRow(i, { label: e.target.value })} sx={{ flex: 1, minWidth: 120 }} placeholder={`Instalment ${i + 1}`} />
              <TextField size="small" type="number" label="Share (%)" value={m.pct ?? ''} onChange={(e) => setRow(i, { pct: e.target.value })} sx={{ width: { md: 110 } }} inputProps={{ min: 1, max: 100 }} />
              <TextField select size="small" label="Due" value={m.trigger} onChange={(e) => setRow(i, { trigger: e.target.value })} sx={{ width: { md: 190 } }}>
                {Object.entries(TRIGGERS).map(([k, v]) => <MenuItem key={k} value={k} sx={{ fontSize: TYPE.body }}>{v}</MenuItem>)}
              </TextField>
              {m.trigger === 'AFTER_DELIVERY' && <TextField size="small" type="number" label="Days" value={m.days ?? ''} onChange={(e) => setRow(i, { days: e.target.value })} sx={{ width: { md: 100 } }} inputProps={{ min: 0, max: 365 }} />}
              {m.trigger === 'ON_DATE' && <TextField size="small" type="date" label="Date" InputLabelProps={{ shrink: true }} value={m.date || ''} onChange={(e) => setRow(i, { date: e.target.value })} sx={{ width: { md: 160 } }} />}
              <IconButton aria-label={`Remove instalment ${i + 1}`} disabled={rows.length === 1} onClick={() => set({ milestones: rows.filter((_, k) => k !== i) })}><DeleteIcon /></IconButton>
            </Stack>
          ))}
          <Box><Button size="small" startIcon={<AddIcon />} onClick={() => set({ milestones: [...rows, blankRow()] })}>Add an instalment</Button></Box>
        </Stack>
      )}
      {plan && (
        <Box sx={{ p: 1.25, borderRadius: '12px', bgcolor: 'action.hover' }}>
          {err
            ? <Typography sx={small} color="error.main">{err}</Typography>
            : <>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{describePlan(plan)}</Typography>
              {total != null && <PlanSchedule plan={plan} total={total} currency={currency} dense />}
              {adv.length > 0 && <Typography sx={small} color="text.secondary">{`Finance gets ${adv.length === 1 ? 'a payment request' : `${adv.length} payment requests`} for the advance when the order is placed; the rest is paid against the supplier’s bill.`}</Typography>}
            </>}
        </Box>
      )}
    </Stack>
    </FieldTheme>
  );
}

/** The parts of an order with their amounts (and, from Finance, their status). */
export function PlanSchedule({ plan, total, currency, rows = null, dense = false }) {
  const parts = rows || scheduleOf(plan).map((p, i, all) => {
    const amount = i === all.length - 1 ? Math.round((total - all.slice(0, -1).reduce((t, x) => t + Math.round(total * x.pct) / 100, 0)) * 100) / 100 : Math.round(total * p.pct) / 100;
    return { ...p, amount };
  });
  return (
    <Stack spacing={0.25} sx={{ mt: dense ? 0.5 : 0 }}>
      {parts.map((p, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <Stack key={i} direction="row" spacing={1} alignItems="baseline">
          <Typography sx={{ ...small, flex: 1 }}>{p.label}{p.dueDate ? ` · due ${p.dueDate}` : ''}</Typography>
          {p.status && <Typography sx={small} color={p.status === 'PAID' ? 'success.main' : 'text.secondary'}>{STATUS[p.status] || p.status}</Typography>}
          <Typography sx={{ ...small, fontWeight: 700 }}>{money(p.amount, currency)}</Typography>
        </Stack>
      ))}
    </Stack>
  );
}
export const STATUS = { NOT_RAISED: 'Not requested', REQUESTED: 'Requested', APPROVED: 'Approved to pay', PART_PAID: 'Part paid', PAID: 'Paid', BILLED: 'Billed', TO_BILL: 'Waiting for the bill', NOT_DUE: 'Not due' };

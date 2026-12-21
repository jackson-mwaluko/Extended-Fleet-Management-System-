/*
 * The trip's profit, as Finance computes it (one engine for Fleet and
 * Finance): revenue (invoice, else what the delivered trip bills, else the
 * expected revenue), every approved cost, the baseline frozen when the truck
 * left, and whether the figures are still provisional, with the reasons.
 * GET /fleet/trips/:id/profit (not shown to drivers).
 */
import { useEffect, useState } from 'react';
import { Box, Chip, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ProfitIcon from '@mui/icons-material/TrendingUpRounded';
import { api } from '../../api/client.js';

const n = (v) => (v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 }));
const SOURCE = { INVOICE: 'invoiced', RATE: 'from the rate, not invoiced yet', BILLING: 'billed', ACTUAL: 'recorded at offload', EXPECTED: 'expected', NONE: 'no rate' };

function Figure({ label, value, currency, tone, foot }) {
  return (
    <Box sx={{ flex: 1, minWidth: 120 }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>
      <Typography fontWeight={900} color={tone} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value == null ? '—' : `${currency} ${n(value)}`}</Typography>
      {foot && <Typography variant="caption" color="text.secondary" display="block">{foot}</Typography>}
    </Box>
  );
}

const diff = (v) => (v == null || Number(v) === 0 ? null : `${Number(v) > 0 ? '+' : '−'}${n(Math.abs(Number(v)))} vs plan`);

export default function TripProfitCard({ tripId, version = 0 }) {
  const [p, setP] = useState(null);
  useEffect(() => {
    if (!tripId) return undefined;
    let live = true;
    Promise.resolve(api.get(`/fleet/trips/${tripId}/profit`, { _silent: true }))
      .then((r) => { if (live) setP(r?.data?.data || null); })
      .catch(() => { if (live) setP(null); });
    return () => { live = false; };
  }, [tripId, version]);
  if (!p) return null;
  const c = p.currency || '';
  const profit = p.contribution;
  const tone = profit == null ? 'text.secondary' : profit < 0 ? 'error.main' : 'success.main';
  const b = p.baseline; const vs = p.vsBaseline;
  return (
    <Box sx={{ p: 2, mb: 2, borderRadius: '14px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.25 }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><ProfitIcon fontSize="small" /></Box>
        <Box sx={{ flex: 1 }}>
          <Typography fontWeight={850}>Trip profit</Typography>
          <Typography variant="caption" color="text.secondary">Finance&apos;s figures · revenue {SOURCE[p.revenueSource] || 'estimated'}{p.invoiceNumber ? ` (${p.invoiceNumber})` : ''}</Typography>
        </Box>
        {p.provisional
          ? (
            <Tooltip title={<Box component="ul" sx={{ m: 0, pl: 2 }}>{p.provisionalReasons.map((r) => <li key={r}>{r}</li>)}</Box>}>
              <Chip size="small" color="warning" variant="outlined" label="Provisional" sx={{ fontWeight: 700 }} />
            </Tooltip>
          )
          : <Chip size="small" color="success" label="Final" sx={{ fontWeight: 700 }} />}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap">
        <Figure label="Revenue" value={p.revenue} currency={c} foot={diff(vs?.revenue)} />
        <Figure label="Costs" value={p.totalCost} currency={c} foot={[diff(vs?.totalCost), Number(p.pendingAmount) > 0 ? `${c} ${n(p.pendingAmount)} still waiting for approval` : null].filter(Boolean).join(' · ') || null} />
        <Figure label="Profit" value={profit} currency={c} tone={tone} foot={[p.marginPct != null ? `${p.marginPct}% margin` : null, diff(vs?.contribution)].filter(Boolean).join(' · ') || null} />
      </Stack>
      {b ? (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          Plan when the truck left: revenue {c} {n(b.revenue)} · costs {c} {n(b.totalCost)} · profit {c} {n(b.contribution)}
        </Typography>
      ) : <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>The plan is frozen as the baseline when the truck leaves.</Typography>}
      {p.provisional && <Typography variant="caption" color="warning.main" display="block">{p.provisionalReasons.join(' · ')}</Typography>}
    </Box>
  );
}

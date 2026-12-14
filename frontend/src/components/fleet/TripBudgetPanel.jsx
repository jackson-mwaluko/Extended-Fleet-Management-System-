/*
 * What a trip is expected to cost, earn and make, worked out before it leaves
 * from its route plan, the tonnes loaded and the fuel planned. Shown to
 * Operations on the trip plan (Finance sees the same figures in Trip
 * Profitability); the driver's view has no revenue or profit.
 *
 * `budget` is the `budget` of GET /fleet/trips/:id/plan.
 */
import { Box, Chip, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CalculateIcon from '@mui/icons-material/CalculateOutlined';

const fmt = (n) => (n == null ? '—' : Math.round(Number(n)).toLocaleString('en-US'));

export const mileageLabel = (m) => {
  if (!m || !m.needed) return null;
  return m.released ? { text: `Mileage TZS ${fmt(m.amount)} released`, tone: 'success' } : { text: `Mileage TZS ${fmt(m.amount)} waiting for Finance`, tone: 'warning' };
};

function Figure({ label, value, currency, tone, sub }) {
  return (
    <Box sx={{ p: 1.25, borderRadius: '12px', bgcolor: (t) => alpha(t.palette[tone || 'primary'].main, 0.07), minWidth: 0 }}>
      <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</Typography>
      <Typography sx={{ fontSize: 18, fontWeight: 900, color: tone ? `${tone}.main` : 'text.primary', fontVariantNumeric: 'tabular-nums' }} noWrap>
        {value == null ? 'Not known' : `${currency} ${fmt(value)}`}
      </Typography>
      {sub && <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{sub}</Typography>}
    </Box>
  );
}

export default function TripBudgetPanel({ budget, tonnes = null }) {
  if (!budget) return null;
  const c = budget.currency || 'TZS';
  const hasRevenue = 'revenue' in budget;
  const parts = [
    budget.fuelCost != null && `fuel ${fmt(budget.fuelCost)}${budget.fuelLitres != null ? ` (${fmt(budget.fuelLitres)} L)` : ''}`,
    budget.driverCost != null && `driver ${fmt(budget.driverCost)}`,
    budget.chargesCost != null && `road charges ${fmt(budget.chargesCost)}`,
    budget.contingencyCost ? `extra allowance ${fmt(budget.contingencyCost)}` : null,
  ].filter(Boolean).join(' · ');
  const mileage = mileageLabel(budget.mileage);
  return (
    <Box sx={{ p: 1.75, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }} useFlexGap flexWrap="wrap">
        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#0f766e', bgcolor: alpha('#0f766e', 0.12), flexShrink: 0 }}><CalculateIcon sx={{ fontSize: 19 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 15, fontWeight: 850 }}>Expected budget</Typography>
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
            From the route plan{tonnes ? `, ${tonnes} t loaded` : ''} and the fuel planned. Spending above the plan, or marked emergency, goes through the approval queue.
          </Typography>
        </Box>
        {mileage && <Chip size="small" color={mileage.tone} label={mileage.text} sx={{ fontWeight: 800 }} />}
      </Stack>
      <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: hasRevenue ? 'repeat(3, minmax(0,1fr))' : '1fr' } }}>
        {hasRevenue && <Figure label="Expected revenue" value={budget.revenue} currency={c} sub={budget.revenue == null ? 'No rate for this trip yet' : null} />}
        <Figure label="Expected cost" value={budget.totalCost} currency={c} tone="warning" sub={parts || null} />
        {hasRevenue && <Figure label="Expected profit" value={budget.profit} currency={c} tone={budget.profit != null && budget.profit < 0 ? 'error' : 'success'} sub={budget.marginPct != null ? `${budget.marginPct}% margin` : null} />}
      </Box>
      {budget.warnings?.length > 0 && (
        <Typography sx={{ mt: 1, fontSize: 12, color: 'warning.dark' }}>{budget.warnings.slice(0, 3).map((w) => (typeof w === 'string' ? w : w.message)).filter(Boolean).join(' · ')}</Typography>
      )}
    </Box>
  );
}

import { useState } from 'react';
import {
  Box, Chip, Grid, Stack, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography, alpha,
} from '@mui/material';
import CompareArrowsRoundedIcon from '@mui/icons-material/CompareArrowsRounded';

// Why a delivery earned more or less than expected at loading.
const REASONS = {
  MATCH: { label: 'Matched', color: 'success' },
  TONNAGE_SHORTAGE: { label: 'Tonnage short', color: 'error' },
  TONNAGE_OVER: { label: 'Tonnage over', color: 'info' },
  RATE_CHANGE: { label: 'Rate changed', color: 'warning' },
  NO_RATE: { label: 'No rate', color: 'error' },
  NO_EXPECTED: { label: 'No expected revenue', color: 'default' },
  OTHER: { label: 'Other', color: 'default' },
};

const money = (v) => (v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 }));
const signed = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${money(v)}`);

/**
 * Expected revenue (rate × loaded tonnes, set at loading) against actual
 * revenue (rate × delivered tonnes, at offloading) for deliveries in the
 * period: totals, why they differ, the biggest shortfalls and the unpriced
 * deliveries that never reached revenue.
 */
export default function RevenueVariance({ data, currency, Surface }) {
  const [list, setList] = useState('worst');
  if (!data || (!data.compared && !data.unpriced && !data.byReason?.length)) return null;
  const short = data.variance < 0;
  const rows = list === 'worst' ? data.worst || [] : data.unpricedTrips || [];
  const tile = (label, value, tone) => (
    <Box sx={{ p: 1.5, borderRadius: 3, bgcolor: (t) => alpha(tone ? t.palette[tone].main : t.palette.text.primary, tone ? 0.08 : 0.035) }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>
      <Typography variant="h6" fontWeight={850} sx={{ color: tone ? `${tone}.main` : 'text.primary', lineHeight: 1.2 }}>{value}</Typography>
    </Box>
  );

  return (
    <Surface sx={{ mt: 2.5, height: 'auto' }}>
      <Box sx={{ p: { xs: 2, md: 2.5 } }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
          <Box sx={{ width: 32, height: 32, borderRadius: 2, display: 'grid', placeItems: 'center', color: 'primary.contrastText', bgcolor: 'primary.main' }}>
            <CompareArrowsRoundedIcon fontSize="small" />
          </Box>
          <Box>
            <Typography variant="subtitle1" fontWeight={850} sx={{ lineHeight: 1.2 }}>Expected vs actual revenue</Typography>
            <Typography variant="caption" color="text.secondary">
              Rate × loaded tonnes at loading against rate × delivered tonnes at offloading · {currency}
            </Typography>
          </Box>
        </Stack>

        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid item xs={6} md={3}>{tile('Expected', `${currency} ${money(data.expected)}`)}</Grid>
          <Grid item xs={6} md={3}>{tile('Actual', `${currency} ${money(data.actual)}`)}</Grid>
          <Grid item xs={6} md={3}>{tile('Difference', `${currency} ${signed(data.variance)}${data.variancePercent != null ? ` (${data.variancePercent > 0 ? '+' : ''}${data.variancePercent}%)` : ''}`, data.variance ? (short ? 'error' : 'success') : null)}</Grid>
          <Grid item xs={6} md={3}>{tile('Unpriced deliveries', String(data.unpriced || 0), data.unpriced ? 'warning' : null)}</Grid>
        </Grid>

        <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
          {(data.byReason || []).map((r) => (
            <Chip key={r.reason} size="small" variant="outlined" color={REASONS[r.reason]?.color || 'default'}
              label={`${REASONS[r.reason]?.label || r.reason} · ${r.count}`} sx={{ fontWeight: 700, borderRadius: 999 }} />
          ))}
          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>{data.compared} deliveries compared</Typography>
        </Stack>

        <ToggleButtonGroup size="small" exclusive value={list} onChange={(_, v) => v && setList(v)} sx={{ mb: 1 }}>
          <ToggleButton value="worst">Biggest shortfalls</ToggleButton>
          <ToggleButton value="unpriced">Unpriced ({data.unpricedTrips?.length || 0})</ToggleButton>
        </ToggleButtonGroup>

        {!rows.length ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
            {list === 'worst' ? 'No delivery earned less than expected in this period.' : 'Every delivery in this period has a rate.'}
          </Typography>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Trip</TableCell><TableCell>Truck</TableCell><TableCell>Client</TableCell>
                  <TableCell align="right">Loaded t</TableCell><TableCell align="right">Delivered t</TableCell>
                  <TableCell align="right">Expected</TableCell><TableCell align="right">Actual</TableCell>
                  <TableCell align="right">Difference</TableCell><TableCell>Why</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.offloadingId} hover>
                    <TableCell sx={{ fontWeight: 700 }}>{r.tripNumber || '—'}</TableCell>
                    <TableCell>{r.truck || '—'}</TableCell>
                    <TableCell>{r.client || '—'}</TableCell>
                    <TableCell align="right">{r.loadedTonnes ?? '—'}</TableCell>
                    <TableCell align="right">{r.deliveredTonnes ?? '—'}</TableCell>
                    <TableCell align="right">{money(r.expectedRevenue)}</TableCell>
                    <TableCell align="right">{money(r.actualRevenue)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 800, color: r.variance < 0 ? 'error.main' : r.variance > 0 ? 'success.main' : 'text.primary' }}>
                      {signed(r.variance)}{r.variancePercent != null ? ` (${r.variancePercent}%)` : ''}
                    </TableCell>
                    <TableCell><Chip size="small" color={REASONS[r.reason]?.color || 'default'} label={REASONS[r.reason]?.label || r.reason} sx={{ height: 22, fontWeight: 700 }} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Box>
    </Surface>
  );
}

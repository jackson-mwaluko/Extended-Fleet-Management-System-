/*
 * Shimmer placeholders shaped like the page that is loading, used in place of
 * a loading bar. Each piece mimics a real block: KPI cards, a table, trip
 * cards, a chart, a settings form or a detail drawer. `PageShimmer` puts them
 * together for a whole Fuel page while its code or data loads.
 */
import { createContext, useContext } from 'react';
import { Box, Card, Grid, Skeleton, Stack } from '@mui/material';
import { alpha } from '@mui/material/styles';

const cardSx = {
  borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), boxShadow: 'none',
};

/**
 * True while a page loads its first data. Cards, panels and tables under it
 * show shimmer in place of their figures (see Deck's `loading` prop).
 */
export const ShimmerContext = createContext(false);
export const useShimmer = (own = false) => useContext(ShimmerContext) || !!own;

/** One shimmering bar. */
export function Bone({ w = '100%', h = 16, r = '8px', sx }) {
  return <Skeleton variant="rounded" animation="wave" width={w} height={h} sx={{ borderRadius: r, ...sx }} />;
}

/** A row of KPI cards: icon tile, label and value. */
export function KpiShimmer({ n = 4 }) {
  return (
    <Grid container spacing={2}>
      {Array.from({ length: n }, (_, i) => (
        <Grid item xs={6} sm={n > 4 ? 4 : 6} md={n > 4 ? 4 : 12 / n} lg={12 / Math.min(n, 6)} key={i}>
          <Card sx={{ ...cardSx, p: 2 }}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Bone w={44} h={44} r="12px" />
              <Stack spacing={0.75} sx={{ flex: 1 }}>
                <Bone w="55%" h={12} />
                <Bone w="75%" h={22} />
              </Stack>
            </Stack>
          </Card>
        </Grid>
      ))}
    </Grid>
  );
}

/** Filter pills above a list. */
export function PillsShimmer({ n = 4, action = true }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      {Array.from({ length: n }, (_, i) => <Bone key={i} w={i ? 92 : 64} h={32} r="16px" />)}
      <Box sx={{ flex: 1 }} />
      {action && <Bone w={130} h={36} r="10px" />}
    </Stack>
  );
}

const WIDTHS = ['70%', '55%', '80%', '45%', '65%', '50%', '60%', '40%'];

/** The rows of a table, under its own header or a shimmering one. */
export function TableRowsShimmer({ cols = 6, rows = 6 }) {
  return (
    <Stack spacing={1.25} sx={{ py: 0.5 }}>
      {Array.from({ length: rows }, (_, r) => (
        <Stack key={r} direction="row" spacing={2} alignItems="center">
          {Array.from({ length: cols }, (_, c) => (
            <Box key={c} sx={{ flex: c === 0 ? 1.4 : 1, minWidth: 0 }}><Bone w={WIDTHS[(r + c) % WIDTHS.length]} h={c === 0 ? 20 : 16} /></Box>
          ))}
        </Stack>
      ))}
    </Stack>
  );
}

/** A table in its card: header strip and rows. */
export function TableShimmer({ cols = 6, rows = 6, label = 'Loading' }) {
  return (
    <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 } }} aria-busy="true" aria-label={label}>
      <Bone h={38} sx={{ mb: 1.5 }} />
      <TableRowsShimmer cols={cols} rows={rows} />
    </Card>
  );
}

/** Stacked trip cards (On route). */
export function TripCardsShimmer({ n = 3 }) {
  return (
    <Stack spacing={2} aria-busy="true" aria-label="Loading trucks on route">
      {Array.from({ length: n }, (_, i) => (
        <Card key={i} sx={{ ...cardSx, p: 2 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }}>
            <Bone w={44} h={44} r="12px" />
            <Stack spacing={0.75} sx={{ flex: 1 }}><Bone w="30%" h={18} /><Bone w="50%" h={12} /></Stack>
            <Bone w={90} h={26} r="13px" />
          </Stack>
          <Bone h={8} r="4px" sx={{ mb: 1.5 }} />
          <Stack direction="row" spacing={2}>{[0, 1, 2, 3].map((k) => <Box key={k} sx={{ flex: 1 }}><Bone w="60%" h={12} sx={{ mb: 0.75 }} /><Bone w="80%" h={18} /></Box>)}</Stack>
        </Card>
      ))}
    </Stack>
  );
}

/** A chart area with bars rising. */
export function ChartShimmer({ h = 220 }) {
  const bars = [45, 70, 55, 85, 60, 75, 50, 90, 65, 80];
  return (
    <Stack direction="row" spacing={1} alignItems="flex-end" sx={{ height: h, pt: 1 }} aria-label="Loading chart">
      {bars.map((p, i) => <Box key={i} sx={{ flex: 1, height: `${p}%` }}><Bone h="100%" r="6px" /></Box>)}
    </Stack>
  );
}

/** Settings cards: a title and a grid of fields. */
export function FormShimmer({ cards = 3, fields = 6 }) {
  return (
    <Stack spacing={2} aria-busy="true" aria-label="Loading settings">
      {Array.from({ length: cards }, (_, i) => (
        <Card key={i} sx={{ ...cardSx, p: { xs: 2, sm: 2.5 } }}>
          <Bone w="28%" h={18} sx={{ mb: 1 }} />
          <Bone w="55%" h={12} sx={{ mb: 2.5 }} />
          <Grid container spacing={2}>
            {Array.from({ length: fields }, (_, k) => <Grid item xs={12} sm={6} md={4} key={k}><Bone h={40} r="10px" /></Grid>)}
          </Grid>
        </Card>
      ))}
    </Stack>
  );
}

/** A detail drawer or dialog: facts in pairs, then a list. */
export function DetailShimmer() {
  return (
    <Box sx={{ p: 2 }} aria-busy="true" aria-label="Loading details">
      <Bone h={56} r="12px" sx={{ mb: 2 }} />
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        {Array.from({ length: 6 }, (_, i) => <Grid item xs={6} sm={4} key={i}><Bone w="50%" h={11} sx={{ mb: 0.75 }} /><Bone w="80%" h={18} /></Grid>)}
      </Grid>
      <Bone w="35%" h={16} sx={{ mb: 1.5 }} />
      <TableRowsShimmer cols={3} rows={4} />
    </Box>
  );
}

/** Route plan cards in a grid. */
export function RouteCardsShimmer({ n = 6 }) {
  return (
    <Card sx={{ ...cardSx, p: { xs: 2, sm: 2.5 } }} aria-busy="true" aria-label="Loading route fuel plans">
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
        <Stack spacing={0.75} sx={{ flex: 1 }}><Bone w="25%" h={18} /><Bone w="60%" h={12} /></Stack>
        <Bone w={240} h={38} r="10px" />
      </Stack>
      <Grid container spacing={2}>
        {Array.from({ length: n }, (_, i) => (
          <Grid item xs={12} md={6} lg={4} key={i}>
            <Card sx={{ ...cardSx, p: 2 }}>
              <Bone w="60%" h={18} sx={{ mb: 1 }} />
              <Bone w="40%" h={12} sx={{ mb: 2 }} />
              <Stack direction="row" spacing={1}>{[0, 1, 2].map((k) => <Bone key={k} w={70} h={24} r="12px" />)}</Stack>
            </Card>
          </Grid>
        ))}
      </Grid>
    </Card>
  );
}

/** The Fuel dashboard: KPIs, trend chart beside a side card, then a table. */
export function OverviewShimmer() {
  return (
    <Stack spacing={2.5} aria-busy="true" aria-label="Loading fuel dashboard">
      <KpiShimmer n={4} />
      <Grid container spacing={2.5}>
        <Grid item xs={12} md={7} lg={8}>
          <Card sx={{ ...cardSx, p: 2.5 }}><Stack direction="row" sx={{ mb: 2 }}><Bone w="35%" h={18} /><Box sx={{ flex: 1 }} /><Bone w={140} h={36} r="10px" /></Stack><ChartShimmer /></Card>
        </Grid>
        <Grid item xs={12} md={5} lg={4}>
          <Card sx={{ ...cardSx, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
            <Bone w="45%" h={18} sx={{ mb: 2 }} />
            <Stack spacing={1.5}>{[0, 1, 2, 3, 4].map((i) => <Stack key={i} direction="row" spacing={1.5} alignItems="center"><Bone w={36} h={36} r="10px" /><Box sx={{ flex: 1 }}><Bone w="70%" h={14} sx={{ mb: 0.5 }} /><Bone w="40%" h={11} /></Box></Stack>)}</Stack>
          </Card>
        </Grid>
      </Grid>
      <TableShimmer cols={6} rows={5} label="Loading" />
    </Stack>
  );
}

/** A whole Fuel page by its key (?tab=). */
export function PageShimmer({ page }) {
  if (page === 'overview') return <OverviewShimmer />;
  if (page === 'settings') return <FormShimmer />;
  if (page === 'routes') return <RouteCardsShimmer />;
  if (page === 'onroute') return <Stack spacing={2}><PillsShimmer n={5} /><TripCardsShimmer /></Stack>;
  if (page === 'efficiency' || page === 'costs') return <Stack spacing={2}><PillsShimmer n={3} /><KpiShimmer n={4} /><TableShimmer /></Stack>;
  if (page === 'prices') {
    return (
      <Stack spacing={2}>
        <PillsShimmer n={1} />
        <Grid container spacing={2}><Grid item xs={12} lg={6}><TableShimmer cols={4} /></Grid><Grid item xs={12} lg={6}><TableShimmer cols={4} /></Grid></Grid>
      </Stack>
    );
  }
  return <Stack spacing={2} aria-busy="true" aria-label="Loading page"><PillsShimmer /><TableShimmer cols={7} rows={7} /></Stack>;
}

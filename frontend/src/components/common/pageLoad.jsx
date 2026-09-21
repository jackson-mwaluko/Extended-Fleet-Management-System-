import { useEffect, useState } from 'react';
import { Grid, Skeleton, Stack } from '@mui/material';

/**
 * Avoid skeleton flash on fast loads — only show placeholders if loading
 * lasts longer than `delay` ms (prefetched routes usually finish sooner).
 */
export function useDelayedLoading(active, delay = 380) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!active) {
      setShow(false);
      return undefined;
    }
    const id = window.setTimeout(() => setShow(true), delay);
    return () => window.clearTimeout(id);
  }, [active, delay]);
  return active && show;
}

export function StatTilesSkeleton({ count = 4, height = 116 }) {
  return (
    <Grid container spacing={2}>
      {Array.from({ length: count }).map((_, i) => (
        <Grid item xs={6} md={3} key={i}>
          <Skeleton variant="rounded" height={height} sx={{ borderRadius: 4 }} animation="wave" />
        </Grid>
      ))}
    </Grid>
  );
}

export function InlineRowsSkeleton({ rows = 3, height = 88 }) {
  return (
    <Stack spacing={1.25}>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} variant="rounded" height={height} sx={{ borderRadius: 3 }} animation="wave" />
      ))}
    </Stack>
  );
}

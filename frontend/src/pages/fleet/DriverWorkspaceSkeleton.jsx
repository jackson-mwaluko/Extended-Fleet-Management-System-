import { Box, Card, Grid, Skeleton, Stack } from '@mui/material';

export default function DriverWorkspaceSkeleton({ label }) {
  return <Stack spacing={2} role="status" aria-label={label} aria-busy="true">
    <Skeleton animation="wave" variant="rounded" height={110} />
    <Grid container spacing={2}>
      {[0, 1, 2].map((key) => <Grid item xs={12} sm={4} key={key}>
        <Card sx={{ p: 2 }}><Skeleton animation="wave" width="45%" /><Skeleton animation="wave" height={55} /></Card>
      </Grid>)}
    </Grid>
    <Card sx={{ p: 2 }}><Skeleton animation="wave" width="55%" height={40} />
      <Box sx={{ display: 'flex', gap: 2, my: 2 }}>{[0, 1, 2, 3].map((key) => <Skeleton key={key} animation="wave" variant="rounded" width="25%" height={65} />)}</Box>
      <Skeleton animation="wave" height={50} />
    </Card>
    <Skeleton animation="wave" variant="rounded" height={180} />
  </Stack>;
}

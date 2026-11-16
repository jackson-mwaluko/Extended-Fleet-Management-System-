/*
 * The part(s) of the truck a workshop job card is for, on the job card.
 *
 * They come from the job's origin: the part its defect report was filed
 * against, or the parts the failed post-trip checklist answers that raised it
 * check (GET /workshop/jobs/:id → components). The mechanic sees the part by
 * name, where it came from, and — one click away — where it is on the truck.
 */
import { Suspense, lazy, useMemo, useState } from 'react';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ViewInArIcon from '@mui/icons-material/ViewInArOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import { DEFAULT_TWIN, componentByCode } from './truckComponents.js';

const Truck3DViewer = lazy(() => import('./Truck3DViewer.jsx'));

/** The job's parts with names, whichever way they were recorded. */
export function jobParts(components = [], twin = DEFAULT_TWIN) {
  return components.map((c) => {
    const known = componentByCode(c.code, twin);
    return { ...c, name: c.name || known?.name || c.code.replace(/_/g, ' ').toLowerCase(), part: known };
  });
}

export default function JobTruckParts({ job, onOpenTruck }) {
  const [show3d, setShow3d] = useState(false);
  const parts = useMemo(() => jobParts(job?.components || []), [job?.components]);
  // Every part on the job is in the workshop: blue on the truck.
  const states = useMemo(() => Object.fromEntries(parts.map((p) => [p.code, { status: 'UNDER_REPAIR' }])), [parts]);
  if (!parts.length) return null;

  return (
    <Box sx={{ mb: 2, p: 1.75, borderRadius: 2.5, border: '1px solid', borderColor: (t) => alpha(t.palette.info.main, 0.35), bgcolor: (t) => alpha(t.palette.info.main, 0.05) }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 14 }}>Truck part{parts.length > 1 ? 's' : ''} on this job</Typography>
          <Stack direction="row" spacing={0.75} sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
            {parts.map((p) => (
              <Chip key={p.code} color="info" label={p.name} sx={{ fontWeight: 700 }} />
            ))}
          </Stack>
          <Typography sx={{ mt: 0.75, fontSize: 12, color: 'text.secondary' }}>
            {parts.some((p) => p.source === 'REPORT') ? 'From the defect report filed against this part.' : null}
            {parts.some((p) => p.source === 'POST_TRIP') ? ` From the post-trip checklist: ${[...new Set(parts.filter((p) => p.question).map((p) => p.question))].join(', ')}.` : null}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
          <Button size="small" variant={show3d ? 'contained' : 'outlined'} disableElevation startIcon={<ViewInArIcon />} onClick={() => setShow3d((s) => !s)} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}>
            {show3d ? 'Hide truck' : 'Show on the truck'}
          </Button>
          {onOpenTruck && (
            <Button size="small" startIcon={<OpenInNewIcon />} onClick={onOpenTruck} sx={{ textTransform: 'none', fontWeight: 700 }}>Open truck</Button>
          )}
        </Stack>
      </Stack>
      {show3d && (
        <Box sx={{ mt: 1.5 }}>
          <Suspense fallback={<Box sx={{ height: 260, borderRadius: 3, bgcolor: 'action.hover' }} />}>
            <Truck3DViewer
              truckNumber={job?.vehicle?.registrationNumber}
              componentStates={states}
              selectedComponent={parts[0]?.part || null}
              height={260}
              showViews={false}
              showExterior={false}
              autoRotate={false}
            />
          </Suspense>
        </Box>
      )}
    </Box>
  );
}

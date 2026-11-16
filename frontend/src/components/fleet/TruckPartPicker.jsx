/*
 * "Which part of the truck?" — for Report an Issue.
 *
 * Pick the part on the 3D truck or from the list; either way the report is
 * pinned to that part, so the defect shows on the truck in its colour, and the
 * part's history lists it. Parts that already have an open defect are coloured
 * here too, so a second person can see it has been reported.
 */
import { Suspense, lazy, useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, ListSubheader, MenuItem, Stack, TextField, Typography } from '@mui/material';
import ViewInArIcon from '@mui/icons-material/ViewInArOutlined';
import { api } from '../../api/client.js';
import { STATUS, statusOf, twinByKey } from './truckComponents.js';

const Truck3DViewer = lazy(() => import('./Truck3DViewer.jsx'));
const SECTIONS = ['Tractor', 'Trailer'];

/**
 * @param value     the chosen part (from the truck's twins/<key>.json) or null — or, with `multiple`, an array of parts
 * @param onChange  (part | null) => void — or (parts[]) => void with `multiple`
 * @param multiple  several parts at once: the list ticks, a click on the truck adds or removes
 * @param vehicleId the truck, when known — to colour parts already reported
 * @param truckNumber / trailerNumber  painted on the 3D truck
 * @param L         the page's translator
 */
export default function TruckPartPicker({ value, onChange, vehicleId, truckNumber, trailerNumber, L = (t) => t, show3d = true, multiple = false }) {
  const [open3d, setOpen3d] = useState(show3d);
  const [states, setStates] = useState(null);
  const [modelKey, setModelKey] = useState(null);
  // The model this truck is drawn with, so the parts offered are its parts.
  const twin = twinByKey(modelKey);

  useEffect(() => {
    if (!vehicleId) { setStates(null); return undefined; }
    let cancelled = false;
    api.get(`/fleet/vehicles/${vehicleId}/components`, { _silent: true })
      .then((r) => { if (!cancelled) { setStates(r.data?.data?.states || null); setModelKey(r.data?.data?.modelKey || null); } })
      .catch(() => { if (!cancelled) setStates(null); });
    return () => { cancelled = true; };
  }, [vehicleId]);

  // One shape inside: a list of chosen parts.
  const list = multiple ? (Array.isArray(value) ? value : []) : (value ? [value] : []);
  const last = list[list.length - 1] || null;
  const toggle = (part) => {
    if (!part) return;
    if (!multiple) { onChange(part); return; }
    onChange(list.some((p) => p.code === part.code) ? list.filter((p) => p.code !== part.code) : [...list, part]);
  };
  const remove = (part) => (multiple ? onChange(list.filter((p) => p.code !== part.code)) : onChange(null));
  const reported = list.filter((p) => states?.[p.code]?.openDefects > 0);

  return (
    <Stack spacing={1.5}>
      <TextField
        select
        fullWidth
        label={multiple ? L('Affected parts (optional)') : L('Affected part (optional)')}
        value={multiple ? list.map((p) => p.code) : (value?.code || '')}
        onChange={(e) => {
          if (!multiple) { onChange(twin.byCode.get(e.target.value) || null); return; }
          const codes = (Array.isArray(e.target.value) ? e.target.value : []).filter(Boolean);
          onChange(codes.map((code) => twin.byCode.get(code)).filter(Boolean));
        }}
        helperText={multiple
          ? (list.length ? `${list.length} ${list.length === 1 ? L('part') : L('parts')} — ${L('tick more, or click them on the truck')}` : L('Tick every part affected, or click them on the truck below.'))
          : (value ? `${value.category} · ${value.section}` : L('Pick the part on the truck below, or choose it here.'))}
        SelectProps={{
          multiple,
          MenuProps: { PaperProps: { sx: { maxHeight: 380 } } },
          ...(multiple ? { renderValue: (codes) => (codes.length ? codes.map((c) => twin.byCode.get(c)?.name || c).join(', ') : '') } : {}),
        }}
      >
        {!multiple && <MenuItem value=""><em>{L('Not about one part')}</em></MenuItem>}
        {SECTIONS.flatMap((section) => [
          <ListSubheader key={`h-${section}`}>{L(section)}</ListSubheader>,
          ...twin.components.filter((part) => part.section === section).map((part) => (
            <MenuItem key={part.code} value={part.code}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ width: '100%' }}>
                {multiple && <Box sx={{ width: 16, height: 16, borderRadius: '4px', flexShrink: 0, border: '2px solid', borderColor: list.some((p) => p.code === part.code) ? 'primary.main' : 'divider', bgcolor: list.some((p) => p.code === part.code) ? 'primary.main' : 'transparent' }} />}
                <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: STATUS[statusOf(states, part.code)].hex, flexShrink: 0 }} />
                <span>{part.name}</span>
              </Stack>
            </MenuItem>
          )),
        ])}
      </TextField>

      {reported.length > 0 && (
        <Alert severity="warning" sx={{ borderRadius: '12px' }}>
          {reported.length === 1 && !multiple
            ? <>{L('This part already has an open defect')} ({STATUS[statusOf(states, reported[0].code)].label.toLowerCase()}). </>
            : <>{reported.map((p) => p.name).join(', ')} {reported.length === 1 ? L('already has an open defect.') : L('already have open defects.')} </>}
          {L('Report it again only if this is a different problem.')}
        </Alert>
      )}

      {open3d ? (
        <Suspense fallback={<Box sx={{ height: 320, borderRadius: 4, bgcolor: 'action.hover' }} />}>
          <Truck3DViewer
            twin={twin}
            truckNumber={truckNumber}
            trailerNumber={trailerNumber}
            componentStates={states}
            selectedComponent={last}
            onSelectComponent={toggle}
            height={{ xs: 280, md: 340 }}
            showViews={false}
            showExterior={false}
            autoRotate={false}
          />
        </Suspense>
      ) : (
        <Button variant="outlined" startIcon={<ViewInArIcon />} onClick={() => setOpen3d(true)} sx={{ alignSelf: 'flex-start', borderRadius: 2.5, textTransform: 'none', fontWeight: 700 }}>
          {L('Pick the part on the 3D truck')}
        </Button>
      )}

      {list.length > 0 && (
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{L('Reporting')}:</Typography>
          {list.map((p) => <Chip key={p.code} label={p.name} color="error" onDelete={() => remove(p)} sx={{ fontWeight: 700 }} />)}
        </Stack>
      )}
    </Stack>
  );
}

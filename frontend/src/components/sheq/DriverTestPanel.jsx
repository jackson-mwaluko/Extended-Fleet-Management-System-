/*
 * A driver's test scores on Driver 360: the latest result (score ring, grade,
 * next test) and earlier tests. Shown to the driver's TC, Compliance, managers
 * and the driver; hidden when there is nothing to show or no access.
 */
import { useEffect, useState } from 'react';
import { Box, ButtonBase, Chip, Stack, Typography } from '@mui/material';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import { api } from '../../api/client.js';
import DriverTestResult, { RESULT_LOOK, ScoreRing, day } from './DriverTestResult.jsx';

export default function DriverTestPanel({ driverId, sx }) {
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    if (!driverId) return undefined;
    let live = true;
    Promise.resolve(api.get('/fleet/driver-tests', { params: { driverId }, _silent: true }))
      .then((r) => { if (live) setRows(r?.data?.data?.rows || []); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [driverId]);
  if (!rows) return null;
  const latest = rows[0];
  return (
    <Box sx={{ p: 2, borderRadius: '18px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', ...sx }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.25 }}>
        <FactCheckIcon sx={{ color: 'primary.main' }} />
        <Typography sx={{ fontSize: 16, fontWeight: 900, flex: 1 }}>Driver test</Typography>
        {rows.length > 1 && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{rows.length} tests</Typography>}
      </Stack>
      {!latest ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Not tested yet. SHEQ records driver tests under SHEQ → Driver Tests.</Typography> : (
        <>
          <ButtonBase onClick={() => setOpen(latest)} sx={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', gap: 1.5, p: 1, borderRadius: '14px' }}>
            <ScoreRing value={latest.overallScore} tone={(RESULT_LOOK[latest.result] || RESULT_LOOK.FAIL).tone} size={74} thickness={7} />
            <Box>
              <Stack direction="row" spacing={0.75}>
                <Chip size="small" label={(RESULT_LOOK[latest.result] || RESULT_LOOK.FAIL).label} sx={{ fontWeight: 900, color: '#fff', bgcolor: (RESULT_LOOK[latest.result] || RESULT_LOOK.FAIL).tone }} />
                <Chip size="small" label={`Grade ${latest.grade}`} sx={{ fontWeight: 900 }} />
              </Stack>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.5 }}>{latest.number} · {day(latest.testDate)}</Typography>
              <Typography sx={{ fontSize: 12.5, fontWeight: 800 }}>Next test by {day(latest.nextTestDue)}</Typography>
            </Box>
          </ButtonBase>
          {rows.slice(1, 4).map((t) => (
            <ButtonBase key={t.id} onClick={() => setOpen(t)} sx={{ width: '100%', justifyContent: 'space-between', px: 1, py: 0.5, borderRadius: '10px' }}>
              <Typography sx={{ fontSize: 12.5 }}>{t.number} · {day(t.testDate)}</Typography>
              <Typography sx={{ fontSize: 12.5, fontWeight: 900, color: (RESULT_LOOK[t.result] || RESULT_LOOK.FAIL).tone }}>{Math.round(t.overallScore)}% · {t.result}</Typography>
            </ButtonBase>
          ))}
        </>
      )}
      <DriverTestResult test={open} onClose={() => setOpen(null)} />
    </Box>
  );
}

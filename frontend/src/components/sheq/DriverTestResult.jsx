/*
 * One driver test, as a result sheet / certificate: the driver, the overall
 * score ring, grade and result, every module with its score and what failed,
 * recommendations and the next test date. Printable.
 */
import { Avatar, Box, Button, Chip, DialogContent, Divider, IconButton, LinearProgress, Stack, Typography } from '@mui/material';
import { Dialog, DialogActions } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import WorkspacePremiumIcon from '@mui/icons-material/WorkspacePremiumOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import CancelIcon from '@mui/icons-material/CancelRounded';
import LightbulbIcon from '@mui/icons-material/LightbulbOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';

export const RESULT_LOOK = {
  PASS: { label: 'Pass', tone: '#16a34a' },
  CONDITIONAL: { label: 'Conditional pass', tone: '#d97706' },
  FAIL: { label: 'Fail', tone: '#dc2626' },
};
export const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

/** A score as a ring, coloured by the result. */
export function ScoreRing({ value, tone, size = 120, label, thickness = 10 }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <Box sx={{ width: size, height: size, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', background: `conic-gradient(${tone} ${v * 3.6}deg, ${alpha(tone, 0.13)} 0deg)` }}>
      <Box sx={{ width: size - thickness * 2, height: size - thickness * 2, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        <Box>
          <Typography sx={{ fontSize: size / 4.2, fontWeight: 950, lineHeight: 1, color: tone }}>{Math.round(v)}%</Typography>
          {label && <Typography sx={{ fontSize: Math.max(10, size / 11), color: 'text.secondary', fontWeight: 700, mt: 0.25 }}>{label}</Typography>}
        </Box>
      </Box>
    </Box>
  );
}

function ModuleBlock({ m }) {
  const tone = m.passed ? '#16a34a' : '#dc2626';
  const d = m.detail || {};
  const lines = [];
  if (d.minor != null) lines.push(`${d.minor} driving fault${d.minor === 1 ? '' : 's'} (max ${d.maxMinor}) · ${d.serious} serious · ${d.dangerous} dangerous`);
  if (d.faulted?.length) lines.push(`Faults on: ${d.faulted.join(', ')}`);
  return (
    <Box sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: alpha(tone, 0.3), bgcolor: alpha(tone, 0.03) }}>
      <Stack direction="row" spacing={1} alignItems="center">
        {m.passed ? <CheckCircleIcon sx={{ color: tone }} /> : <CancelIcon sx={{ color: tone }} />}
        <Typography sx={{ fontSize: 14.5, fontWeight: 900, flex: 1 }}>{m.label}</Typography>
        <Typography sx={{ fontSize: 16, fontWeight: 950, color: tone }}>{Math.round(m.score)}%</Typography>
      </Stack>
      <LinearProgress variant="determinate" value={Math.min(100, m.score)} sx={{ mt: 1, height: 7, borderRadius: 99, bgcolor: alpha(tone, 0.12), '& .MuiLinearProgress-bar': { bgcolor: tone, borderRadius: 99 } }} />
      <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.75 }}>
        {d.maxMinor != null ? `Pass: up to ${d.maxMinor} driving faults, no serious or dangerous fault` : `Pass mark ${m.passMark}%`}
      </Typography>
      {lines.map((l) => <Typography key={l} sx={{ fontSize: 12.5, mt: 0.4 }}>{l}</Typography>)}
    </Box>
  );
}

export default function DriverTestResult({ test, onClose }) {
  if (!test) return null;
  const look = RESULT_LOOK[test.result] || RESULT_LOOK.FAIL;
  const s = test.driverSnapshot || {};
  const modules = Array.isArray(test.modules) ? test.modules : [];
  return (
    <Dialog open={Boolean(test)} onClose={onClose} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
      <Box sx={{ position: 'relative', px: 3, py: 2.5, color: '#fff', background: (t) => `linear-gradient(120deg, ${t.palette.primary.dark}, ${t.palette.primary.main})`, '@media print': { color: '#000', background: 'none' } }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <WorkspacePremiumIcon sx={{ fontSize: 40 }} />
          <Box sx={{ flex: 1 }}>
            <Typography sx={{ fontSize: 12, letterSpacing: '.14em', fontWeight: 800, opacity: 0.85 }}>DRIVER ASSESSMENT · {test.number}</Typography>
            <Typography sx={{ fontSize: 22, fontWeight: 950 }}>Driver Test Result</Typography>
          </Box>
          <IconButton aria-label="Close" onClick={onClose} sx={{ color: 'inherit', '@media print': { display: 'none' } }}><CloseIcon /></IconButton>
        </Stack>
      </Box>
      <DialogContent sx={{ px: 3, py: 2.5 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5} alignItems={{ sm: 'center' }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
            <Avatar src={s.photoUrl || undefined} sx={{ width: 64, height: 64 }}>{(s.name || 'D')[0]}</Avatar>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 19, fontWeight: 950 }} noWrap>{s.name || 'Driver'}</Typography>
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{[s.driverCode, s.licenceNumber && `Licence ${s.licenceNumber}${s.licenceClass ? ` (class ${s.licenceClass})` : ''}`].filter(Boolean).join(' · ')}</Typography>
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{[s.truck && `Truck ${s.truck}`, s.tcName && `TC ${s.tcName}`].filter(Boolean).join(' · ')}</Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={2} alignItems="center">
            <ScoreRing value={test.overallScore} tone={look.tone} label="overall" />
            <Box>
              <Chip label={look.label} sx={{ fontWeight: 900, color: '#fff', bgcolor: look.tone, mb: 0.75 }} />
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Grade</Typography>
              <Typography sx={{ fontSize: 34, fontWeight: 950, lineHeight: 1, color: look.tone }}>{test.grade}</Typography>
            </Box>
          </Stack>
        </Stack>
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mt: 2, color: 'text.secondary', fontSize: 13 }}>
          <Typography sx={{ fontSize: 13 }}>Tested {day(test.testDate)}</Typography>
          {test.location && <Typography sx={{ fontSize: 13 }}>· {test.location}</Typography>}
          {test.vehicleReg && <Typography sx={{ fontSize: 13 }}>· on {test.vehicleReg}</Typography>}
          {test.examinerName && <Typography sx={{ fontSize: 13 }}>· examiner {test.examinerName}</Typography>}
        </Stack>
        <Divider sx={{ my: 2 }} />
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          {modules.map((m) => <ModuleBlock key={m.code} m={m} />)}
        </Box>
        {(test.recommendations || []).length > 0 && (
          <Box sx={{ mt: 2, p: 1.5, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.warning.main, 0.07) }}>
            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.5 }}><LightbulbIcon sx={{ color: 'warning.main', fontSize: 20 }} /><Typography sx={{ fontWeight: 900 }}>Recommendations</Typography></Stack>
            {test.recommendations.map((r) => <Typography key={r} sx={{ fontSize: 13, mt: 0.3 }}>• {r}</Typography>)}
          </Box>
        )}
        {test.remarks && <Typography sx={{ fontSize: 13, mt: 1.5 }}><b>Examiner's remarks:</b> {test.remarks}</Typography>}
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 2 }}>
          <EventIcon sx={{ fontSize: 18, color: look.tone }} />
          <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>Next test by {day(test.nextTestDue)}</Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, '@media print': { display: 'none' } }}>
        <Button startIcon={<PrintIcon />} onClick={() => window.print()} sx={{ textTransform: 'none', fontWeight: 800 }}>Print</Button>
        <Button variant="contained" disableElevation onClick={onClose} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

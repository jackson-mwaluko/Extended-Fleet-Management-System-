/*
 * Driver Tests — practical driver tests: driving, reversing, parking and
 * manoeuvring, each marked on a fault sheet.
 *   mode "sheq"   SHEQ (and TM / OM) test drivers here
 *   mode "fleet"  TCs, Compliance and managers see the scores of their drivers
 *
 * A banner with the call to test a driver; the four skills with their average
 * score and pass rate; the tests as cards (score ring, result, a bar per
 * skill); beside them the top drivers and the drivers due for a re-test.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Avatar, Box, Button, ButtonBase, Chip, InputAdornment, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import SearchIcon from '@mui/icons-material/Search';
import EmojiEventsIcon from '@mui/icons-material/EmojiEventsOutlined';
import EventRepeatIcon from '@mui/icons-material/EventRepeatOutlined';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import UndoIcon from '@mui/icons-material/UndoRounded';
import LocalParkingIcon from '@mui/icons-material/LocalParkingRounded';
import SyncAltIcon from '@mui/icons-material/SyncAltRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import DriverTestWizard from '../../components/sheq/DriverTestWizard.jsx';
import DriverTestResult, { RESULT_LOOK, ScoreRing, day } from '../../components/sheq/DriverTestResult.jsx';

const TESTERS = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'];
const FILTERS = [['', 'All'], ['PASS', 'Passed'], ['CONDITIONAL', 'Conditional'], ['FAIL', 'Failed'], ['DUE', 'Re-test due']];
export const SKILLS = [
  { code: 'DRIVING', label: 'Driving', icon: RouteIcon, tone: '#4f46e5' },
  { code: 'REVERSING', label: 'Reversing', icon: UndoIcon, tone: '#0891b2' },
  { code: 'PARKING', label: 'Parking', icon: LocalParkingIcon, tone: '#0d9488' },
  { code: 'MANOEUVRING', label: 'Manoeuvring', icon: SyncAltIcon, tone: '#7c3aed' },
];
const card = { borderRadius: '20px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', boxShadow: '0 16px 34px -30px rgba(15,23,42,.55)' };
const soon = () => Date.now() + 30 * 86400000;

/** Average score and pass rate of each skill across the tests. Exported for the tests. */
export function skillFigures(rows) {
  return SKILLS.map((s) => {
    const marks = rows.flatMap((t) => (Array.isArray(t.modules) ? t.modules : []).filter((m) => m.code === s.code));
    return {
      ...s,
      tested: marks.length,
      average: marks.length ? Math.round(marks.reduce((n, m) => n + Number(m.score || 0), 0) / marks.length) : null,
      passRate: marks.length ? Math.round((marks.filter((m) => m.passed).length / marks.length) * 100) : null,
    };
  });
}

/** Each driver's latest test. Exported for the tests. */
export function latestPerDriver(rows) {
  const by = new Map();
  for (const t of rows) if (!by.has(t.driverId) || new Date(t.testDate) > new Date(by.get(t.driverId).testDate)) by.set(t.driverId, t);
  return [...by.values()];
}

function SkillCard({ s }) {
  const Icon = s.icon;
  return (
    <Box sx={{ ...card, p: 2, position: 'relative', overflow: 'hidden' }}>
      <Box sx={{ position: 'absolute', right: -26, top: -26, width: 96, height: 96, borderRadius: '50%', bgcolor: alpha(s.tone, 0.07) }} />
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ position: 'relative' }}>
        <ScoreRing value={s.average ?? 0} tone={s.tone} size={70} thickness={7} />
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Icon sx={{ fontSize: 20, color: s.tone }} />
            <Typography sx={{ fontSize: 16, fontWeight: 900 }}>{s.label}</Typography>
          </Stack>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.25 }}>{s.tested ? `${s.passRate}% pass · ${s.tested} tested` : 'Not tested yet'}</Typography>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>average score</Typography>
        </Box>
      </Stack>
    </Box>
  );
}

export function TestCard({ t, onOpen }) {
  const look = RESULT_LOOK[t.result] || RESULT_LOOK.FAIL;
  const s = t.driverSnapshot || {};
  const due = t.nextTestDue && new Date(t.nextTestDue) <= soon();
  const marks = Array.isArray(t.modules) ? t.modules : [];
  return (
    <ButtonBase onClick={() => onOpen(t)} sx={{ ...card, display: 'block', textAlign: 'left', width: '100%', p: 0, overflow: 'hidden', transition: 'transform .15s, box-shadow .15s', '&:hover': { transform: 'translateY(-2px)', boxShadow: '0 20px 34px -24px rgba(15,23,42,.6)' } }}>
      <Box sx={{ height: 5, bgcolor: look.tone }} />
      <Box sx={{ p: 1.75 }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Avatar src={s.photoUrl || undefined} sx={{ width: 48, height: 48, border: `2px solid ${alpha(look.tone, 0.5)}` }}>{(s.name || 'D')[0]}</Avatar>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 15, fontWeight: 900 }} noWrap>{s.name || 'Driver'}</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{[t.number, day(t.testDate)].join(' · ')}</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{[s.truck, s.tcName && `TC ${s.tcName}`].filter(Boolean).join(' · ') || 'No truck'}</Typography>
          </Box>
          <ScoreRing value={t.overallScore} tone={look.tone} size={64} thickness={6} />
        </Stack>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 0.75, mt: 1.5 }}>
          {SKILLS.map((sk) => {
            const m = marks.find((x) => x.code === sk.code);
            const Icon = sk.icon;
            const tone = !m ? '#94a3b8' : m.passed ? '#16a34a' : '#dc2626';
            return (
              <Tooltip key={sk.code} title={m ? `${sk.label}: ${Math.round(m.score)}% · ${m.detail?.minor ?? 0} driving, ${m.detail?.serious ?? 0} serious, ${m.detail?.dangerous ?? 0} dangerous` : `${sk.label}: not tested`}>
                <Box sx={{ p: 0.75, borderRadius: '11px', textAlign: 'center', bgcolor: alpha(tone, 0.08) }}>
                  <Icon sx={{ fontSize: 17, color: tone }} />
                  <Typography sx={{ fontSize: 13, fontWeight: 900, color: tone, lineHeight: 1.2 }}>{m ? `${Math.round(m.score)}%` : '—'}</Typography>
                  <Typography sx={{ fontSize: 10, color: 'text.secondary', fontWeight: 700 }} noWrap>{sk.label}</Typography>
                </Box>
              </Tooltip>
            );
          })}
        </Box>
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 1.25 }}>
          <Chip size="small" label={look.label} sx={{ fontWeight: 900, color: '#fff', bgcolor: look.tone }} />
          <Chip size="small" label={`Grade ${t.grade}`} sx={{ fontWeight: 900 }} />
          <Box sx={{ flex: 1 }} />
          <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: due ? '#dc2626' : 'text.secondary' }}>{due ? 'Re-test ' : 'Next '}{day(t.nextTestDue)}</Typography>
        </Stack>
      </Box>
    </ButtonBase>
  );
}

function SideList({ icon: Icon, tone, title, sub, rows, empty, right, onOpen }) {
  return (
    <Box sx={{ ...card, p: 2 }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', color: tone, bgcolor: alpha(tone, 0.12) }}><Icon sx={{ fontSize: 20 }} /></Box>
        <Box><Typography sx={{ fontSize: 15.5, fontWeight: 900 }}>{title}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{sub}</Typography></Box>
      </Stack>
      {!rows.length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{empty}</Typography> : (
        <Stack spacing={0.5}>
          {rows.map((t, i) => {
            const s = t.driverSnapshot || {};
            return (
              <ButtonBase key={t.id} onClick={() => onOpen(t)} sx={{ justifyContent: 'flex-start', gap: 1.1, p: 0.75, borderRadius: '12px', '&:hover': { bgcolor: (th) => alpha(th.palette.text.primary, 0.04) } }}>
                <Typography sx={{ width: 18, fontSize: 12.5, fontWeight: 900, color: 'text.secondary' }}>{i + 1}</Typography>
                <Avatar src={s.photoUrl || undefined} sx={{ width: 32, height: 32 }}>{(s.name || 'D')[0]}</Avatar>
                <Box sx={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 800 }} noWrap>{s.name || 'Driver'}</Typography>
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{s.tcName ? `TC ${s.tcName}` : s.truck || ''}</Typography>
                </Box>
                {right(t)}
              </ButtonBase>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}

export default function DriverTests({ mode = 'sheq' }) {
  const { toast } = useToast();
  const { user } = useAuth() || {};
  const [params, setParams] = useSearchParams();
  const canTest = mode === 'sheq' && TESTERS.includes(user?.role);
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [wizard, setWizard] = useState(false);
  const [open, setOpen] = useState(null);
  const base = mode === 'sheq' ? '/sheq/driver-tests' : '/fleet/driver-tests';

  const load = useCallback(async () => {
    try { const { data: r } = await api.get(base, { _silent: true }); setData(r.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load the driver tests'); setData({ rows: [], figures: {} }); }
  }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  // ?test=<id> (from a notification) opens that result.
  useEffect(() => {
    const id = params.get('test');
    if (!id || !data) return;
    const found = data.rows.find((r) => r.id === id);
    if (found) setOpen(found);
    else api.get(`/fleet/driver-tests/${id}`, { _silent: true }).then(({ data: r }) => setOpen(r.data)).catch(() => {});
    const next = new URLSearchParams(params); next.delete('test'); setParams(next, { replace: true });
  }, [params, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = data?.rows || [];
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((t) => {
      if (filter === 'DUE' && !(t.nextTestDue && new Date(t.nextTestDue) <= soon())) return false;
      if (filter && filter !== 'DUE' && t.result !== filter) return false;
      const s = t.driverSnapshot || {};
      return !q || [t.number, s.name, s.licenceNumber, s.truck, s.tcName, s.driverCode].some((x) => String(x || '').toLowerCase().includes(q));
    });
  }, [all, filter, search]);
  const skills = useMemo(() => skillFigures(all), [all]);
  const latest = useMemo(() => latestPerDriver(all), [all]);
  const top = [...latest].filter((t) => t.result !== 'FAIL').sort((a, b) => b.overallScore - a.overallScore).slice(0, 5);
  const due = [...latest].filter((t) => t.nextTestDue && new Date(t.nextTestDue) <= soon()).sort((a, b) => new Date(a.nextTestDue) - new Date(b.nextTestDue)).slice(0, 6);
  const f = data?.figures || {};

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 }, maxWidth: 1500, mx: 'auto' }}>
      {/* ── Banner ── */}
      <Box sx={{ position: 'relative', overflow: 'hidden', borderRadius: '26px', px: { xs: 2.5, md: 4 }, py: { xs: 2.5, md: 3.25 }, mb: 2, color: '#fff', background: (t) => `linear-gradient(115deg, ${t.palette.primary.dark} 0%, ${t.palette.primary.main} 70%)` }}>
        <Box sx={{ position: 'absolute', right: -90, bottom: -140, width: 480, height: 260, borderRadius: '50%', bgcolor: 'rgba(255,255,255,.08)' }} />
        <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ position: 'absolute', right: { md: 40, lg: 70 }, bottom: -8, height: { md: 150, lg: 170 }, display: { xs: 'none', md: 'block' }, pointerEvents: 'none', filter: 'drop-shadow(0 16px 20px rgba(0,0,0,.35))' }} />
        <Box sx={{ position: 'relative', maxWidth: { md: '58%' } }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ opacity: 0.9 }}>
            <FactCheckIcon sx={{ fontSize: 20 }} />
            <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: '.14em' }}>{mode === 'sheq' ? 'SHEQ · DRIVER TESTS' : 'DRIVER TEST SCORES'}</Typography>
          </Stack>
          <Typography sx={{ fontSize: { xs: 24, md: 30 }, fontWeight: 950, lineHeight: 1.15, mt: 0.75 }}>
            {mode === 'sheq' ? 'Test your drivers on the road' : 'How your drivers scored'}
          </Typography>
          <Typography sx={{ fontSize: 14, opacity: 0.9, mt: 0.5 }}>Driving, reversing, parking and manoeuvring — marked for driving, serious and dangerous faults, like an international driving test.</Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
            {[
              [`${f.tests ?? 0} tests`, null],
              [`${f.passRate == null ? '—' : `${f.passRate}%`} pass rate`, null],
              [`${f.average == null ? '—' : `${f.average}%`} average`, null],
              [`${f.dueRetest ?? 0} re-test due`, f.dueRetest ? '#fde68a' : null],
            ].map(([label, color]) => (
              <Box key={label} component="span" sx={{ px: 1.25, py: 0.5, borderRadius: 99, fontSize: 13, fontWeight: 850, bgcolor: 'rgba(255,255,255,.16)', color: color || '#fff', border: '1px solid rgba(255,255,255,.2)' }}>{data ? label : '…'}</Box>
            ))}
          </Stack>
          <Stack direction="row" spacing={1} sx={{ mt: 2.25 }}>
            {canTest && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setWizard(true)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 900, height: 42, px: 2.5, color: 'primary.main', bgcolor: '#fff', '&:hover': { bgcolor: 'rgba(255,255,255,.9)' } }}>Test a driver</Button>}
            <Button startIcon={<RefreshIcon />} onClick={load} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 42, color: '#fff', border: '1px solid rgba(255,255,255,.35)' }}>Refresh</Button>
          </Stack>
        </Box>
      </Box>

      {/* ── The four skills ── */}
      <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(4, minmax(0,1fr))' } }}>
        {!data ? [0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={104} sx={{ borderRadius: '20px' }} />) : skills.map((s) => <SkillCard key={s.code} s={s} />)}
      </Box>

      <Box sx={{ display: 'grid', gap: 2, alignItems: 'start', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0,1fr) 320px' } }}>
        {/* ── The tests ── */}
        <Box>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
            <TextField size="small" placeholder="Search driver, licence, truck, TC or test number…" value={search} onChange={(e) => setSearch(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px', bgcolor: 'background.paper' } }} sx={{ flex: '1 1 280px' }} />
            <Stack direction="row" spacing={0.5} sx={{ overflowX: 'auto' }}>
              {FILTERS.map(([k, label]) => {
                const on = filter === k;
                return <ButtonBase key={k || 'all'} onClick={() => setFilter(k)} aria-pressed={on} sx={{ px: 1.25, py: 0.7, borderRadius: '10px', fontSize: 12.5, fontWeight: 800, flexShrink: 0, border: '1px solid', borderColor: on ? 'primary.main' : 'divider', color: on ? '#fff' : 'text.primary', bgcolor: on ? 'primary.main' : 'background.paper' }}>{label}</ButtonBase>;
              })}
            </Stack>
          </Stack>
          {!data ? <Skeleton variant="rounded" height={240} sx={{ borderRadius: '20px' }} /> : !rows.length ? (
            <Stack alignItems="center" spacing={1} sx={{ ...card, py: 7, textAlign: 'center' }}>
              <FactCheckIcon sx={{ fontSize: 42, color: 'text.disabled' }} />
              <Typography sx={{ fontWeight: 900, fontSize: 16 }}>{all.length ? 'No tests match' : 'No driver tests yet'}</Typography>
              <Typography sx={{ fontSize: 13, color: 'text.secondary', maxWidth: 420 }}>{canTest ? 'Test a driver on driving, reversing, parking and manoeuvring. The score goes to their TC, Compliance and the driver.' : 'Tests SHEQ records for your drivers show here.'}</Typography>
              {canTest && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setWizard(true)} sx={{ mt: 1, borderRadius: '12px', textTransform: 'none', fontWeight: 900 }}>Test a driver</Button>}
            </Stack>
          ) : (
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))' }}>
              {rows.map((t) => <TestCard key={t.id} t={t} onOpen={setOpen} />)}
            </Box>
          )}
        </Box>

        {/* ── Side: top drivers, re-tests due ── */}
        <Stack spacing={2}>
          <SideList icon={EmojiEventsIcon} tone="#ca8a04" title="Top drivers" sub="Best latest scores" rows={top} empty="No passed tests yet." onOpen={setOpen}
            right={(t) => <Typography sx={{ fontSize: 13.5, fontWeight: 950, color: (RESULT_LOOK[t.result] || RESULT_LOOK.PASS).tone }}>{Math.round(t.overallScore)}%</Typography>} />
          <SideList icon={EventRepeatIcon} tone="#dc2626" title="Re-test due" sub="Next test within 30 days" rows={due} empty="Nobody is due a re-test." onOpen={setOpen}
            right={(t) => <Typography sx={{ fontSize: 12, fontWeight: 850, color: new Date(t.nextTestDue) < new Date() ? '#dc2626' : '#d97706', whiteSpace: 'nowrap' }}>{day(t.nextTestDue)}</Typography>} />
        </Stack>
      </Box>

      {canTest && <DriverTestWizard open={wizard} onClose={() => setWizard(false)} onSaved={(t) => { load(); setOpen(t); }} />}
      <DriverTestResult test={open} onClose={() => setOpen(null)} />
    </Box>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, InputAdornment, Skeleton, Stack, TextField, Typography, alpha } from '@mui/material';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import GavelRoundedIcon from '@mui/icons-material/GavelRounded';
import LocalPoliceRoundedIcon from '@mui/icons-material/LocalPoliceRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import BadgeRoundedIcon from '@mui/icons-material/BadgeRounded';
import FilterAltRoundedIcon from '@mui/icons-material/FilterAltRounded';
import { api } from '../../api/client.js';
import { pretty } from '../fleet/_shared.js';
import { Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { SheqShell } from './_ui.jsx';
import { EmptyQueue, Kpi, Pill, PillTabs, RecordCard, pillBtnSx } from './sheqDeck.jsx';

const PAGE = 60;
const scoreTone = (s) => (s == null ? 'info' : s >= 80 ? 'success' : s >= 60 ? 'warning' : 'error');
const initials = (name) => String(name || '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const driverRisky = (r) => (r.safetyScore != null && r.safetyScore < 60) || r.violations >= 5 || r.criticalPatrolFindings > 0 || r.openCases > 0;
const truckRisky = (r) => r.openCases > 0 || r.criticalPatrolFindings > 0 || r.openWorkshopJobs > 0 || r.violations > 0;
const riskRank = (r) => (r.criticalPatrolFindings || 0) * 100 + (r.openCases || 0) * 50 + (r.violations || 0) * 5 + (r.openWorkshopJobs || 0) * 10 + (r.safetyScore != null ? (100 - r.safetyScore) : 0);

function ScoreBadge({ score }) {
  const d = useDeck();
  const c = d.tone(scoreTone(score));
  return (
    <Box sx={{ width: 58, textAlign: 'center' }}>
      <Box sx={{ mx: 'auto', width: 48, height: 48, borderRadius: '16px', display: 'grid', placeItems: 'center', color: c, bgcolor: alpha(c, d.dark ? 0.2 : 0.1), fontWeight: 800, fontSize: d.fs(score == null ? 12 : 17), fontVariantNumeric: 'tabular-nums' }}>
        {score == null ? 'N/A' : score}
      </Box>
      <Typography sx={{ mt: 0.3, fontSize: d.fs(10), fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.06em' }}>score</Typography>
    </Box>
  );
}

export default function SheqFleetSafety() {
  const d = useDeck();
  const navigate = useNavigate();
  const [tab, setTab] = useState('drivers');
  const [drivers, setDrivers] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [riskOnly, setRiskOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const load = () => {
    setLoading(true);
    return Promise.all([api.get('/sheq/fleet-safety/drivers'), api.get('/sheq/fleet-safety/vehicles')])
      .then(([dr, v]) => { setDrivers(dr.data.data || []); setVehicles(v.data.data || []); })
      .catch(() => {})
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);
  useEffect(() => { setLimit(PAGE); }, [tab, q, riskOnly]);

  const highRisk = drivers.filter(driverRisky).length;
  const truckAlerts = vehicles.filter(truckRisky).length;
  const openCases = drivers.reduce((a, r) => a + (r.openCases || 0), 0) + vehicles.reduce((a, r) => a + (r.openCases || 0), 0);
  const patrol = drivers.reduce((a, r) => a + (r.criticalPatrolFindings || 0), 0);

  const rows = useMemo(() => {
    const src = tab === 'drivers' ? drivers : vehicles;
    const s = q.trim().toLowerCase();
    return src
      .filter((r) => !riskOnly || (tab === 'drivers' ? driverRisky(r) : truckRisky(r)))
      .filter((r) => !s || [r.name, r.licenceNumber, r.phone, r.registrationNumber, r.make, r.model, r.opStatus, r.status].filter(Boolean).join(' ').toLowerCase().includes(s))
      .sort((a, b) => riskRank(b) - riskRank(a));
  }, [tab, drivers, vehicles, q, riskOnly]);

  const licence = (r) => {
    if (!r.licenceExpiry) return null;
    const days = Math.ceil((new Date(r.licenceExpiry) - Date.now()) / 864e5);
    if (days < 0) return <Pill color={d.tone('error')} icon={BadgeRoundedIcon}>Licence expired</Pill>;
    if (days <= 30) return <Pill color={d.tone('warning')} icon={BadgeRoundedIcon}>Licence {days}d left</Pill>;
    return null;
  };
  const count = (n, label, icon, tone) => (n > 0 ? <Pill color={d.tone(tone)} icon={icon}>{n} {label}</Pill> : null);

  return (
    <SheqShell
      title="Driver & truck safety"
      subtitle={loading ? 'Reading drivers and trucks…' : `${drivers.length} drivers · ${vehicles.length} trucks · ${highRisk} drivers and ${truckAlerts} trucks need attention`}
      status={!loading && <StatusPill label={highRisk + truckAlerts ? `${highRisk + truckAlerts} at risk` : 'All clear'} tone={highRisk + truckAlerts ? 'warning' : 'success'} pulse={!!(highRisk + truckAlerts)} />}
      refreshing={loading}
      onRefresh={load}
      refreshLabel="Refresh fleet safety"
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        {loading ? [0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={118} sx={{ borderRadius: '22px' }} />) : (
          <>
            <Kpi delay={0} icon={PersonRoundedIcon} tone="info" label="Drivers" value={drivers.length} hint="Active drivers" selected={tab === 'drivers' && !riskOnly} onClick={() => { setTab('drivers'); setRiskOnly(false); }} />
            <Kpi delay={45} icon={WarningAmberRoundedIcon} tone={highRisk ? 'error' : 'success'} label="Drivers at risk" value={highRisk} hint="Low score, violations, cases or patrol findings" selected={tab === 'drivers' && riskOnly} onClick={() => { setTab('drivers'); setRiskOnly(true); }} />
            <Kpi delay={90} icon={LocalShippingRoundedIcon} tone={truckAlerts ? 'warning' : 'success'} label="Trucks needing attention" value={truckAlerts} hint="Open cases, patrol or workshop" selected={tab === 'vehicles' && riskOnly} onClick={() => { setTab('vehicles'); setRiskOnly(true); }} />
            <Kpi delay={135} icon={ReportProblemRoundedIcon} tone={openCases ? 'warning' : 'success'} label="Open safety cases" value={openCases} hint={`${patrol} critical road patrol findings`} />
          </>
        )}
      </Box>

      <Glass>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <PillTabs value={tab} onChange={setTab} tabs={[
              { key: 'drivers', label: 'Drivers', count: drivers.length },
              { key: 'vehicles', label: 'Trucks', count: vehicles.length },
            ]} />
            <Button size="small" variant={riskOnly ? 'contained' : 'outlined'} color="warning" disableElevation startIcon={<FilterAltRoundedIcon />} onClick={() => setRiskOnly((v) => !v)} sx={pillBtnSx}>
              Only at risk
            </Button>
          </Stack>
          <TextField size="small" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === 'drivers' ? 'Search name, licence, phone…' : 'Search registration, make…'}
            inputProps={{ 'aria-label': 'Search' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon sx={{ fontSize: 18 }} /></InputAdornment> }}
            sx={{ width: { xs: '100%', md: 280 }, flexShrink: 0, '& .MuiOutlinedInput-root': { height: 38, borderRadius: 999 } }} />
        </Stack>

        <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
          {loading ? [0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={84} sx={{ borderRadius: '18px' }} />)
            : !rows.length ? (
              <EmptyQueue icon={q || riskOnly ? SearchRoundedIcon : PersonRoundedIcon}
                title={q || riskOnly ? 'Nobody matches' : tab === 'drivers' ? 'No drivers yet' : 'No trucks yet'}
                text={riskOnly ? 'Nobody is at risk right now.' : q ? 'Try another search.' : ''} />
            ) : (
              <>
                {rows.slice(0, limit).map((r, i) => (tab === 'drivers' ? (
                  <RecordCard
                    key={r.id}
                    index={i}
                    accent={d.tone(driverRisky(r) ? scoreTone(r.safetyScore ?? 40) : 'success')}
                    onClick={() => navigate(`/fleet/drivers/${r.id}/360`)}
                    meta={(
                      <>
                        <Box sx={{ width: 26, height: 26, borderRadius: '9px', display: 'grid', placeItems: 'center', fontSize: d.fs(11), fontWeight: 800, color: d.navy, bgcolor: alpha(d.navy, 0.1) }}>{initials(r.name)}</Box>
                        <Pill color={r.opStatus === 'AVAILABLE' || r.opStatus === 'ON_TRIP' ? d.tone('success') : d.tone('warning')}>{pretty(r.opStatus || 'UNKNOWN')}</Pill>
                        {r.licenceNumber && <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>Licence {r.licenceNumber}</Typography>}
                      </>
                    )}
                    title={r.name}
                    pills={(
                      <>
                        {count(r.violations, r.violations === 1 ? 'violation' : 'violations', GavelRoundedIcon, 'warning')}
                        {count(r.openCases, r.openCases === 1 ? 'open case' : 'open cases', ReportProblemRoundedIcon, 'error')}
                        {count(r.criticalPatrolFindings, 'patrol findings', LocalPoliceRoundedIcon, 'error')}
                        {licence(r)}
                        {!driverRisky(r) && !licence(r) && <Pill color={d.tone('success')}>No safety issues</Pill>}
                      </>
                    )}
                    actions={<ScoreBadge score={r.safetyScore} />}
                  />
                ) : (
                  <RecordCard
                    key={r.id}
                    index={i}
                    accent={truckRisky(r) ? d.tone(r.criticalPatrolFindings || r.openCases ? 'error' : 'warning') : d.tone('success')}
                    onClick={() => navigate(`/fleet/vehicles/${r.id}`)}
                    meta={(
                      <>
                        <Pill color={d.navy} icon={LocalShippingRoundedIcon}>{r.registrationNumber}</Pill>
                        <Pill color={r.status === 'AVAILABLE' ? d.tone('success') : d.tone('warning')}>{pretty(r.status)}</Pill>
                      </>
                    )}
                    title={[r.make, r.model].filter(Boolean).join(' ') || r.registrationNumber}
                    pills={(
                      <>
                        {count(r.openCases, r.openCases === 1 ? 'open case' : 'open cases', ReportProblemRoundedIcon, 'error')}
                        {count(r.criticalPatrolFindings, 'patrol findings', LocalPoliceRoundedIcon, 'error')}
                        {count(r.openWorkshopJobs, r.openWorkshopJobs === 1 ? 'workshop job' : 'workshop jobs', BuildRoundedIcon, 'warning')}
                        {count(r.violations, r.violations === 1 ? 'violation' : 'violations', GavelRoundedIcon, 'warning')}
                        {!truckRisky(r) && <Pill color={d.tone('success')}>No safety issues</Pill>}
                      </>
                    )}
                  />
                )))}
                {rows.length > limit && (
                  <Button onClick={() => setLimit((x) => x + PAGE)} sx={{ ...pillBtnSx, alignSelf: 'center', mt: 1 }}>
                    Show more ({rows.length - limit} left)
                  </Button>
                )}
              </>
            )}
        </Stack>
      </Glass>
    </SheqShell>
  );
}

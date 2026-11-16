import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, InputAdornment, MenuItem, Pagination, Skeleton, Stack, TextField, Typography, alpha } from '@mui/material';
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
import { EmptyQueue, Kpi, LeadPicture, Pill, PillTabs, RecordCard, ScoreRing, pillBtnSx } from './sheqDeck.jsx';
import { DRIVER_AVATAR } from '../../components/compliance/TruckComplianceBoard.jsx';
import { TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import HealthAndSafetyOutlinedIcon from '@mui/icons-material/HealthAndSafetyOutlined';

const PAGE_SIZES = [25, 50, 100];
const scoreTone = (s) => (s == null ? 'info' : s >= 80 ? 'success' : s >= 60 ? 'warning' : 'error');
const driverRisky = (r) => (r.safetyScore != null && r.safetyScore < 60) || r.violations >= 5 || r.criticalPatrolFindings > 0 || r.openCases > 0;
const truckRisky = (r) => r.openCases > 0 || r.criticalPatrolFindings > 0 || r.openWorkshopJobs > 0 || r.violations > 0;
const riskRank = (r) => (r.criticalPatrolFindings || 0) * 100 + (r.openCases || 0) * 50 + (r.violations || 0) * 5 + (r.openWorkshopJobs || 0) * 10 + (r.safetyScore != null ? (100 - r.safetyScore) : 0);

export default function SheqFleetSafety() {
  const d = useDeck();
  const navigate = useNavigate();
  const [tab, setTab] = useState('drivers');
  const [drivers, setDrivers] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [riskOnly, setRiskOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  const load = () => {
    setLoading(true);
    return Promise.all([api.get('/sheq/fleet-safety/drivers'), api.get('/sheq/fleet-safety/vehicles')])
      .then(([dr, v]) => { setDrivers(dr.data.data || []); setVehicles(v.data.data || []); })
      .catch(() => {})
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);
  useEffect(() => { setPage(1); }, [tab, q, riskOnly, perPage]);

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
      title="Driver & Truck Safety"
      icon={HealthAndSafetyOutlinedIcon}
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
            sx={{ width: { xs: '100%', md: 280 }, flexShrink: 0, '& .MuiOutlinedInput-root': { height: 38, borderRadius: '12px' } }} />
        </Stack>

        {/* The rows scroll inside the card; the footer pages through them. */}
        <Stack spacing={0.9} sx={{ px: { xs: 1.25, sm: 1.75 }, pt: 0.5, pb: 1.25, maxHeight: { xs: 560, md: 'max(420px, calc(100vh - 380px))' }, overflowY: 'auto', '& > *': { flexShrink: 0 } }}>
          {loading ? [0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={84} sx={{ borderRadius: '18px' }} />)
            : !rows.length ? (
              <EmptyQueue icon={q || riskOnly ? SearchRoundedIcon : PersonRoundedIcon}
                title={q || riskOnly ? 'Nobody matches' : tab === 'drivers' ? 'No drivers yet' : 'No trucks yet'}
                text={riskOnly ? 'Nobody is at risk right now.' : q ? 'Try another search.' : ''} />
            ) : (
              <>
                {rows.slice((page - 1) * perPage, page * perPage).map((r, i) => (tab === 'drivers' ? (
                  <RecordCard
                    key={r.id}
                    index={i}
                    accent={d.tone(driverRisky(r) ? scoreTone(r.safetyScore ?? 40) : 'success')}
                    onClick={() => navigate(`/fleet/drivers/${r.id}/360`)}
                    lead={<LeadPicture src={DRIVER_AVATAR} ring={d.tone(driverRisky(r) ? scoreTone(r.safetyScore ?? 40) : 'success')} />}
                    meta={(
                      <>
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
                    actions={<ScoreRing score={r.safetyScore} />}
                  />
                ) : (
                  <RecordCard
                    key={r.id}
                    index={i}
                    accent={truckRisky(r) ? d.tone(r.criticalPatrolFindings || r.openCases ? 'error' : 'warning') : d.tone('success')}
                    onClick={() => navigate(`/fleet/vehicles/${r.id}`)}
                    lead={<LeadPicture src={TRACTOR_PICTURE} contain size={48} />}
                    meta={(
                      <>
                        <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{r.registrationNumber}</Typography>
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
              </>
            )}
        </Stack>
        {!loading && rows.length > 0 && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.25, borderTop: '1px solid', borderColor: 'divider' }}>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
              Showing {(page - 1) * perPage + 1} – {Math.min(page * perPage, rows.length)} of {rows.length} {tab === 'drivers' ? 'drivers' : 'trucks'}
            </Typography>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Rows per page:</Typography>
              <TextField select size="small" value={perPage} onChange={(e) => setPerPage(Number(e.target.value))} sx={{ width: 84 }} inputProps={{ 'aria-label': 'Rows per page' }} InputProps={{ sx: { borderRadius: '10px' } }}>
                {PAGE_SIZES.map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
              </TextField>
              <Pagination count={Math.max(1, Math.ceil(rows.length / perPage))} page={page} onChange={(_e, v) => setPage(v)} color="primary" shape="rounded" size="small" />
            </Stack>
          </Stack>
        )}
      </Glass>
    </SheqShell>
  );
}

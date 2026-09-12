import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Card, Chip, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import PersonIcon from '@mui/icons-material/PersonOutline';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import SearchIcon from '@mui/icons-material/SearchOutlined';
import ShieldIcon from '@mui/icons-material/ShieldOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, SheqStatStrip, SheqQueueTabs, SheqDeskTable, sheqChipSx } from './_ui.jsx';

const scoreColor = (s) => (s == null ? 'default' : s >= 80 ? 'success' : s >= 60 ? 'warning' : 'error');

export default function SheqFleetSafety() {
  const navigate = useNavigate();
  const [tab, setTab] = useState('drivers');
  const [drivers, setDrivers] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [q, setQ] = useState('');

  useEffect(() => {
    Promise.all([api.get('/sheq/fleet-safety/drivers'), api.get('/sheq/fleet-safety/vehicles')])
      .then(([d, v]) => { setDrivers(d.data.data || []); setVehicles(v.data.data || []); })
      .catch(() => {});
  }, []);

  const rows = useMemo(() => {
    const src = tab === 'drivers' ? drivers : vehicles;
    const s = q.toLowerCase();
    return src.filter((r) => !s || JSON.stringify(r).toLowerCase().includes(s));
  }, [tab, drivers, vehicles, q]);

  const highRisk = drivers.filter((d) => (d.safetyScore != null && d.safetyScore < 60) || d.violations >= 5 || d.criticalPatrolFindings > 0).length;
  const vehicleAlerts = vehicles.filter((v) => v.openCases || v.criticalPatrolFindings || v.openWorkshopJobs).length;
  const openCases = drivers.reduce((a, d) => a + (d.openCases || 0), 0);

  const tabs = [
    { key: 'drivers', label: 'Driver Safety', count: drivers.length },
    { key: 'vehicles', label: 'Truck Safety', count: vehicles.length },
  ];

  return (
    <SheqShell icon={ShieldIcon} title="Fleet Safety">
      <SheqStatStrip
        items={[
          { label: 'Drivers', value: drivers.length, icon: PersonIcon, color: 'primary' },
          { label: 'High-risk drivers', value: highRisk, icon: WarningIcon, color: 'error', status: highRisk ? 'critical' : undefined, onClick: () => setTab('drivers') },
          { label: 'Vehicle alerts', value: vehicleAlerts, icon: LocalShippingIcon, color: 'warning', status: vehicleAlerts ? 'warning' : undefined, onClick: () => setTab('vehicles') },
          { label: 'Linked cases', value: openCases, icon: ReportProblemIcon, color: 'secondary' },
        ]}
      />

      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <SheqQueueTabs
          tabs={tabs}
          value={tab}
          onChange={setTab}
          action={(
            <TextField
              size="small"
              placeholder="Search…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              sx={{ width: { xs: 140, sm: 200 }, '& .MuiOutlinedInput-root': { borderRadius: 1 } }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon sx={{ fontSize: 18, opacity: 0.5 }} /></InputAdornment> }}
            />
          )}
        />
        {!rows.length ? (
          <Box sx={{ p: 3 }}><EmptyState title="No profiles" subtitle="" /></Box>
        ) : tab === 'drivers' ? (
          <SheqDeskTable
            headers={['Driver', 'Score', 'Violations', 'Cases', 'Patrol', 'Status']}
            columnWidths={['22%', '12%', '11%', '10%', '12%', '14%']}
            rows={rows}
            maxHeight={560}
            renderRow={(r) => [
              <Box key="driver" sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word' }}>{r.name}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, lineHeight: 1.4, wordBreak: 'break-word', display: 'block', mt: 0.2 }}>{r.licenceNumber || '—'}</Typography>
              </Box>,
              <Chip size="small" label={r.safetyScore == null ? 'N/A' : `${r.safetyScore}/100`} sx={sheqChipSx(scoreColor(r.safetyScore))} />,
              <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.violations}</Typography>,
              <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.openCases}</Typography>,
              <Chip size="small" label={r.criticalPatrolFindings} sx={sheqChipSx(r.criticalPatrolFindings ? 'error' : 'default')} />,
              <Typography variant="caption" fontWeight={700}>{pretty(r.opStatus)}</Typography>,
            ]}
          />
        ) : (
          <SheqDeskTable
            headers={['Truck', 'Status', 'Violations', 'Cases', 'Patrol', 'Workshop']}
            columnWidths={['22%', '12%', '11%', '10%', '12%', '12%']}
            rows={rows}
            maxHeight={560}
            onRowClick={(r) => navigate(`/fleet/vehicles/${r.id}`)}
            renderRow={(r) => [
              <Box key="truck" sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word' }}>{r.registrationNumber}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, lineHeight: 1.4, wordBreak: 'break-word', display: 'block', mt: 0.2 }}>{[r.make, r.model].filter(Boolean).join(' ') || '—'}</Typography>
              </Box>,
              <Chip size="small" label={pretty(r.status)} sx={sheqChipSx('default')} />,
              <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.violations}</Typography>,
              <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.openCases}</Typography>,
              <Chip size="small" label={r.criticalPatrolFindings} sx={sheqChipSx(r.criticalPatrolFindings ? 'error' : 'default')} />,
              <Chip size="small" label={r.openWorkshopJobs} sx={sheqChipSx(r.openWorkshopJobs ? 'warning' : 'default')} />,
            ]}
          />
        )}
      </Card>
    </SheqShell>
  );
}

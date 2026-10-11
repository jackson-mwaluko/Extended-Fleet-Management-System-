import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Card, CardContent, Chip, Divider, Grid, Stack, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import SummarizeIcon from '@mui/icons-material/SummarizeOutlined';
import { api } from '../../api/client.js';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { blobErrorMessage, downloadBlob } from '../../utils/downloadBlob.js';
import { pageSx, softCard } from './_ui.jsx';
import { Deck, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

const reports = [
  { key: 'trip-safety', title: 'Trip Safety & Driver Performance', group: 'Safety & Compliance', period: true },
  { key: 'truck-compliance', title: 'Truck Compliance Register', group: 'Safety & Compliance', complianceOwnerType: 'VEHICLE' },
  { key: 'trailer-compliance', title: 'Trailer Compliance Register', group: 'Safety & Compliance', complianceOwnerType: 'TRAILER' },
  { key: 'driver-violations', title: 'Driver Violation Summary', group: 'Safety & Compliance', period: true },
  { key: 'truck-violations', title: 'Truck Violation Summary', group: 'Safety & Compliance', period: true },
  { key: 'road-patrol-findings', title: 'Road Patrol Findings', group: 'Safety & Compliance', period: true },
  { key: 'vehicle-logbook', title: 'Vehicle Fuel, Oil & Repair Logbook', group: 'Cost & Maintenance', period: true },
  { key: 'fuel-efficiency', title: 'Fuel Efficiency Report', group: 'Cost & Maintenance', period: true },
  { key: 'repair-cost', title: 'Repair Cost Report', group: 'Cost & Maintenance', period: true },
  { key: 'maintenance-history', title: 'Maintenance History', group: 'Cost & Maintenance', period: true },
  { key: 'vehicle-register', title: 'Fleet Vehicle Register', group: 'Operations' },
  { key: 'trips', title: 'Trip Operations Report', group: 'Operations', period: true },
  { key: 'coordinator-capacity', title: 'TC Capacity Report', group: 'Coordination' },
  { key: 'handovers', title: 'Responsibility Handover Report', group: 'Coordination', period: true },
];

const groups = ['Safety & Compliance', 'Cost & Maintenance', 'Operations', 'Coordination'];

export default function FleetReports() {
  const { toast } = useToast();
  const { user } = useAuth();
  const isTc = String(user?.role || '').toUpperCase() === 'TRANSPORT_COORDINATOR';
  const [vehicles, setVehicles] = useState([]);
  const [vehicleId, setVehicleId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    api.get('/fleet/vehicles').then((response) => setVehicles(response.data?.data || [])).catch(() => {});
  }, []);

  const visibleReports = useMemo(() => isTc ? reports.filter((report) => report.key !== 'coordinator-capacity') : reports, [isTc]);
  const groupedReports = useMemo(() => groups.map((group) => ({
    group,
    reports: visibleReports.filter((report) => report.group === group),
  })).filter((group) => group.reports.length), [visibleReports]);

  const stats = useMemo(() => ({
    total: visibleReports.length,
    period: visibleReports.filter((r) => r.period).length,
    compliance: visibleReports.filter((r) => r.complianceOwnerType).length,
    groups: groupedReports.length,
  }), [visibleReports, groupedReports.length]);

  const exportOne = async (report, format) => {
    setBusy(`${report.key}-${format}`);
    try {
      const params = {
        report: report.key,
        format,
        ...(report.key === 'maintenance-history' && vehicleId ? { vehicleId } : {}),
        ...(report.period && dateFrom ? { dateFrom } : {}),
        ...(report.period && dateTo ? { dateTo } : {}),
      };
      const response = report.complianceOwnerType
        ? await api.get(`/fleet/compliance/export.${format}`, { params: { ownerType: report.complianceOwnerType }, responseType: 'blob' })
        : await api.get('/fleet/reports/export', { params, responseType: 'blob' });
      const extension = format === 'docx' ? 'docx' : format;
      downloadBlob(response.data, `${report.key}-${Date.now()}.${extension}`);
    } catch (error) {
      toast.error(await blobErrorMessage(error, 'Could not generate report'));
    } finally {
      setBusy('');
    }
  };

  return (
    <Box sx={pageSx}>
      <Deck label="Fleet reports">
      <Hero
        compact
        kicker="Fleet"
        title={isTc ? 'Fleet Reports · My Trucks' : 'Fleet Reports'}
        lede={isTc ? 'Standard branded PDF, Word and Excel reports. Every export is restricted to trucks currently under your operational responsibility.' : 'Standard branded PDF, Word and Excel reports for the fleet.'}
        status={<StatusPill label="Ready" tone="info" />}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
        <Stat icon={SummarizeIcon} label="Reports" value={stats.total} tone="info" />
        <Stat icon={CalendarMonthIcon} label="Period-based" value={stats.period} tone="info" />
        <Stat icon={AssessmentIcon} label="Compliance" value={stats.compliance} tone="info" />
        <Stat icon={AssessmentIcon} label="Groups" value={stats.groups} tone="info" />
      </Box>

      {isTc && <Card sx={{ ...softCard, mb: 2, borderColor: (t) => alpha(t.palette.primary.main, .28) }}><CardContent sx={{ py: 1.4 }}><Typography fontWeight={900}>Transport Coordinator report scope</Typography><Typography variant="body2" color="text.secondary">These are the same standardized Fleet report formats used by management, but the backend automatically limits every report to your current trucks, accepted handover trucks and their linked safaris/drivers. Trucks handed out to another TC are excluded while the handover is active.</Typography></CardContent></Card>}

      <Card sx={{ ...softCard, mb: 2.5 }}>
        <CardContent sx={{ py: 1.75 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
            <CalendarMonthIcon color="primary" fontSize="small" />
            <Typography fontWeight={850}>Export filters</Typography>
          </Stack>
          <Grid container spacing={1.5} alignItems="center">
            <Grid item xs={12} sm={6} md={3}>
              <TextField fullWidth size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <TextField fullWidth size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </Grid>
            <Grid item xs={12} md={4}>
              <SearchableTruckSelect
                vehicles={vehicles}
                value={vehicleId}
                onChange={setVehicleId}
                allowAll
                label="Maintenance truck"
                helperText="Optional — narrows Maintenance History only"
              />
            </Grid>
            <Grid item xs={12} md={2}>
              <Button fullWidth variant="text" onClick={() => { setDateFrom(''); setDateTo(''); setVehicleId(''); }} disabled={!dateFrom && !dateTo && !vehicleId}>Clear</Button>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      <Stack spacing={2.5}>
        {groupedReports.map(({ group, reports: groupReports }) => (
          <Box key={group}>
            <Typography variant="subtitle1" fontWeight={900} sx={{ mb: 1.2, display: 'flex', alignItems: 'center', gap: 1 }}>
              <Box sx={{ width: 28, height: 28, borderRadius: 1.75, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}>
                <AssessmentIcon sx={{ fontSize: 16 }} />
              </Box>
              {group}
            </Typography>
            <Grid container spacing={2}>
              {groupReports.map((report) => (
                <Grid item xs={12} sm={6} lg={4} key={report.key}>
                  <Card sx={{
                    ...softCard, height: '100%', transition: '.2s ease',
                    '&:hover': { transform: 'translateY(-3px)', boxShadow: (t) => `0 20px 40px -22px ${alpha(t.palette.primary.main, 0.45)}` },
                  }}>
                    <CardContent sx={{ display: 'flex', flexDirection: 'column', height: '100%', p: 2.25 }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                        <Box sx={{ width: 40, height: 40, borderRadius: 2.25, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}>
                          <AssessmentIcon fontSize="small" />
                        </Box>
                        {report.period && <Chip size="small" label="Period" variant="outlined" sx={{ fontWeight: 700 }} />}
                      </Stack>
                      <Typography variant="subtitle1" fontWeight={850} sx={{ mt: 1.25, lineHeight: 1.35, whiteSpace: 'normal' }}>{report.title}</Typography>
                      <Stack direction="row" spacing={0.6} sx={{ mt: 'auto', pt: 2 }} flexWrap="wrap" useFlexGap>
                        <Button size="small" startIcon={<DownloadIcon />} disabled={!!busy} onClick={() => exportOne(report, 'pdf')}>PDF</Button>
                        <Button size="small" disabled={!!busy} onClick={() => exportOne(report, 'docx')}>Word</Button>
                        <Button size="small" disabled={!!busy} onClick={() => exportOne(report, 'xlsx')}>Excel</Button>
                      </Stack>
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
          </Box>
        ))}
      </Stack>
      </Deck>
    </Box>
  );
}

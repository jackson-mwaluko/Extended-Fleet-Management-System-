import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Grid, IconButton, InputAdornment,
  Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import GppGoodIcon from '@mui/icons-material/GppGoodOutlined';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../../api/client.js';
import { StatCard } from '../../components/common/ui.jsx';
import { pageSx, PageHero } from './_ui.jsx';

const severityColor = (s) => (s === 'HIGH' ? 'error' : s === 'MEDIUM' ? 'warning' : 'info');
const entityLabel = (e) => ({ TRUCK: 'Truck', TRAILER: 'Trailer', DRIVER: 'Driver', TRIP: 'Trip' }[e] || e);

const detailPanelGrey = (t) => (t.palette.mode === 'light' ? t.palette.grey[50] : alpha(t.palette.common.white, 0.04));
const detailBorderGrey = (t) => alpha(t.palette.grey[500], t.palette.mode === 'light' ? 0.2 : 0.32);
const registerHeadSx = {
  '& th': {
    fontWeight: 800,
    fontSize: '0.68rem',
    letterSpacing: '0.055em',
    textTransform: 'uppercase',
    color: (t) => t.palette.info.dark,
    bgcolor: (t) => alpha(t.palette.info.main, t.palette.mode === 'light' ? 0.15 : 0.24),
    borderBottom: '2px solid',
    borderColor: (t) => alpha(t.palette.info.main, 0.32),
    py: 0.85,
    px: 1.15,
    whiteSpace: 'nowrap',
    lineHeight: 1.25,
  },
};
const registerTableSx = {
  minWidth: 720,
  '& .MuiTableHead-root .MuiTableCell-root': {
    position: 'sticky',
    top: 0,
    zIndex: 3,
    bgcolor: (t) => alpha(t.palette.info.main, t.palette.mode === 'light' ? 0.15 : 0.24),
    boxShadow: (t) => `0 1px 0 ${alpha(t.palette.info.main, 0.2)}`,
  },
  '& .MuiTableBody-root .MuiTableCell-root': {
    py: 0.7,
    px: 1.15,
    borderColor: (t) => alpha(t.palette.divider, 0.55),
    verticalAlign: 'middle',
  },
};

export default function DataQualityCentre() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [ownership, setOwnership] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [dq, own] = await Promise.allSettled([
        api.get('/fleet/connected/data-quality'),
        api.get('/operations/data-ownership'),
      ]);
      if (dq.status === 'fulfilled') setData(dq.value.data?.data);
      else setError(dq.reason?.response?.data?.message || 'Unable to load data-quality checks.');
      if (own.status === 'fulfilled') setOwnership(own.value.data?.data || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const summary = data?.summary || {};
  const findings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.findings || []).filter((f) => {
      const match = !q || [f.label, f.entity, f.issue, f.severity].some((v) => String(v || '').toLowerCase().includes(q));
      return match && (!severity || f.severity === severity);
    });
  }, [data?.findings, search, severity]);

  if (loading && !data && !error) {
    return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  }

  return (
    <Box sx={pageSx}>
      <PageHero
        compact
        title="Fleet Data Quality"
        icon={FactCheckIcon}
        action={(
          <Tooltip title="Refresh">
            <IconButton aria-label="Refresh data quality" onClick={load} disabled={loading} sx={{ color: 'inherit' }}>
              <RefreshIcon />
            </IconButton>
          </Tooltip>
        )}
      />

      {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}

      <Grid container spacing={1.3} sx={{ mb: 1.5 }}>
        <Grid item xs={6} md={3}><StatCard label="Total findings" value={summary.total || 0} icon={FactCheckIcon} color="primary" onClick={() => { setSeverity(''); setSearch(''); }} /></Grid>
        <Grid item xs={6} md={3}><StatCard label="High" value={summary.HIGH || 0} icon={ErrorOutlineIcon} color="error" onClick={() => setSeverity((s) => (s === 'HIGH' ? '' : 'HIGH'))} /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Medium" value={summary.MEDIUM || 0} icon={WarningIcon} color="warning" onClick={() => setSeverity((s) => (s === 'MEDIUM' ? '' : 'MEDIUM'))} /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Low" value={summary.LOW || 0} icon={InfoOutlinedIcon} color="info" onClick={() => setSeverity((s) => (s === 'LOW' ? '' : 'LOW'))} /></Grid>
      </Grid>

      <Card sx={{ mb: 1.5, overflow: 'hidden' }}>
        <Box sx={{ px: 1.35, py: 0.85, bgcolor: detailPanelGrey, borderBottom: '1px solid', borderColor: detailBorderGrey }}>
          <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1} alignItems={{ lg: 'center' }}>
            <TextField
              fullWidth size="small" placeholder="Search asset, entity or issue…" value={search}
              onChange={(e) => setSearch(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
              sx={{ flex: 1 }}
            />
            <Stack direction="row" spacing={0.55} flexWrap="wrap" useFlexGap alignItems="center" sx={{ flexShrink: 0 }}>
              {['HIGH', 'MEDIUM', 'LOW'].map((s) => (
                <Chip
                  key={s} size="small" clickable
                  variant={severity === s ? 'filled' : 'outlined'}
                  color={severityColor(s)}
                  label={s}
                  onClick={() => setSeverity((cur) => (cur === s ? '' : s))}
                  sx={{ height: 24, fontWeight: 700, fontSize: 11 }}
                />
              ))}
              {(search || severity) && <Button size="small" color="inherit" onClick={() => { setSearch(''); setSeverity(''); }}>Clear</Button>}
              <Chip size="small" variant="outlined" color="primary" label={`${findings.length} shown`} sx={{ height: 24, fontWeight: 700 }} />
            </Stack>
          </Stack>
        </Box>
        <TableContainer sx={{ maxHeight: 'calc(100vh - 340px)', minHeight: 220, overflow: 'auto' }}>
          <Table stickyHeader size="small" sx={registerTableSx}>
            <TableHead>
              <TableRow sx={registerHeadSx}>
                <TableCell sx={{ minWidth: 120 }}>Asset</TableCell>
                <TableCell sx={{ width: 88 }}>Entity</TableCell>
                <TableCell sx={{ width: 88 }}>Priority</TableCell>
                <TableCell sx={{ minWidth: 240 }}>Issue</TableCell>
                <TableCell align="right" sx={{ width: 88 }}>Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {findings.map((f) => (
                <TableRow key={`${f.entity}:${f.id}:${f.issue}`} hover sx={{ '&:last-child td': { borderBottom: 0 } }}>
                  <TableCell>
                    <Typography fontWeight={900} sx={{ fontSize: 13.5, lineHeight: 1.2 }}>{f.label}</Typography>
                  </TableCell>
                  <TableCell>
                    <Chip size="small" variant="outlined" label={entityLabel(f.entity)} sx={{ height: 20, fontSize: 10.5, fontWeight: 700, borderColor: detailBorderGrey }} />
                  </TableCell>
                  <TableCell>
                    <Chip size="small" color={severityColor(f.severity)} label={f.severity} sx={{ height: 20, fontSize: 10.5, fontWeight: 700 }} />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12.5, lineHeight: 1.35 }}>{f.issue}</Typography>
                  </TableCell>
                  <TableCell align="right">
                    {f.link
                      ? <Button size="small" variant="outlined" onClick={() => navigate(f.link)} sx={{ minWidth: 0, px: 1.1, py: 0.2, fontSize: 11.5 }}>Fix</Button>
                      : '—'}
                  </TableCell>
                </TableRow>
              ))}
              {!findings.length && (
                <TableRow>
                  <TableCell colSpan={5}>
                    <Stack alignItems="center" sx={{ py: 4 }}>
                      <FactCheckIcon color="success" sx={{ fontSize: 32 }} />
                      <Typography sx={{ mt: 1 }} color="text.secondary" variant="body2">
                        {data?.findings?.length ? 'No findings match your filters.' : 'Fleet master data looks clean.'}
                      </Typography>
                    </Stack>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>

      {!!ownership.length && (
        <Card sx={{ overflow: 'hidden' }}>
          <Box sx={{ px: 1.35, py: 0.9, bgcolor: detailPanelGrey, borderBottom: '1px solid', borderColor: detailBorderGrey }}>
            <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap>
              <Stack direction="row" spacing={1} alignItems="center">
                <GppGoodIcon color="primary" fontSize="small" />
                <Box>
                  <Typography fontWeight={900} sx={{ fontSize: 13.5, lineHeight: 1.2 }}>Data ownership</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
                    Each module owns its master data. Other teams may raise findings — they do not overwrite source records.
                  </Typography>
                </Box>
              </Stack>
              <Chip size="small" variant="outlined" label={`${ownership.length} modules`} sx={{ height: 22, fontWeight: 700 }} />
            </Stack>
          </Box>
          <TableContainer>
            <Table size="small" sx={{ ...registerTableSx, minWidth: 860 }}>
              <TableHead>
                <TableRow sx={registerHeadSx}>
                  <TableCell sx={{ width: 108 }}>Module</TableCell>
                  <TableCell sx={{ minWidth: 148 }}>Owner</TableCell>
                  <TableCell sx={{ minWidth: 280 }}>Authoritative for</TableCell>
                  <TableCell sx={{ minWidth: 220 }}>Boundary</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {ownership.map((o) => (
                  <TableRow key={o.module} hover sx={{ '&:last-child td': { borderBottom: 0 }, verticalAlign: 'top' }}>
                    <TableCell>
                      <Chip
                        size="small" label={o.module}
                        sx={{
                          height: 22, fontWeight: 800, fontSize: 10.5, letterSpacing: '0.04em',
                          bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.1 : 0.18),
                          color: 'primary.main',
                          border: '1px solid',
                          borderColor: (t) => alpha(t.palette.primary.main, 0.22),
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Typography fontWeight={800} sx={{ fontSize: 12.5, lineHeight: 1.3 }}>{o.owner}</Typography>
                    </TableCell>
                    <TableCell>
                      <Stack spacing={0.35} component="ul" sx={{ m: 0, pl: 1.1 }}>
                        {(o.owns || []).map((item) => (
                          <Typography key={item} component="li" variant="body2" sx={{ fontSize: 12, lineHeight: 1.35, color: 'text.primary' }}>
                            {item}
                          </Typography>
                        ))}
                      </Stack>
                    </TableCell>
                    <TableCell>
                      {!!o.protects && (
                        <Box sx={{
                          px: 0.9, py: 0.65, borderRadius: 1.5,
                          bgcolor: (t) => alpha(t.palette.info.main, t.palette.mode === 'light' ? 0.06 : 0.1),
                          border: '1px solid',
                          borderColor: (t) => alpha(t.palette.info.main, 0.18),
                        }}>
                          <Typography variant="caption" sx={{ fontSize: 11, lineHeight: 1.4, color: 'text.secondary', display: 'block' }}>
                            {o.protects}
                          </Typography>
                        </Box>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
    </Box>
  );
}

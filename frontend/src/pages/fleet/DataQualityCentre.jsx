import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, InputAdornment,
  Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import GppGoodIcon from '@mui/icons-material/GppGoodOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../../api/client.js';
import { pageSx } from './_ui.jsx';
import { Deck, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';

const severityColor = (s) => (s === 'HIGH' ? 'error' : s === 'MEDIUM' ? 'warning' : 'info');
const entityLabel = (e) => ({ TRUCK: 'Truck', TRAILER: 'Trailer', DRIVER: 'Driver', TRIP: 'Trip' }[e] || e);

const detailPanelGrey = (t) => (t.palette.mode === 'light' ? t.palette.grey[50] : alpha(t.palette.common.white, 0.04));
const detailBorderGrey = (t) => alpha(t.palette.grey[500], t.palette.mode === 'light' ? 0.2 : 0.32);
// The header background MUST be fully opaque, not an alpha() tint — with a
// sticky header, a translucent background lets whatever scrolls underneath
// (the first body row) show through and visually "ghost" into the header.
const registerHeadSx = {
  '& th': {
    fontWeight: 800,
    fontSize: '0.68rem',
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: 'text.secondary',
    bgcolor: (t) => (t.palette.mode === 'light' ? '#fff' : t.palette.background.paper),
    borderBottom: '1px solid',
    borderColor: 'divider',
    py: 1,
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
    bgcolor: (t) => (t.palette.mode === 'light' ? '#fff' : t.palette.background.paper),
    boxShadow: (t) => `0 1px 0 ${t.palette.divider}`,
  },
  '& .MuiTableBody-root .MuiTableCell-root': {
    py: 0.85,
    px: 1.15,
    borderColor: (t) => alpha(t.palette.divider, 0.6),
    verticalAlign: 'middle',
  },
  '& .MuiTableBody-root .MuiTableRow-root:hover .MuiTableCell-root': {
    bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.035 : 0.07),
  },
};
// Rounded, tinted pill — replaces the flat outlined/filled MUI chip look for
// entity and priority badges.
function PillTag({ label, color = 'default', variant = 'soft' }) {
  if (color === 'default') {
    return (
      <Box component="span" sx={{
        display: 'inline-flex', alignItems: 'center', height: 22, px: 1.05, borderRadius: 999,
        fontSize: 10.5, fontWeight: 800, letterSpacing: '0.02em', color: 'text.secondary',
        border: '1px solid', borderColor: 'divider', bgcolor: 'transparent', whiteSpace: 'nowrap',
      }}>
        {label}
      </Box>
    );
  }
  const soft = variant === 'soft';
  return (
    <Box component="span" sx={{
      display: 'inline-flex', alignItems: 'center', height: 22, px: 1.05, borderRadius: 999,
      fontSize: 10.5, fontWeight: 800, letterSpacing: '0.02em', whiteSpace: 'nowrap',
      color: soft ? `${color}.main` : '#fff',
      bgcolor: (t) => (soft ? alpha(t.palette[color].main, t.palette.mode === 'light' ? 0.12 : 0.2) : t.palette[color].main),
      border: soft ? '1px solid' : 'none',
      borderColor: (t) => alpha(t.palette[color]?.main || t.palette.grey[500], 0.28),
    }}>
      {label}
    </Box>
  );
}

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

  const total = summary.total || 0;
  const high = summary.HIGH || 0;
  const medium = summary.MEDIUM || 0;
  const low = summary.LOW || 0;
  const quiet = !loading && total === 0;

  return (
    <Box sx={pageSx}>
      <Deck label="Fleet data quality">
      <Hero
        compact
        kicker="Governance"
        title="Fleet Data Quality"
        lede="Checks on trucks, trailers, drivers and trips."
        status={!loading && <StatusPill label={quiet ? 'All clear' : 'Needs a look'} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh data quality"
      />

      {error && <Alert severity="error" sx={{ mb: 1.5, borderRadius: '16px' }}>{error}</Alert>}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
        <Stat icon={FactCheckIcon} label="Total findings" value={total} tone="info" selected={!severity} onClick={() => { setSeverity(''); setSearch(''); }} />
        <Stat icon={ErrorOutlineIcon} label="High" value={high} tone={high > 0 ? 'error' : 'info'} selected={severity === 'HIGH'} onClick={() => setSeverity((s) => (s === 'HIGH' ? '' : 'HIGH'))} />
        <Stat icon={WarningIcon} label="Medium" value={medium} tone={medium > 0 ? 'warning' : 'info'} selected={severity === 'MEDIUM'} onClick={() => setSeverity((s) => (s === 'MEDIUM' ? '' : 'MEDIUM'))} />
        <Stat icon={InfoOutlinedIcon} label="Low" value={low} tone="info" selected={severity === 'LOW'} onClick={() => setSeverity((s) => (s === 'LOW' ? '' : 'LOW'))} />
      </Box>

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
              {['HIGH', 'MEDIUM', 'LOW'].map((s) => {
                const active = severity === s;
                const tone = severityColor(s);
                return (
                  <Box
                    key={s} component="button" type="button" onClick={() => setSeverity((cur) => (cur === s ? '' : s))}
                    sx={{
                      display: 'inline-flex', alignItems: 'center', gap: 0.5, height: 26, px: 1.15, borderRadius: 999,
                      fontSize: 11, fontWeight: 800, letterSpacing: '0.02em', fontFamily: 'inherit', cursor: 'pointer',
                      border: '1px solid', borderColor: (t) => alpha(t.palette[tone].main, active ? 0.5 : 0.24),
                      color: active ? '#fff' : `${tone}.main`,
                      bgcolor: (t) => (active ? t.palette[tone].main : alpha(t.palette[tone].main, t.palette.mode === 'light' ? 0.08 : 0.16)),
                      transition: 'background-color .15s ease, border-color .15s ease',
                    }}
                  >
                    {s}
                    <Box component="span" sx={{ opacity: active ? 0.9 : 0.7, fontVariantNumeric: 'tabular-nums' }}>{summary[s] || 0}</Box>
                  </Box>
                );
              })}
              {(search || severity) && <Button size="small" color="inherit" onClick={() => { setSearch(''); setSeverity(''); }}>Clear</Button>}
              <PillTag color="primary" label={`${findings.length} shown`} />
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
                  <TableCell sx={{ borderLeft: '3px solid', borderLeftColor: (t) => alpha(t.palette[severityColor(f.severity)].main, f.severity === 'HIGH' ? 0.85 : 0.4) }}>
                    <Typography fontWeight={800} sx={{ fontSize: 13, lineHeight: 1.2 }}>{f.label}</Typography>
                  </TableCell>
                  <TableCell>
                    <PillTag label={entityLabel(f.entity)} color="default" />
                  </TableCell>
                  <TableCell>
                    <PillTag label={f.severity} color={severityColor(f.severity)} />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12.5, lineHeight: 1.35 }}>{f.issue}</Typography>
                  </TableCell>
                  <TableCell align="right">
                    {f.link
                      ? <Button size="small" variant="outlined" onClick={() => navigate(f.link)} sx={{ minWidth: 0, px: 1.1, py: 0.2, fontSize: 11.5, borderRadius: 999 }}>Fix</Button>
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
              <PillTag label={`${ownership.length} modules`} color="default" />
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
                      <PillTag label={o.module} color="primary" />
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
      </Deck>
    </Box>
  );
}

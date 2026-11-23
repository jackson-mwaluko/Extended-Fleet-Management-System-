/*
 * Trailer details, like Truck details: the trailer with its picture, status and
 * compliance, the truck it is hooked to (driver and TC), its registration card,
 * its compliance items with what to add, and every truck it has been on.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Box, Button, Card, CardContent, Chip, Grid, IconButton, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import GridViewIcon from '@mui/icons-material/GridViewRounded';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import TireRepairIcon from '@mui/icons-material/TireRepairOutlined';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import ErrorIcon from '@mui/icons-material/ErrorRounded';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import VerifiedIcon from '@mui/icons-material/VerifiedUserOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import { api } from '../../api/client.js';
import AssetCardPanel from '../../components/fleet/AssetCardPanel.jsx';
import AssetComplianceDocs from '../../components/compliance/AssetComplianceDocs.jsx';
import { TRAILER_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { pageSx } from './_ui.jsx';

const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const howLong = (days) => (days < 1 ? 'under a day' : days === 1 ? '1 day' : days < 60 ? `${days} days` : `${Math.round(days / 30)} months`);
const TONE = { COMPLIANT: '#16a34a', VALID: '#16a34a', EXPIRING: '#d97706', EXPIRED: '#dc2626', MISSING: '#dc2626', NON_COMPLIANT: '#dc2626' };
const STATUS_TONE = { AVAILABLE: '#16a34a', ASSIGNED: '#0891b2', IN_USE: '#4f46e5', UNDER_MAINTENANCE: '#d97706', OUT_OF_SERVICE: '#dc2626', RETIRED: '#64748b' };
const card = { borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.08), bgcolor: 'background.paper', boxShadow: '0 14px 34px -30px rgba(76,29,149,.45)' };

/** Compliance items that are not in order, worst first. Exported for the tests. */
export function trailerIssues(items = []) {
  const rank = { MISSING: 0, EXPIRED: 1, EXPIRING: 2 };
  return items.filter((x) => x.status in rank).sort((a, b) => rank[a.status] - rank[b.status]);
}
const addLabel = (x) => `Add ${String(x.label || x.kind || '').split(' ').map((w) => (w.length <= 6 ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ')}`;

export default function Trailer360() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState(0);
  const load = useCallback(async () => {
    setError('');
    try { const { data: r } = await api.get(`/fleet/trailers/${id}/360`, { _silent: true }); setData(r?.data || null); }
    catch (e) { setError(e.response?.data?.message || 'Could not load this trailer'); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  if (error && !data) {
    return (
      <Box sx={{ ...pageSx, display: 'grid', placeItems: 'center', py: 8 }}>
        <Card sx={{ ...card, maxWidth: 460, textAlign: 'center' }}><CardContent sx={{ p: 4 }}>
          <Typography sx={{ fontSize: 18, fontWeight: 900 }}>Unable to load this trailer.</Typography>
          <Typography sx={{ color: 'text.secondary', mt: 0.5, mb: 2.5 }}>{error}</Typography>
          <Stack direction="row" spacing={1} justifyContent="center">
            <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800 }}>Try again</Button>
            <Button variant="outlined" onClick={() => navigate(-1)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800 }}>Go back</Button>
          </Stack>
        </CardContent></Card>
      </Box>
    );
  }
  if (!data) return <Box sx={pageSx}><Skeleton variant="rounded" height={130} sx={{ borderRadius: '18px', mb: 2 }} /><Skeleton variant="rounded" height={200} sx={{ borderRadius: '18px' }} /></Box>;

  const t = data.trailer || {}; const truck = data.truck; const comp = data.compliance;
  const items = comp?.items || [];
  const issues = trailerIssues(items);
  const compTone = comp ? (TONE[comp.overallStatus] || '#dc2626') : '#64748b';
  const statusTone = STATUS_TONE[t.status] || '#64748b';
  const pct = comp?.compliancePercent ?? 0;
  const sections = [['Overview', GridViewIcon], ['Compliance', HealthAndSafetyIcon], ['Hook history', HistoryIcon]];

  return (
    <Box sx={pageSx}>
      <Typography sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.02em', mb: 1.5 }}>Trailer details</Typography>

      {/* Header */}
      <Card sx={{ ...card, mb: 1.75, overflow: 'hidden' }}>
        <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'stretch' }}>
          <Box sx={{ width: { xs: '100%', md: 250 }, minHeight: 110, flexShrink: 0, display: 'grid', placeItems: 'center', p: 1, position: 'relative', background: (th) => `linear-gradient(135deg, ${alpha(th.palette.primary.main, 0.16)} 0%, ${alpha(th.palette.primary.main, 0.05)} 100%)` }}>
            <IconButton size="small" aria-label="Back" onClick={() => navigate(-1)} sx={{ position: 'absolute', left: 8, top: 8, bgcolor: 'background.paper', '&:hover': { bgcolor: 'background.paper' } }}><ArrowBackIcon fontSize="small" /></IconButton>
            <Box component="img" src={t.photoUrl || TRAILER_PICTURE} alt={t.registrationNumber} sx={{ maxWidth: '90%', maxHeight: 100, objectFit: 'contain', filter: 'drop-shadow(0 12px 14px rgba(15,23,42,.25))' }} />
          </Box>
          <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} alignItems={{ lg: 'center' }} sx={{ flex: 1, minWidth: 0, px: { xs: 2, md: 2.75 }, py: 2 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontSize: { xs: 26, md: 30 }, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.1 }}>{t.registrationNumber}</Typography>
                <Stack direction="row" spacing={0.6} alignItems="center" sx={{ px: 1.1, py: 0.4, borderRadius: 99, bgcolor: alpha(compTone, 0.12), color: compTone }}>
                  {issues.length ? <ErrorIcon sx={{ fontSize: 17 }} /> : <CheckCircleIcon sx={{ fontSize: 17 }} />}
                  <Typography sx={{ fontSize: 13, fontWeight: 850 }}>{comp ? pretty(comp.overallStatus) : 'No compliance yet'}</Typography>
                </Stack>
                <Stack direction="row" spacing={0.6} alignItems="center" sx={{ px: 1.1, py: 0.4, borderRadius: 99, bgcolor: alpha(statusTone, 0.1), color: statusTone }}>
                  <VerifiedIcon sx={{ fontSize: 16 }} /><Typography sx={{ fontSize: 13, fontWeight: 850 }}>Fleet: {pretty(t.status)}</Typography>
                </Stack>
              </Stack>
              <Stack direction="row" spacing={1.25} alignItems="center" divider={<Box sx={{ width: '1px', height: 14, bgcolor: 'divider' }} />} sx={{ mt: 0.75, color: 'text.secondary' }} flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontSize: 14.5, fontWeight: 650 }}>{[t.trailerType, t.make, t.model].filter(Boolean).join(' · ') || 'No type / make yet'}</Typography>
                {t.axles ? <Typography sx={{ fontSize: 14.5, fontWeight: 650 }}>{t.axles} axles</Typography> : null}
                <Typography sx={{ fontSize: 14.5, fontWeight: 650 }}>{truck ? `On ${truck.registrationNumber}` : 'Free (not hooked)'}</Typography>
              </Stack>
            </Box>
            <Stack direction="row" spacing={2} alignItems="center" sx={{ pl: { lg: 2.5 }, borderLeft: { lg: '1px solid' }, borderColor: { lg: 'divider' } }}>
              <Box sx={{ minWidth: 210, flex: { xs: 1, lg: 'none' } }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Stack direction="row" spacing={0.5} alignItems="center"><Typography sx={{ fontSize: 14, fontWeight: 900 }}>Compliance</Typography><Tooltip title="How many of the trailer's required documents are in order"><InfoIcon sx={{ fontSize: 15, color: 'text.secondary' }} /></Tooltip></Stack>
                  <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary' }}>{issues.length ? `${issues.length} ${issues.length === 1 ? 'issue' : 'issues'}` : 'No issues'}</Typography>
                </Stack>
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mt: 0.75 }}>
                  <Box sx={{ flex: 1, height: 8, borderRadius: 4, bgcolor: (th) => alpha(th.palette.text.primary, 0.08), overflow: 'hidden' }}><Box sx={{ width: `${Math.max(pct, issues.length ? 6 : 0)}%`, height: '100%', bgcolor: compTone, borderRadius: 4 }} /></Box>
                  <Typography sx={{ fontSize: 13, fontWeight: 900, color: compTone }}>{pct}%</Typography>
                </Stack>
              </Box>
              {truck && <Button variant="contained" disableElevation endIcon={<OpenInNewIcon sx={{ fontSize: 17 }} />} onClick={() => navigate(`/fleet/vehicles/${truck.id}/360`)}
                sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 850, px: 2.25, py: 1, whiteSpace: 'nowrap', background: (th) => `linear-gradient(135deg, ${th.palette.primary.main}, ${th.palette.primary.dark})` }}>Open truck</Button>}
            </Stack>
          </Stack>
        </Stack>
      </Card>

      {/* Tabs */}
      <Stack direction="row" spacing={1} sx={{ mb: 1.75, overflowX: 'auto', pb: 0.25 }}>
        {sections.map(([label, Icon], i) => {
          const on = tab === i;
          return (
            <Button key={label} startIcon={<Icon sx={{ fontSize: '19px !important' }} />} onClick={() => setTab(i)} aria-pressed={on}
              sx={{ flexShrink: 0, borderRadius: '13px', textTransform: 'none', fontWeight: 850, fontSize: 14, px: 2, py: 0.9, color: on ? 'primary.contrastText' : 'text.primary', bgcolor: on ? 'primary.main' : 'background.paper', border: '1px solid', borderColor: on ? 'primary.main' : (th) => alpha(th.palette.primary.main, 0.08), boxShadow: on ? (th) => `0 10px 22px -14px ${th.palette.primary.main}` : '0 6px 16px -14px rgba(15,23,42,.35)', '&:hover': { bgcolor: on ? 'primary.dark' : (th) => alpha(th.palette.primary.main, 0.05) } }}>
              {label}
            </Button>
          );
        })}
      </Stack>

      {tab === 0 && (
        <Stack spacing={1.75}>
          <Grid container spacing={1.5}>
            {[
              [LocalShippingIcon, '#4f46e5', 'Hooked to', truck?.registrationNumber, 'Not hooked', truck ? () => navigate(`/fleet/vehicles/${truck.id}/360`) : null],
              [PersonIcon, '#2563eb', 'Driver', data.driver?.name, 'None', data.driver ? () => navigate(`/fleet/drivers/${data.driver.id}`) : null],
              [SupportAgentIcon, '#7c3aed', 'Transport coordinator', data.coordinator?.name, 'None'],
              [CategoryIcon, '#0891b2', 'Type', t.trailerType, 'Not set'],
              [TireRepairIcon, '#ea580c', 'Axles', t.axles ? String(t.axles) : null, 'Not set'],
              [ScaleIcon, '#16a34a', 'Payload', t.payloadCapacity ? `${Number(t.payloadCapacity).toLocaleString()} t` : null, 'Not set'],
              [BusinessIcon, '#db2777', 'Ownership', t.ownershipType ? `${pretty(t.ownershipType)}${t.ownerName ? ` · ${t.ownerName}` : ''}` : null, 'Not set'],
              [PersonAddIcon, '#64748b', 'Added', t.createdAt ? `${fmt(t.createdAt)}${t.addedBy ? ` by ${t.addedBy}` : ''}` : null, '—'],
            ].map(([Icon, colour, label, value, empty, onOpen]) => (
              <Grid item xs={12} sm={6} lg={3} key={label}>
                <Stack direction="row" spacing={1.5} alignItems="center" onClick={value && onOpen ? onOpen : undefined}
                  sx={{ ...card, height: '100%', px: 1.75, py: 1.4, cursor: value && onOpen ? 'pointer' : 'default', '&:hover': value && onOpen ? { borderColor: 'primary.main' } : {} }}>
                  <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.12), flexShrink: 0 }}><Icon /></Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{label}</Typography>
                    <Typography sx={{ fontSize: 14, fontWeight: value ? 750 : 600, color: value ? 'text.primary' : 'text.secondary' }} noWrap>{value || empty}</Typography>
                  </Box>
                  {value && onOpen && <ChevronRightIcon sx={{ color: 'text.secondary' }} />}
                </Stack>
              </Grid>
            ))}
          </Grid>

          <AssetCardPanel ownerType="TRAILER" assetId={t.id} registration={t.registrationNumber} />
          <AssetComplianceDocs ownerType="TRAILER" id={t.id} title="Trailer compliance documents" sx={{ mt: 1.5 }} />

          {!!issues.length && (
            <Card sx={card}><CardContent sx={{ p: { xs: 2, md: 2.5 }, '&:last-child': { pb: { xs: 2, md: 2.5 } } }}>
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
                <WarningAmberIcon sx={{ color: compTone, fontSize: 26 }} />
                <Typography sx={{ fontSize: 16.5, fontWeight: 900, flex: 1 }}>Compliance documents to sort out</Typography>
                <Button size="small" endIcon={<ArrowForwardIcon />} onClick={() => setTab(1)} sx={{ textTransform: 'none', fontWeight: 850 }}>See all {items.length}</Button>
              </Stack>
              <Box sx={{ borderRadius: '14px', border: '1px solid', borderColor: 'divider', overflow: 'hidden' }}>
                {issues.slice(0, 4).map((x, k, arr) => <ItemRow key={x.kind || k} x={x} last={k === arr.length - 1} onGo={() => navigate('/compliance')} />)}
              </Box>
            </CardContent></Card>
          )}
        </Stack>
      )}

      {tab === 1 && (
        <Card sx={card}><CardContent sx={{ p: { xs: 2, md: 2.5 }, '&:last-child': { pb: { xs: 2, md: 2.5 } } }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
            <HealthAndSafetyIcon sx={{ color: compTone }} />
            <Typography sx={{ fontSize: 16.5, fontWeight: 900, flex: 1 }}>Trailer compliance</Typography>
            {comp && <Chip size="small" label={`${pct}% · ${pretty(comp.overallStatus)}`} sx={{ fontWeight: 800, color: compTone, bgcolor: alpha(compTone, 0.1) }} />}
          </Stack>
          {items.length ? (
            <Box sx={{ borderRadius: '14px', border: '1px solid', borderColor: 'divider', overflow: 'hidden' }}>
              {items.map((x, k) => <ItemRow key={x.kind || k} x={x} last={k === items.length - 1} onGo={() => navigate('/compliance')} />)}
            </Box>
          ) : <Typography sx={{ fontSize: 13, color: 'text.secondary', textAlign: 'center', py: 3 }}>No compliance register entries yet.</Typography>}
        </CardContent></Card>
      )}

      {tab === 2 && (
        <Card sx={card}><CardContent sx={{ p: { xs: 2, md: 2.5 }, '&:last-child': { pb: { xs: 2, md: 2.5 } } }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
            <HistoryIcon color="primary" />
            <Typography sx={{ fontSize: 16.5, fontWeight: 900, flex: 1 }}>Hook history</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{data.hooks.length} {data.hooks.length === 1 ? 'truck' : 'trucks'}</Typography>
          </Stack>
          {data.hooks.length ? (
            <Box sx={{ position: 'relative', pl: 2.5 }}>
              <Box sx={{ position: 'absolute', left: 8, top: 10, bottom: 10, width: 2, borderRadius: 2, bgcolor: 'divider' }} />
              <Stack spacing={1.25}>
                {data.hooks.map((h) => (
                  <Box key={h.id} sx={{ position: 'relative' }}>
                    <Box sx={{ position: 'absolute', left: -21, top: 16, width: 12, height: 12, borderRadius: '50%', bgcolor: h.current ? 'success.main' : 'text.disabled', border: '3px solid', borderColor: 'background.paper' }} />
                    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 1.75, py: 1.25, borderRadius: '14px', border: '1px solid', borderColor: h.current ? (th) => alpha(th.palette.success.main, 0.4) : 'divider', bgcolor: h.current ? (th) => alpha(th.palette.success.main, 0.04) : 'background.paper' }}>
                      <LocalShippingIcon sx={{ color: 'primary.main' }} />
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Stack direction="row" spacing={0.75} alignItems="center">
                          <Typography sx={{ fontSize: 14.5, fontWeight: 900 }}>{h.truck?.registrationNumber || 'Truck'}</Typography>
                          {h.current && <Box component="span" sx={{ px: 0.8, py: 0.1, borderRadius: 99, fontSize: 10.5, fontWeight: 850, color: '#15803d', bgcolor: alpha('#16a34a', 0.12) }}>Hooked now</Box>}
                        </Stack>
                        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{fmt(h.from)} → {h.current ? 'now' : fmt(h.until)} · {howLong(h.days)}{h.by ? ` · hooked by ${h.by}` : ''}</Typography>
                      </Box>
                      {h.truck?.id && <Button size="small" onClick={() => navigate(`/fleet/vehicles/${h.truck.id}/360`)} sx={{ textTransform: 'none', fontWeight: 800 }}>Open</Button>}
                    </Stack>
                  </Box>
                ))}
              </Stack>
            </Box>
          ) : <Typography sx={{ fontSize: 13, color: 'text.secondary', textAlign: 'center', py: 3 }}>This trailer has not been hooked to a truck yet.</Typography>}
        </CardContent></Card>
      )}
    </Box>
  );
}

function ItemRow({ x, last, onGo }) {
  const tone = TONE[x.status] || '#16a34a';
  const bad = ['MISSING', 'EXPIRED', 'EXPIRING'].includes(x.status);
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1, sm: 1.75 }} alignItems={{ sm: 'center' }} sx={{ px: 2, py: 1.25, borderBottom: last ? 0 : '1px solid', borderColor: 'divider' }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ width: 10, height: 10, borderRadius: '50%', flexShrink: 0, bgcolor: tone }} />
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{x.label || x.kind}</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Expiry: {x.document?.expiryDate ? fmt(x.document.expiryDate) : 'not recorded'}{x.daysLeft != null ? ` · ${x.daysLeft} day(s)` : ''}</Typography>
        </Box>
      </Stack>
      <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="flex-end" sx={{ flexShrink: 0 }}>
        <Box component="span" sx={{ px: 1.25, py: 0.35, borderRadius: '8px', fontSize: 12.5, fontWeight: 850, color: tone, bgcolor: alpha(tone, 0.1) }}>{pretty(x.status)}</Box>
        {bad && <Button size="small" variant="outlined" startIcon={<VerifiedIcon />} onClick={onGo} sx={{ minWidth: 150, borderRadius: '11px', textTransform: 'none', fontWeight: 850 }}>{addLabel(x)}</Button>}
      </Stack>
    </Stack>
  );
}

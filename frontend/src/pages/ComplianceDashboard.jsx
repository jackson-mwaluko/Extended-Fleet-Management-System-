import { useEffect, useMemo, useState, useCallback } from 'react';
import { Alert, Box, Button, ButtonBase, Checkbox, Chip, LinearProgress, Stack, Tooltip, Typography, alpha } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import VerifiedUserRoundedIcon from '@mui/icons-material/VerifiedUserRounded';
import PanToolRoundedIcon from '@mui/icons-material/PanToolRounded';
import EventBusyRoundedIcon from '@mui/icons-material/EventBusyRounded';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import RvHookupRoundedIcon from '@mui/icons-material/RvHookupRounded';
import BadgeRoundedIcon from '@mui/icons-material/BadgeRounded';
import ArrowOutwardRoundedIcon from '@mui/icons-material/ArrowOutwardRounded';
import { api } from '../api/client.js';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Deck, DeckShimmer, Eyebrow, Glass, Hero, MixBar, Ring, SignalButton, Stat, StatusPill, useDeck } from '../components/dashboard/commandUi.jsx';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB') : '—');

function Caption({ children }) {
  const { fs } = useDeck();
  return <Typography sx={{ fontSize: fs(12), color: 'text.secondary' }} noWrap>{children}</Typography>;
}

/**
 * Home for Compliance: fleet document health, dispatch holds, renewals due,
 * verification and insurance-decision queues — built like the executive deck.
 */
export default function ComplianceDashboard() {
  const d = useDeck();
  const nav = useNavigate();
  const { user } = useAuth();
  const { data, loading, refreshing, error, refresh } = useApiData('/fleet/compliance/dashboard');
  const [queues, setQueues] = useState({ insurance: null, renewals: null });
  const [unregistered, setUnregistered] = useState(null);

  const loadUnregistered = useCallback(() => {
    api.get('/fleet/compliance/unregistered', { _silent: true }).then((r) => setUnregistered(r.data.data || [])).catch(() => {});
  }, []);

  useEffect(() => {
    Promise.all([
      api.get('/sheq/compliance-review-queue', { _silent: true }).then((r) => (r.data.data || []).length).catch(() => null),
      api.get('/fleet/compliance/renewal-desk', { _silent: true }).then((r) => (r.data.data || []).length).catch(() => null),
    ]).then(([insurance, renewals]) => setQueues({ insurance, renewals }));
    loadUnregistered();
  }, [refreshing, loadUnregistered]);

  const [unregSelectedIds, setUnregSelectedIds] = useState(new Set());

  const resolveUnregistered = async (ids) => {
    await Promise.allSettled([...ids].map((id) => api.post(`/fleet/compliance/unregistered/${id}/resolve`, {}, { _silent: true })));
    setUnregSelectedIds(new Set());
    loadUnregistered();
  };

  const toggleUnreg = (id) => setUnregSelectedIds((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const allUnregSelected = unregistered?.length > 0 && unregSelectedIds.size === unregistered.length;
  const toggleAllUnreg = () => setUnregSelectedIds(allUnregSelected ? new Set() : new Set(unregistered.map((r) => r.id)));

  const s = data?.summary || {};
  const assets = s.assets || 0;
  const due30 = (s.due7 || 0) + (s.due14 || 0) + (s.due30 || 0);
  const attentionAssets = assets - (s.compliant || 0);

  // Compliance % per asset type, from the same rows the registers use.
  const byType = useMemo(() => [
    { key: 'VEHICLE', label: 'Trucks', icon: LocalShippingRoundedIcon, rows: data?.trucks || [], to: '/compliance/trucks' },
    { key: 'TRAILER', label: 'Trailers', icon: RvHookupRoundedIcon, rows: data?.trailers || [], to: '/compliance/trailers' },
    { key: 'DRIVER', label: 'Drivers', icon: BadgeRoundedIcon, rows: data?.drivers || [], to: '/compliance/drivers' },
  ].map((t) => {
    const compliant = t.rows.filter((r) => r.overallStatus === 'COMPLIANT').length;
    const held = t.rows.filter((r) => r.blockingCount > 0).length;
    return { ...t, total: t.rows.length, compliant, held, pct: t.rows.length ? Math.round((compliant / t.rows.length) * 100) : 100 };
  }), [data]);

  const attention = [
    { key: 'expired', label: 'Expired documents', value: s.overdueDocuments || 0, severity: 'critical', to: '/compliance/documents' },
    { key: 'holds', label: 'Assets on dispatch hold', value: s.blocked || 0, severity: 'critical', to: '/compliance/overview' },
    { key: 'missing', label: 'Missing documents', value: s.missingDocuments || 0, severity: 'warning', to: '/compliance/overview' },
    { key: 'due7', label: 'Expiring within 7 days', value: s.due7 || 0, severity: 'warning', to: '/compliance/documents' },
    { key: 'verify', label: 'Waiting for verification', value: s.unverifiedDocuments || 0, severity: 'info', to: '/compliance/documents' },
    { key: 'rejected', label: 'Rejected documents', value: s.rejectedDocuments || 0, severity: 'warning', to: '/compliance/documents' },
    { key: 'insurance', label: 'Insurance decisions waiting', value: queues.insurance ?? 0, severity: 'approval', to: '/compliance/insurance-review' },
    { key: 'renewals', label: 'Renewal actions open', value: queues.renewals ?? 0, severity: 'info', to: '/compliance/actions' },
  ].sort((a, b) => (b.value > 0) - (a.value > 0));
  const open = attention.filter((a) => a.value > 0).length;
  const calm = !loading && !open;

  const links = [
    ['Trucks', '/compliance/trucks'], ['Trailers', '/compliance/trailers'], ['Drivers', '/compliance/drivers'],
    ['Documents', '/compliance/documents'], ['Action desk', '/compliance/actions'], ['Dispatch check', '/compliance/dispatch'],
  ].map(([label, to]) => ({ label, onClick: () => nav(to) }));

  if (loading && !data) return <Deck label="Compliance"><DeckShimmer /></Deck>;
  if (error && !data) return (
    <Deck label="Compliance">
      <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => refresh()}>Retry</Button>}>
        Compliance data could not be loaded: {error}
      </Alert>
    </Deck>
  );

  const mix = [
    { key: 'ok', label: 'Compliant', value: s.compliant || 0, color: d.tone('success') },
    { key: 'expiring', label: 'Expiring', value: s.expiring || 0, color: d.tone('warning') },
    { key: 'expired', label: 'Expired', value: s.expired || 0, color: d.tone('error') },
    { key: 'missing', label: 'Missing', value: s.missing || 0, color: alpha(d.tone('error'), 0.6) },
    { key: 'unverified', label: 'Unverified', value: s.unverified || 0, color: d.tone('info') },
    { key: 'rejected', label: 'Rejected', value: s.rejected || 0, color: d.tone('secondary') },
  ];
  const buckets = [['≤ 7 days', s.due7], ['8–14 days', s.due14], ['15–30 days', s.due30], ['31–60 days', s.due60], ['61–90 days', s.due90]];
  const maxBucket = Math.max(1, ...buckets.map(([, v]) => v || 0));

  return (
    <Deck label="Compliance">
      <Hero
        kicker="Compliance"
        title={user?.firstName ? `${greeting()}, ${user.firstName}` : 'Compliance command'}
        lede={calm ? 'Every truck, trailer and driver document is in order.' : `${attentionAssets} of ${assets} assets need attention · ${due30} documents expire within 30 days.`}
        status={<StatusPill label={calm ? 'All clear' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={refreshing}
        onRefresh={refresh}
        refreshLabel="Refresh compliance dashboard"
        links={links}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
        <Stat delay={0} icon={VerifiedUserRoundedIcon} tone={(s.compliantPercent ?? 0) >= 90 ? 'success' : (s.compliantPercent ?? 0) >= 70 ? 'warning' : 'error'} label="Compliant" value={`${s.compliantPercent ?? 0}%`} onClick={() => nav('/compliance/overview')} detail={<Caption>{s.compliant || 0} of {assets} assets</Caption>} />
        <Stat delay={40} icon={PanToolRoundedIcon} tone={s.blocked ? 'error' : 'success'} label="Dispatch holds" value={s.blocked || 0} onClick={() => nav('/compliance/overview')} detail={<Caption>{s.renewalHold30 || 0} at risk within 30 days</Caption>} />
        <Stat delay={80} icon={EventBusyRoundedIcon} tone={due30 ? 'warning' : 'success'} label="Expiring ≤ 30 days" value={due30} onClick={() => nav('/compliance/documents')} detail={<Caption>{s.due7 || 0} within 7 days</Caption>} />
        <Stat delay={120} icon={ReportProblemRoundedIcon} tone={s.missingDocuments ? 'error' : 'success'} label="Missing documents" value={s.missingDocuments || 0} onClick={() => nav('/compliance/overview')} detail={<Caption>{s.overdueDocuments || 0} already expired</Caption>} />
      </Box>

      <Glass sx={{ mb: 2, p: { xs: 2.25, md: 2.75 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} alignItems={{ md: 'center' }}>
          <Ring value={s.compliantPercent ?? 0} caption="compliant" />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Eyebrow>Fleet compliance health</Eyebrow>
            <Typography sx={{ mt: 0.6, fontSize: d.fs(22), fontWeight: 700, letterSpacing: '-0.03em' }}>
              {calm ? 'Everything is in order' : `${attentionAssets} assets need attention`}
            </Typography>
            <Typography sx={{ mt: 0.6, mb: 1.75, fontSize: d.fs(13.5), color: 'text.secondary', maxWidth: 560 }}>
              {s.blocked ? `${s.blocked} cannot be dispatched until documents are fixed.` : 'Nothing is blocking dispatch right now.'}
            </Typography>
            <MixBar parts={mix} empty="No assets registered yet" />
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.25, minWidth: { md: 240 } }}>
            {[['Trucks', s.trucks || 0], ['Trailers', s.trailers || 0], ['Drivers', s.drivers || 0], ['To verify', s.unverifiedDocuments || 0]].map(([label, value]) => (
              <Box key={label} sx={{ px: 1.4, py: 1.2, borderRadius: '16px', bgcolor: d.subtle }}>
                <Typography sx={{ fontSize: d.fs(11), fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }}>{label}</Typography>
                <Typography sx={{ mt: 0.35, fontSize: d.fs(20), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
              </Box>
            ))}
          </Box>
        </Stack>
      </Glass>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 340px' }, gap: 1.75, alignItems: 'start' }}>
        <Stack spacing={1.75}>
          {/* Per asset type */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))' }, gap: 1.5 }}>
            {byType.map((t) => {
              const Icon = t.icon;
              const tone = t.pct >= 90 ? 'success' : t.pct >= 70 ? 'warning' : 'error';
              return (
                <ButtonBase key={t.key} onClick={() => nav(t.to)} sx={{ ...d.focus, ...d.card, p: 2, display: 'block', textAlign: 'left', '&:hover': { borderColor: alpha(d.navy, 0.35) } }}>
                  <Stack direction="row" spacing={1.25} alignItems="center">
                    <Box sx={{ width: 38, height: 38, borderRadius: '13px', display: 'grid', placeItems: 'center', bgcolor: alpha(d.tone(tone), 0.12), color: d.tone(tone) }}><Icon fontSize="small" /></Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: d.fs(13.5), fontWeight: 700 }}>{t.label}</Typography>
                      <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{t.compliant} / {t.total} compliant</Typography>
                    </Box>
                    <Typography sx={{ fontSize: d.fs(20), fontWeight: 700, color: d.tone(tone), fontVariantNumeric: 'tabular-nums' }}>{t.pct}%</Typography>
                  </Stack>
                  <LinearProgress variant="determinate" value={t.pct} sx={{ mt: 1.5, height: 7, borderRadius: 99, bgcolor: d.track, '& .MuiLinearProgress-bar': { bgcolor: d.tone(tone), borderRadius: 99 } }} />
                  <Typography sx={{ mt: 1, fontSize: d.fs(12), color: t.held ? d.tone('error') : 'text.secondary', fontWeight: 600 }}>{t.held ? `${t.held} on dispatch hold` : 'No dispatch holds'}</Typography>
                </ButtonBase>
              );
            })}
          </Box>

          {/* Renewals due */}
          <Glass sx={{ p: 2.25 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1.5 }}>
              <Box>
                <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Renewals due</Typography>
                <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>Documents expiring in the next 90 days</Typography>
              </Box>
              <ButtonBase onClick={() => nav('/compliance/actions')} sx={{ ...d.focus, borderRadius: 2, px: 1, py: 0.5, fontSize: d.fs(12.5), fontWeight: 700, color: d.navy }}>Action desk</ButtonBase>
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 1, alignItems: 'end', height: 130 }}>
              {buckets.map(([label, v], i) => (
                <Stack key={label} alignItems="center" justifyContent="flex-end" sx={{ height: '100%' }}>
                  <Typography sx={{ fontSize: d.fs(13), fontWeight: 700, fontVariantNumeric: 'tabular-nums', mb: 0.5 }}>{v || 0}</Typography>
                  <Box sx={{ width: '70%', height: `${Math.max(4, ((v || 0) / maxBucket) * 80)}px`, borderRadius: '8px 8px 4px 4px', bgcolor: i === 0 ? d.tone('error') : i < 3 ? d.tone('warning') : alpha(d.navy, 0.45) }} />
                  <Typography sx={{ mt: 0.6, fontSize: d.fs(11), color: 'text.secondary', textAlign: 'center' }}>{label}</Typography>
                </Stack>
              ))}
            </Box>
          </Glass>

          {/* Next expiries */}
          <Glass>
            <Box sx={{ px: 2.25, pt: 2, pb: 1 }}>
              <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Next to expire</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>Soonest first</Typography>
            </Box>
            <Box sx={{ px: 1, pb: 1.25 }}>
              {(data?.upcoming || []).slice(0, 8).map((x) => {
                const urgent = x.daysLeft != null && x.daysLeft <= 7;
                return (
                  <ButtonBase key={`${x.assetId}-${x.typeCode}`} onClick={() => nav(x.ownerType === 'TRAILER' ? '/compliance/trailers' : x.ownerType === 'DRIVER' ? '/compliance/drivers' : '/compliance/trucks')}
                    sx={{ ...d.focus, width: '100%', justifyContent: 'flex-start', gap: 1.25, px: 1.15, py: 1, borderRadius: '14px', textAlign: 'left', '&:hover': { bgcolor: d.subtle } }}>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography sx={{ fontSize: d.fs(13.5), fontWeight: 700 }} noWrap>{x.registrationNumber} · {x.label || pretty(x.typeCode)}</Typography>
                      <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{pretty(x.ownerType === 'VEHICLE' ? 'TRUCK' : x.ownerType)} · expires {day(x.expiryDate)}{x.blocksTrip ? ' · blocks trips' : ''}</Typography>
                    </Box>
                    <Box sx={{ px: 1, height: 24, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: d.fs(12), fontWeight: 700,
                      color: x.daysLeft < 0 || urgent ? d.tone('error') : d.tone('warning'), bgcolor: alpha(x.daysLeft < 0 || urgent ? d.tone('error') : d.tone('warning'), 0.1) }}>
                      {x.daysLeft == null ? '—' : x.daysLeft < 0 ? `${-x.daysLeft}d overdue` : `${x.daysLeft}d`}
                    </Box>
                  </ButtonBase>
                );
              })}
              {!(data?.upcoming || []).length && <Typography sx={{ px: 1.5, py: 3, textAlign: 'center', color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>Nothing expires in the next 90 days</Typography>}
            </Box>
          </Glass>
        </Stack>

        <Stack spacing={1.75}>
          <Glass>
            <Box sx={{ px: 2.25, pt: 2, pb: 0.5 }}>
              <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Needs attention</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{open ? `${open} queues with work` : 'All queues are clear'}</Typography>
            </Box>
            <Box sx={{ px: 1, pb: 1.25 }}>
              {attention.map((a) => <SignalButton key={a.key} label={a.label} value={a.value} severity={a.value ? a.severity : 'healthy'} onClick={() => nav(a.to)} />)}
            </Box>
          </Glass>

          {!!(data?.topRiskKinds || []).length && (
            <Glass>
              <Box sx={{ px: 2.25, pt: 2, pb: 0.5 }}>
                <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Biggest gaps</Typography>
                <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>Requirements with the most problems</Typography>
              </Box>
              <Box sx={{ px: 1, pb: 1.25 }}>
                {data.topRiskKinds.slice(0, 6).map((k) => <SignalButton key={k.kind} label={k.label || pretty(k.kind)} value={k.count} severity="warning" onClick={() => nav('/compliance/overview')} />)}
              </Box>
            </Glass>
          )}

          {!!(data?.operationReadiness || []).length && (
            <Glass sx={{ p: 2.25 }}>
              <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Trucks ready by operation</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary', mb: 1.25 }}>Documents valid for the trip type</Typography>
              <Stack spacing={1.1}>
                {data.operationReadiness.map((o) => {
                  const pct = o.trucks?.readyPercent ?? 0;
                  return (
                    <Box key={o.operation}>
                      <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: d.fs(12.5), fontWeight: 600 }}>{o.trucks?.label || pretty(o.operation)}</Typography><Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700 }}>{o.trucks?.ready ?? 0}/{o.trucks?.total ?? 0}</Typography></Stack>
                      <LinearProgress variant="determinate" value={pct} sx={{ mt: 0.5, height: 6, borderRadius: 99, bgcolor: d.track, '& .MuiLinearProgress-bar': { bgcolor: d.tone(pct >= 80 ? 'success' : pct >= 50 ? 'warning' : 'error'), borderRadius: 99 } }} />
                    </Box>
                  );
                })}
              </Stack>
            </Glass>
          )}

          {/* Not in Fleet Register */}
          {unregistered && unregistered.length > 0 && (
            <Glass>
              {/* Header */}
              <Box sx={{ px: 2.25, pt: 2, pb: 0.5 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography sx={{ fontSize: d.fs(15), fontWeight: 700, flex: 1 }}>Not in Fleet Register</Typography>
                  <Chip label={unregistered.length} size="small" color="error" sx={{ fontWeight: 700, height: 20, fontSize: 11 }} />
                </Stack>
                <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>From compliance imports — add to Fleet then mark done</Typography>
              </Box>

              {/* Select-all row */}
              <Stack direction="row" alignItems="center" sx={{ px: 1.5, pt: 0.5, pb: 0.25 }}>
                <Checkbox size="small" checked={allUnregSelected} indeterminate={unregSelectedIds.size > 0 && !allUnregSelected}
                  onChange={toggleAllUnreg} sx={{ p: 0.5 }} />
                <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary', flex: 1, ml: 0.5 }}>
                  {unregSelectedIds.size > 0 ? `${unregSelectedIds.size} selected` : 'Select all'}
                </Typography>
                {unregSelectedIds.size > 0 && (
                  <Stack direction="row" spacing={0.75}>
                    <Tooltip title={unregSelectedIds.size === 1 ? 'Go add this asset in Fleet' : 'Opens Fleet — add each asset'}>
                      <ButtonBase onClick={() => {
                        const first = unregistered.find((r) => unregSelectedIds.has(r.id));
                        nav(first?.ownerType === 'TRAILER' ? '/fleet/trailers' : '/fleet/vehicles');
                      }} sx={{ ...d.focus, px: 1.2, py: 0.5, borderRadius: 2, color: d.navy, fontSize: d.fs(12), fontWeight: 700, display: 'flex', gap: 0.5, border: `1px solid ${alpha(d.navy, 0.2)}` }}>
                        <AddRoundedIcon sx={{ fontSize: 13 }} />Add {unregSelectedIds.size > 1 ? `(${unregSelectedIds.size})` : ''}
                      </ButtonBase>
                    </Tooltip>
                    <Tooltip title="Mark selected as resolved">
                      <ButtonBase onClick={() => resolveUnregistered(unregSelectedIds)}
                        sx={{ ...d.focus, px: 1.2, py: 0.5, borderRadius: 2, color: 'success.main', fontSize: d.fs(12), fontWeight: 700, display: 'flex', gap: 0.5, border: `1px solid ${alpha('#22c55e', 0.3)}` }}>
                        <CheckRoundedIcon sx={{ fontSize: 13 }} />Done {unregSelectedIds.size > 1 ? `(${unregSelectedIds.size})` : ''}
                      </ButtonBase>
                    </Tooltip>
                  </Stack>
                )}
              </Stack>

              {/* Asset rows */}
              <Box sx={{ px: 0.75, pb: 1.25 }}>
                {unregistered.map((row) => {
                  const checked = unregSelectedIds.has(row.id);
                  return (
                    <Stack key={row.id} direction="row" alignItems="center"
                      sx={{ px: 0.75, py: 0.75, borderRadius: '12px', bgcolor: checked ? alpha(d.navy, 0.05) : 'transparent', '&:hover': { bgcolor: d.subtle }, transition: 'background .15s' }}>
                      <Checkbox size="small" checked={checked} onChange={() => toggleUnreg(row.id)} sx={{ p: 0.5 }} />
                      <Box sx={{ flex: 1, minWidth: 0, ml: 0.5 }}>
                        <Typography sx={{ fontSize: d.fs(13.5), fontWeight: 700 }} noWrap>{row.registrationNumber}</Typography>
                        <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>
                          {row.ownerType === 'TRAILER' ? 'Trailer' : 'Truck'} · seen {row.occurrences}×
                        </Typography>
                      </Box>
                      <ButtonBase onClick={() => nav(row.ownerType === 'TRAILER' ? '/fleet/trailers' : '/fleet/vehicles')}
                        sx={{ ...d.focus, px: 1, py: 0.4, borderRadius: 2, color: d.navy, fontSize: d.fs(11.5), fontWeight: 700, display: 'flex', gap: 0.4 }}>
                        <AddRoundedIcon sx={{ fontSize: 13 }} />Add
                      </ButtonBase>
                      <ButtonBase onClick={() => resolveUnregistered(new Set([row.id]))}
                        sx={{ ...d.focus, ml: 0.5, px: 1, py: 0.4, borderRadius: 2, color: 'success.main', fontSize: d.fs(11.5), fontWeight: 700, display: 'flex', gap: 0.4 }}>
                        <CheckRoundedIcon sx={{ fontSize: 13 }} />Done
                      </ButtonBase>
                    </Stack>
                  );
                })}
              </Box>
            </Glass>
          )}

          <ButtonBase onClick={() => nav('/compliance/insurance-review')} sx={{ ...d.focus, ...d.card, p: 2, textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center', '&:hover': { borderColor: alpha(d.navy, 0.35) } }}>
            <Box>
              <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }}>Insurance or company cost</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{queues.insurance ? `${queues.insurance} repair decisions waiting` : 'Decide who pays for SHEQ repairs'}</Typography>
            </Box>
            <ArrowOutwardRoundedIcon sx={{ color: 'text.secondary' }} />
          </ButtonBase>
        </Stack>
      </Box>
    </Deck>
  );
}

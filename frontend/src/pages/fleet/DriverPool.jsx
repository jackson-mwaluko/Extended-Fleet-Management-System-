/*
 * Driver Pool: the Driver Pool Officer's dashboard. Only for that duty
 * (fleet.driver.pool.manage; Super Admin holds every permission).
 *
 *   figures    active drivers, in the reserve pool, without a truck, without a
 *              login, added in 30 days, licences running out
 *   pool       every reserve driver with no truck: avatar, phone, last truck;
 *              take them out of the pool or see their truck history
 *   recent     drivers added lately, with photo, login and truck
 *   no login   drivers who cannot sign in yet, with a Create login button
 *   changes    the latest driver exchanges: who came off which truck and where they went
 *
 * Reads /fleet/driver-pool/summary and /fleet/driver-exchanges.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, ButtonBase, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import GroupAddIcon from '@mui/icons-material/GroupAddOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import KeyOffIcon from '@mui/icons-material/KeyOffOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import EventBusyIcon from '@mui/icons-material/EventBusyOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizRounded';
import PersonRemoveIcon from '@mui/icons-material/PersonRemoveOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import LockIcon from '@mui/icons-material/LockOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useConfirm } from '../../context/ConfirmContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { FigureTile, PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { AssetPicture, DriverAvatar } from '../../components/fleet/AssetVisuals.jsx';
import DriverExchangeHistory, { WENT_COLOUR } from '../../components/fleet/DriverExchangeHistory.jsx';
import ViewToggle, { useViewMode } from '../../components/common/ViewToggle.jsx';
import { pageSx } from './_ui.jsx';
import FleetOpsImport from '../../components/fleet/FleetOpsImport.jsx';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';

// Bulk upload from the Driver Pool: the drivers it adds go into the reserve pool.
const POOL_IMPORT_COLUMNS = [{ key: 'driverName', label: 'Driver', bold: true }, { key: 'action', label: 'Action' }];

const TEAL = '#0d9488';
const date = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const card = { borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' };

function Section({ icon: Icon, colour, title, sub, action, children }) {
  return (
    <Box sx={{ ...card, p: 2 }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.12) }}><Icon sx={{ fontSize: 20 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 900 }}>{title}</Typography>
          {sub && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{sub}</Typography>}
        </Box>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

/** One driver as a card: avatar, name, phone, truck or last truck. */
function DriverCard({ d, actions, ring }) {
  return (
    <Box sx={{ p: 1.5, borderRadius: '16px', border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 1.1 }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <DriverAvatar photoUrl={d.photoUrl} size={50} ring={ring} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 14, fontWeight: 900 }} noWrap>{d.name}</Typography>
          {d.phone ? <Stack direction="row" spacing={0.4} alignItems="center"><PhoneIcon sx={{ fontSize: 13, color: 'text.secondary' }} /><Typography component="a" href={`tel:${d.phone}`} sx={{ fontSize: 12, color: 'text.secondary', textDecoration: 'none' }}>{d.phone}</Typography></Stack>
            : <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>No phone</Typography>}
        </Box>
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 0.75, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
        <AssetPicture kind="TRUCK" photoUrl={d.truck?.photoUrl} height={34} sx={{ width: 54, borderRadius: '9px' }} />
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 12.5, fontWeight: 850 }} noWrap>{d.truck ? d.truck.registrationNumber : d.lastTruck?.registrationNumber ? `Last: ${d.lastTruck.registrationNumber}` : 'Never had a truck'}</Typography>
          <Typography sx={{ fontSize: 11, color: 'text.secondary' }} noWrap>{d.truck ? (d.coordinator ? `TC ${d.coordinator}` : 'On a truck') : d.lastTruck?.until ? `Until ${date(d.lastTruck.until)}` : 'No truck'}</Typography>
        </Box>
      </Stack>
      {actions && <Stack direction="row" spacing={0.75}>{actions}</Stack>}
    </Box>
  );
}

/** The same driver as one row, for the list view. */
function DriverRow({ d, ring, badges, actions }) {
  const truckLine = d.truck ? d.truck.registrationNumber : d.lastTruck?.registrationNumber ? `Last: ${d.lastTruck.registrationNumber}` : 'Never had a truck';
  const truckSub = d.truck ? (d.coordinator ? `TC ${d.coordinator}` : 'On a truck') : d.lastTruck?.until ? `Until ${date(d.lastTruck.until)}` : 'No truck';
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '40px minmax(0,1fr) auto', md: '40px minmax(160px,1.3fr) minmax(130px,1fr) minmax(150px,1fr) auto' }, gap: 1.25, alignItems: 'center', px: 1, py: 0.8, borderTop: '1px solid', borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}>
      <DriverAvatar photoUrl={d.photoUrl} size={38} ring={ring} />
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" spacing={0.6} alignItems="center" sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 900 }} noWrap>{d.name}</Typography>
          {badges}
        </Stack>
        <Typography sx={{ display: { md: 'none' }, fontSize: 11.5, color: 'text.secondary' }} noWrap>{d.phone || 'No phone'} · {truckLine}</Typography>
      </Box>
      <Typography sx={{ display: { xs: 'none', md: 'block' }, fontSize: 12.5, color: 'text.secondary' }} noWrap>
        {d.phone ? <Box component="a" href={`tel:${d.phone}`} sx={{ color: 'inherit', textDecoration: 'none' }}>{d.phone}</Box> : 'No phone'}
      </Typography>
      <Box sx={{ display: { xs: 'none', md: 'block' }, minWidth: 0 }}>
        <Typography sx={{ fontSize: 12.5, fontWeight: 850 }} noWrap>{truckLine}</Typography>
        <Typography sx={{ fontSize: 11, color: 'text.secondary' }} noWrap>{truckSub}</Typography>
      </Box>
      <Stack direction="row" spacing={0.75} justifyContent="flex-end">{actions}</Stack>
    </Box>
  );
}

const pill = { flex: 1, borderRadius: '10px', textTransform: 'none', fontWeight: 800, fontSize: 12, height: 30 };

export default function DriverPool() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const confirm = useConfirm();
  const { can, loading: permsLoading } = useFleetPermissions();
  const allowed = can('fleet.driver.pool.manage');
  const [data, setData] = useState(null);
  const [changes, setChanges] = useState(null);
  const [history, setHistory] = useState(null);
  const [busy, setBusy] = useState(null);
  const [view, setView] = useViewMode('driverPool');

  const [importOpen, setImportOpen] = useState(0); // bumping it opens the bulk upload
  const load = useCallback(async () => {
    try {
      const [s, x] = await Promise.all([
        api.get('/fleet/driver-pool/summary', { _silent: true }),
        api.get('/fleet/driver-exchanges', { params: { days: 30 }, _silent: true }).catch(() => ({ data: { data: [] } })),
      ]);
      setData(s.data.data); setChanges((x.data.data || []).slice(0, 8));
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load the Driver Pool'); setData((d) => d || { totals: {}, added: {}, pool: [], recent: [], noLogin: [] }); setChanges([]); }
  }, [toast]);
  useEffect(() => { if (allowed) load(); }, [load, allowed]);

  const takeOut = async (d) => {
    if (!(await confirm({ title: `Take ${d.name} out of the reserve pool?`, message: 'They go back to a normal (General) driver and no longer show to every TC.', confirmLabel: 'Take out' }))) return;
    setBusy(d.id);
    try { await api.post(`/fleet/drivers/${d.id}/reserve`, { reserve: false }, { _silent: true }); toast.success('Driver taken out of the reserve pool'); await load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not change the reserve pool'); }
    finally { setBusy(null); }
  };
  const createLogin = async (d) => {
    if (!(await confirm({ title: `Create a login for ${d.name}?`, message: 'They get a FleetOps login for the driver app.', confirmLabel: 'Create login', icon: PersonAddIcon }))) return;
    setBusy(d.id);
    try {
      const { data: r } = await api.post(`/fleet/drivers/${d.id}/create-login`, {}, { _silent: true });
      await confirm({ title: 'Login created', message: `Username: ${r.data.loginIdentifier}\nTemporary password: ${r.data.temporaryPassword}\n\nGive these to the driver now; they are shown only once.`, confirmLabel: 'Done', cancelLabel: 'Close' });
      await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create the login'); }
    finally { setBusy(null); }
  };

  const poolActions = (d, extra = {}) => <>
    <Button size="small" variant="outlined" startIcon={<SwapHorizIcon sx={{ fontSize: 15 }} />} onClick={() => setHistory({ driverId: d.id, title: d.name })} sx={{ ...pill, ...extra, borderColor: 'divider', color: 'text.primary' }}>History</Button>
    <Button size="small" variant="outlined" startIcon={<PersonRemoveIcon sx={{ fontSize: 15 }} />} disabled={busy === d.id} onClick={() => takeOut(d)} sx={{ ...pill, ...extra, color: TEAL, borderColor: alpha(TEAL, 0.4) }}>Take out</Button>
  </>;
  const smallChip = (label, colour) => <Box component="span" sx={{ px: 0.8, py: 0.15, borderRadius: 99, fontSize: 10.5, fontWeight: 850, flexShrink: 0, color: colour, bgcolor: alpha(colour, 0.12) }}>{label}</Box>;

  const t = data?.totals || {}; const a = data?.added || {};
  const headBtn = { borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38, whiteSpace: 'nowrap' };

  if (!permsLoading && !allowed) {
    return (
      <Box sx={pageSx}>
        <Stack alignItems="center" spacing={1} sx={{ ...card, py: 6, textAlign: 'center' }}>
          <LockIcon sx={{ fontSize: 36, color: 'text.disabled' }} />
          <Typography sx={{ fontWeight: 900 }}>The Driver Pool is for Driver Pool Officers</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Ask your administrator for the Driver Pool Officer duty in Settings → Fleet Access.</Typography>
        </Stack>
      </Box>
    );
  }

  return (
    <Box sx={pageSx}>
      <PageTitle icon={GroupsIcon} title="Driver Pool" lede="Your drivers at a glance: the reserve pool every TC can pick from, new drivers, logins and the latest driver changes.">
        <ViewToggle value={view} onChange={setView} />
        <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} sx={{ ...headBtn, borderColor: 'divider', color: 'text.primary' }}>Refresh</Button>
        <Button variant="outlined" startIcon={<SwapHorizIcon />} onClick={() => setHistory({})} sx={{ ...headBtn, borderColor: 'divider', color: 'text.primary' }}>Exchange history</Button>
        <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => setImportOpen((n) => n + 1)} sx={{ ...headBtn, borderColor: 'divider', color: 'text.primary' }}>Bulk upload</Button>
        <FleetOpsImport hideTrigger openRequest={importOpen} icon={UploadFileIcon} color="primary" title="Bulk upload drivers"
          templateUrl="/fleet/import/drivers/template" previewUrl="/fleet/import/drivers/preview?reservePool=1" importUrl="/fleet/import/drivers?reservePool=1"
          columns={POOL_IMPORT_COLUMNS}
          helpLines={[
            'Download the template, fill one driver per row, then upload it.',
            'Required: Driver Name. Licence and passport numbers are checked so nobody is added twice.',
            'New drivers go into the reserve pool (no TC, no truck) and get a Driver ID. Drivers already in the system are updated, not moved.',
          ]}
          onDone={() => { toast.success('Drivers uploaded to the reserve pool'); load(); }} />
        <Button variant="contained" disableElevation startIcon={<PersonAddIcon />} onClick={() => navigate('/fleet/drivers?new=1')} sx={{ ...headBtn, color: '#fff' }}>Add driver</Button>
      </PageTitle>

      {/* ── Figures, one row ── */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0,1fr))', lg: 'repeat(6, minmax(0,1fr))' } }}>
        <FigureTile icon={BadgeIcon} color="#4f46e5" value={data ? t.drivers : null} label="Active drivers" hint={data ? `${t.onTrip || 0} on a trip · ${t.former || 0} former` : undefined} onClick={() => navigate('/fleet/drivers')} />
        <FigureTile icon={GroupAddIcon} color={TEAL} value={data ? t.inPool : null} label="Reserve pool" hint="Any TC can pick them" />
        <FigureTile icon={LocalShippingIcon} color="#d97706" value={data ? t.noTruck : null} label="Without a truck" hint="Not in the pool, no truck" />
        <FigureTile icon={KeyOffIcon} color="#7c3aed" value={data ? t.noLogin : null} label="No login" hint="Cannot use the driver app" />
        <FigureTile icon={PersonAddIcon} color="#16a34a" value={data ? a.added30 : null} label="Added in 30 days" hint={data ? `${a.addedMonth || 0} this month · ${a.added7 || 0} this week` : undefined} />
        <FigureTile icon={EventBusyIcon} color="#dc2626" value={data ? t.licenceExpiring : null} label="Licence ending" hint="Expired or within 30 days" />
      </Box>

      {/* ── Reserve pool ── */}
      <Box sx={{ mb: 1.75 }}>
        <Section icon={GroupAddIcon} colour={TEAL} title="Reserve pool" sub="Reserve drivers with no truck. Every Transport Coordinator can pick them for a truck."
          action={data && <Box component="span" sx={{ px: 1.2, py: 0.3, borderRadius: 99, fontSize: 13, fontWeight: 900, color: '#fff', bgcolor: TEAL }}>{data.pool.length}</Box>}>
          {!data ? <Skeleton variant="rounded" height={150} /> : !data.pool.length ? (
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>The pool is empty. Put drivers without a truck in it from the Drivers page, or tick "Put in the reserve pool" when adding one.</Typography>
          ) : view === 'list' ? (
            <Box>
              {data.pool.map((d) => (
                <DriverRow key={d.id} d={d} ring={alpha(TEAL, 0.55)} actions={poolActions(d, { flex: 'none', px: 1.5 })} />
              ))}
            </Box>
          ) : (
            <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
              {data.pool.map((d) => (
                <DriverCard key={d.id} d={d} ring={alpha(TEAL, 0.55)} actions={poolActions(d)} />
              ))}
            </Box>
          )}
        </Section>
      </Box>

      <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', xl: 'minmax(0,1.4fr) minmax(0,1fr)' }, alignItems: 'start' }}>
        {/* ── Recently added ── */}
        <Section icon={PersonAddIcon} colour="#16a34a" title="Recently added" sub="The newest drivers, with their login and truck">
          {!data ? <Skeleton variant="rounded" height={200} /> : view === 'list' ? (
            <Box>
              {data.recent.slice(0, 20).map((d) => (
                <DriverRow key={d.id} d={d} ring={d.hasLogin ? alpha('#16a34a', 0.55) : '#cbd5e1'}
                  badges={<>{d.inPool && smallChip('Pool', TEAL)}{!d.hasLogin && smallChip('No login', '#7c3aed')}</>}
                  actions={<Tooltip title={d.addedBy ? `Added by ${d.addedBy}` : ''}><Typography sx={{ fontSize: 12, color: 'text.secondary', whiteSpace: 'nowrap' }}>{date(d.createdAt)}</Typography></Tooltip>} />
              ))}
            </Box>
          ) : (
            <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
              {data.recent.slice(0, 9).map((d) => (
                <Box key={d.id} sx={{ position: 'relative' }}>
                  <DriverCard d={d} ring={d.hasLogin ? alpha('#16a34a', 0.55) : '#cbd5e1'} />
                  <Stack direction="row" spacing={0.5} sx={{ position: 'absolute', top: 10, right: 10 }}>
                    {d.inPool && <Box component="span" sx={{ px: 0.8, py: 0.15, borderRadius: 99, fontSize: 10.5, fontWeight: 850, color: TEAL, bgcolor: alpha(TEAL, 0.12) }}>Pool</Box>}
                    <Tooltip title={`Added ${date(d.createdAt)}${d.addedBy ? ` by ${d.addedBy}` : ''}`}><Box component="span" sx={{ px: 0.8, py: 0.15, borderRadius: 99, fontSize: 10.5, fontWeight: 800, color: 'text.secondary', bgcolor: (th) => alpha(th.palette.text.primary, 0.06) }}>{date(d.createdAt).slice(0, 6)}</Box></Tooltip>
                  </Stack>
                </Box>
              ))}
            </Box>
          )}
        </Section>

        <Stack spacing={1.75}>
          {/* ── No login ── */}
          <Section icon={KeyOffIcon} colour="#7c3aed" title="Cannot sign in yet" sub={data ? `${t.noLogin || 0} drivers without a login` : undefined}>
            {!data ? <Skeleton variant="rounded" height={120} /> : !data.noLogin.length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Every driver has a login.</Typography> : (
              <Stack spacing={0.75}>
                {data.noLogin.slice(0, 6).map((d) => (
                  <Stack key={d.id} direction="row" spacing={1.1} alignItems="center" sx={{ p: 0.75, borderRadius: '12px', bgcolor: (th) => alpha(th.palette.text.primary, 0.025) }}>
                    <DriverAvatar photoUrl={d.photoUrl} size={34} ring="#cbd5e1" sx={{ filter: 'grayscale(1)' }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 13, fontWeight: 800 }} noWrap>{d.name}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{d.truck?.registrationNumber || 'No truck'}</Typography>
                    </Box>
                    <Button size="small" variant="outlined" startIcon={<PersonAddIcon sx={{ fontSize: 15 }} />} disabled={busy === d.id} onClick={() => createLogin(d)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, fontSize: 12, height: 30, flexShrink: 0 }}>Create login</Button>
                  </Stack>
                ))}
              </Stack>
            )}
          </Section>

          {/* ── Latest driver changes ── */}
          <Section icon={SwapHorizIcon} colour="#4f46e5" title="Latest driver changes" sub="Last 30 days" action={<ButtonBase onClick={() => setHistory({})} sx={{ fontSize: 12.5, fontWeight: 800, color: 'primary.main', borderRadius: '8px', px: 0.75 }}>See all</ButtonBase>}>
            {!changes ? <Skeleton variant="rounded" height={120} /> : !changes.length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No driver changes in the last 30 days.</Typography> : (
              <Stack spacing={0.75}>
                {changes.map((e) => (
                  <Stack key={e.id} direction="row" spacing={1} alignItems="center" sx={{ p: 0.75, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
                    <AssetPicture kind="TRUCK" height={34} sx={{ width: 54, borderRadius: '9px' }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 12.5, fontWeight: 850 }} noWrap>{e.truck} · {date(e.at)}</Typography>
                      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{e.outgoing?.name || '—'}</Typography>
                        <ArrowForwardIcon sx={{ fontSize: 13, color: 'text.disabled' }} />
                        <Typography sx={{ fontSize: 11.5, fontWeight: 700 }} noWrap>{e.incoming?.name || 'nobody'}</Typography>
                      </Stack>
                    </Box>
                    {e.outgoing?.wentTo && <Box component="span" sx={{ px: 0.8, py: 0.2, borderRadius: 99, fontSize: 10.5, fontWeight: 800, flexShrink: 0, color: WENT_COLOUR[e.outgoing.wentTo.kind] || '#64748b', bgcolor: alpha(WENT_COLOUR[e.outgoing.wentTo.kind] || '#64748b', 0.1) }}>{e.outgoing.wentTo.label}</Box>}
                  </Stack>
                ))}
              </Stack>
            )}
          </Section>
        </Stack>
      </Box>

      <DriverExchangeHistory open={!!history} onClose={() => setHistory(null)} driverId={history?.driverId || null} title={history?.title || ''} />
    </Box>
  );
}

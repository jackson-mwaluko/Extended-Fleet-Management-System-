import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Avatar, Chip, TextField,
  InputAdornment, Button, ToggleButtonGroup, ToggleButton, Skeleton, Divider, Tooltip, Collapse, Link, MenuItem,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import SearchIcon from '@mui/icons-material/Search';
import AddCircleIcon from '@mui/icons-material/AddCircleOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import LoginIcon from '@mui/icons-material/LoginOutlined';
import LogoutIcon from '@mui/icons-material/LogoutOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import UploadIcon from '@mui/icons-material/CloudUploadOutlined';
import BoltIcon from '@mui/icons-material/BoltOutlined';
import HistoryIcon from '@mui/icons-material/History';
import PhoneIcon from '@mui/icons-material/PhoneAndroidOutlined';
import ComputerIcon from '@mui/icons-material/ComputerOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import LocationOffIcon from '@mui/icons-material/LocationOffOutlined';
import { api } from '../api/client.js';
import { PageHeader, EmptyState } from '../components/common/ui.jsx';
import { PillTabs, Facts } from '../components/design/index.jsx';
import MobileDevices, { mapUrl, LOCATION_STATUS } from './MobileDevices.jsx';

// Map an action verb → colour + icon. Falls back gracefully for unknown verbs.
const ACTION_META = {
  CREATE: { color: '#22c55e', icon: AddCircleIcon, label: 'Created' },
  UPDATE: { color: '#3b82f6', icon: EditIcon, label: 'Updated' },
  DELETE: { color: '#ef4444', icon: DeleteIcon, label: 'Deleted' },
  RESTORE: { color: '#22c55e', icon: AddCircleIcon, label: 'Restored' },
  LOGIN: { color: '#8b5cf6', icon: LoginIcon, label: 'Signed in' },
  LOGOUT: { color: '#64748b', icon: LogoutIcon, label: 'Signed out' },
  ASSIGN: { color: '#f59e0b', icon: SwapHorizIcon, label: 'Assigned' },
  UNASSIGN: { color: '#f97316', icon: SwapHorizIcon, label: 'Unassigned' },
  IMPORT: { color: '#06b6d4', icon: UploadIcon, label: 'Imported' },
  STATUS_CHANGE: { color: '#0ea5e9', icon: BoltIcon, label: 'Status change' },
  APP_OPEN: { color: '#14b8a6', icon: PhoneIcon, label: 'Opened the mobile app', bare: true },
  APP_FIRST_SEEN: { color: '#0d9488', icon: PhoneIcon, label: 'Started using the mobile app on a new phone', bare: true },
};
// Sign-in and sign-out read better without "a Auth" after them.
const BARE_ENTITIES = new Set(['Auth']);
const metaFor = (action) => ACTION_META[action] || { color: '#6366f1', icon: BoltIcon, label: (action || 'Action').replace(/_/g, ' ') };

const ACTION_FILTERS = ['ALL', 'CREATE', 'UPDATE', 'DELETE', 'RESTORE', 'ASSIGN', 'LOGIN', 'LOGOUT', 'APP_OPEN'];

/** Which app the action came from (rows logged before this was recorded have none). */
export function clientOf(row) {
  const c = row?.metadata && typeof row.metadata === 'object' ? row.metadata.client : null;
  if (!c?.channel) return null;
  const where = { location: c.location || null, locationStatus: c.locationStatus || null };
  if (c.channel === 'mobile') return { mobile: true, label: c.model ? `Mobile · ${c.model}` : 'Mobile app', title: [c.model, c.osVersion, c.appVersion && `app ${c.appVersion}`].filter(Boolean).join(' · ') || 'Mobile app', ...where };
  return { mobile: false, label: c.browser ? `Web · ${c.browser}` : 'Web', title: [c.browser, c.os].filter(Boolean).join(' on ') || 'Web app', ...where };
}

const DEVICE_TYPES = { computer: 'Computer', phone: 'Phone', tablet: 'Tablet' };
const fullWhen = (d) => new Date(d).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const mono = (v) => <Box component="span" sx={{ fontFamily: 'monospace', fontSize: 12, wordBreak: 'break-all' }}>{v}</Box>;
const pretty = (v) => (v == null ? null : typeof v === 'object' ? mono(JSON.stringify(v)) : String(v));

function DetailBlock({ title, rows }) {
  const shown = rows.filter((r) => r && r[1] != null && r[1] !== '');
  if (!shown.length) return null;
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="overline" fontWeight={800} color="text.secondary" sx={{ letterSpacing: 1, display: 'block', mb: 0.5 }}>{title}</Typography>
      <Facts rows={shown} labelWidth={120} />
    </Box>
  );
}

/** Everything recorded about one action: who, what, when, which app or browser, where. */
export function ActivityDetails({ row }) {
  const meta = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? row.metadata : null;
  const c = meta?.client || null;
  const loc = c?.location || null;
  const m = metaFor(row.action);
  const other = meta ? Object.entries(meta).filter(([k]) => k !== 'client') : [];
  const u = row.user;
  return (
    <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, pt: 1.5 }}>
      <DetailBlock title="Who and what" rows={[
        ['Person', u ? fullName(u) : 'System'],
        ['Email', u?.email],
        ['Username', u?.username],
        ['Role', u?.role?.replace(/_/g, ' ')],
        ['Action', m.label],
        ['Record', row.entity],
        ['Record id', row.entityId ? mono(row.entityId) : null],
        ['When', fullWhen(row.createdAt)],
      ]} />
      {!c ? (
        <DetailBlock title="App and device" rows={[['Recorded', 'App, device and location were not recorded for this entry (logged before device tracking, or by the system).'], ['IP address', row.ipAddress]]} />
      ) : (
        <DetailBlock title={c.channel === 'mobile' ? 'Mobile app' : 'Web browser'} rows={c.channel === 'mobile' ? [
          ['App', 'FleetOps mobile app'],
          ['App version', c.appVersion],
          ['Phone', c.model],
          ['System', c.osVersion],
          ['Platform', c.platform],
          ['Install id', c.deviceId ? mono(c.deviceId) : null],
          ['IP address', row.ipAddress],
        ] : [
          ['App', 'Web app'],
          ['Browser', c.browser],
          ['System', c.os],
          ['Device', DEVICE_TYPES[c.deviceType] || c.deviceType],
          ['IP address', row.ipAddress],
          ['User agent', c.userAgent ? mono(c.userAgent) : null],
        ]} />
      )}
      {c && (
        <DetailBlock title="Location" rows={loc ? [
          ['Coordinates', `${loc.lat.toFixed(6)}, ${loc.lng.toFixed(6)}`],
          ['Accuracy', loc.accuracy != null ? `within ${loc.accuracy} m` : null],
          ['Taken', loc.at ? fullWhen(loc.at) : null],
          ['Map', <Link href={mapUrl(loc.lat, loc.lng)} target="_blank" rel="noopener noreferrer" fontWeight={700}>Open in Google Maps</Link>],
        ] : [['Location', LOCATION_STATUS[c.locationStatus] || 'Not sent']]} />
      )}
      {other.length > 0 && <DetailBlock title="Other details" rows={other.map(([k, v]) => [k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (x) => x.toUpperCase()), pretty(v)])} />}
    </Box>
  );
}

/** Where the action happened: a map link, or why there is no location. */
function PlaceChip({ client }) {
  const loc = client?.location;
  if (loc) {
    return (
      <Tooltip arrow describeChild title={`${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}${loc.accuracy != null ? ` · within ${loc.accuracy} m` : ''}`}>
        <Chip size="small" variant="outlined" component="a" href={mapUrl(loc.lat, loc.lng)} target="_blank" rel="noopener noreferrer"
          icon={<PlaceIcon />} label="Map" sx={{ height: 22, fontSize: 11.5, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }} />
      </Tooltip>
    );
  }
  const why = LOCATION_STATUS[client?.locationStatus];
  if (!why) return null;
  return (
    <Tooltip arrow title={why}>
      <Chip size="small" variant="outlined" icon={<LocationOffIcon />} label="No location" sx={{ height: 22, fontSize: 11.5, color: 'text.secondary' }} />
    </Tooltip>
  );
}

const initials = (u) => (u ? `${u.firstName?.[0] || ''}${u.lastName?.[0] || ''}`.toUpperCase() : 'SY');
const fullName = (u) => (u ? `${u.firstName} ${u.lastName}` : 'System');

function dayLabel(d) {
  const date = new Date(d);
  const today = new Date();
  const yest = new Date(); yest.setDate(today.getDate() - 1);
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(date, today)) return 'Today';
  if (same(date, yest)) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}
const timeLabel = (d) => new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

// Turn a metadata object into a short human hint (best-effort, defensive).
function metaHint(row) {
  const m = row.metadata;
  if (!m || typeof m !== 'object') return null;
  if (m.name) return m.name;
  if (m.assetCode) return m.assetCode;
  if (m.subject) return m.subject;
  if (m.serialNumber) return m.serialNumber;
  if (m.changes && typeof m.changes === 'object') {
    const keys = Object.keys(m.changes);
    if (keys.length) return `changed ${keys.slice(0, 3).join(', ')}${keys.length > 3 ? '…' : ''}`;
  }
  if (m.inserted !== undefined) return `${m.inserted} row(s)`;
  return null;
}

export default function ActivityLog() {
  const [tab, setTab] = useState('activity');
  return (
    <Box>
      <PageHeader
        title="Activity Log"
        subtitle="A running audit trail of everything that happens across the system — who did what, when, and from which app."
      />
      <Box sx={{ mb: 2.5 }}>
        <PillTabs value={tab} onChange={setTab} tabs={[
          { key: 'activity', label: 'Activity', icon: HistoryIcon },
          { key: 'devices', label: 'Mobile devices', icon: PhoneIcon },
        ]} />
      </Box>
      {tab === 'devices' ? <MobileDevices /> : <ActivityTimeline />}
    </Box>
  );
}

function ActivityTimeline() {
  const [rows, setRows] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('ALL');
  // ?area=office: E-Office records only (the old E-Office Audit Logs link lands here).
  const [area, setArea] = useState(() => (new URLSearchParams(window.location.search).get('area') === 'office' ? 'office' : ''));
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const LIMIT = 30;

  const fetchPage = useCallback(async (p, replace) => {
    const params = { page: p, limit: LIMIT };
    if (search.trim()) params.search = search.trim();
    if (action !== 'ALL') params.action = action;
    if (area) params.area = area;
    const { data } = await api.get('/activity', { params });
    setTotal(data.meta?.total || 0);
    setRows((prev) => (replace ? data.data : [...prev, ...data.data]));
  }, [search, action, area]);

  // Reload from page 1 whenever filters change (debounced on search).
  useEffect(() => {
    setLoading(true); setPage(1);
    const t = setTimeout(() => {
      fetchPage(1, true).finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [fetchPage]);

  const loadMore = async () => {
    setLoadingMore(true);
    const next = page + 1; setPage(next);
    try { await fetchPage(next, false); } finally { setLoadingMore(false); }
  };

  // Group loaded rows by day for the timeline headers.
  const groups = useMemo(() => {
    const g = [];
    let cur = null;
    for (const r of rows) {
      const key = dayLabel(r.createdAt);
      if (!cur || cur.key !== key) { cur = { key, items: [] }; g.push(cur); }
      cur.items.push(r);
    }
    return g;
  }, [rows]);

  const hasMore = rows.length < total;

  return (
    <Box>
      {/* Filter bar */}
      <Card sx={{ mb: 3 }}>
        <CardContent sx={{ py: 2, '&:last-child': { pb: 2 } }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between">
            <TextField
              size="small" placeholder="Search by action or entity…" value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ minWidth: { md: 320 } }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            />
            <TextField select size="small" label="Area" value={area} onChange={(e) => setArea(e.target.value)} sx={{ minWidth: 160 }}>
              <MenuItem value="">Everything</MenuItem>
              <MenuItem value="office">E-Office</MenuItem>
            </TextField>
            <ToggleButtonGroup
              size="small" exclusive value={action}
              onChange={(_e, v) => v && setAction(v)}
              sx={{ flexWrap: 'wrap', '& .MuiToggleButton-root': { textTransform: 'none', px: 1.5, borderRadius: 2 } }}
            >
              {ACTION_FILTERS.map((a) => (
                <ToggleButton key={a} value={a}>{a === 'ALL' ? 'All' : metaFor(a).label}</ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>
        </CardContent>
      </Card>

      {loading ? (
        <Stack spacing={2}>
          {[...Array(6)].map((_, i) => (
            <Stack key={i} direction="row" spacing={2} alignItems="center">
              <Skeleton variant="circular" width={40} height={40} />
              <Box sx={{ flex: 1 }}><Skeleton width="40%" /><Skeleton width="25%" /></Box>
            </Stack>
          ))}
        </Stack>
      ) : rows.length === 0 ? (
        <EmptyState icon={HistoryIcon} title="No activity yet" subtitle="Actions across the system will appear here as they happen." />
      ) : (
        <>
          {groups.map((g) => (
            <Box key={g.key} sx={{ mb: 1 }}>
              {/* Day header */}
              <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1.5, mt: 1 }}>
                <Typography variant="overline" fontWeight={800} color="text.secondary" sx={{ letterSpacing: 1 }}>
                  {g.key}
                </Typography>
                <Divider sx={{ flex: 1 }} />
                <Chip size="small" variant="outlined" label={`${g.items.length}`} sx={{ height: 20, fontSize: 11 }} />
              </Stack>

              {/* Timeline */}
              <Box sx={{ position: 'relative', pl: { xs: 2.5, sm: 3.5 } }}>
                {/* vertical rail */}
                <Box sx={{ position: 'absolute', left: { xs: 19, sm: 27 }, top: 6, bottom: 6, width: '2px', bgcolor: 'divider' }} />
                <Stack spacing={1.25}>
                  {g.items.map((r) => {
                    const m = metaFor(r.action);
                    const Icon = m.icon;
                    const hint = metaHint(r);
                    const source = clientOf(r);
                    const client = m.bare ? null : source;
                    const showEntity = r.entity && !m.bare && !BARE_ENTITIES.has(r.entity);
                    return (
                      <Card key={r.id} variant="outlined" sx={{ position: 'relative', overflow: 'visible', transition: 'box-shadow .15s, transform .15s', '&:hover': { boxShadow: 3, transform: 'translateX(2px)' } }}>
                        {/* node dot on the rail */}
                        <Box sx={{
                          position: 'absolute', left: { xs: -21, sm: -29 }, top: 28, transform: 'translateY(-50%)',
                          width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center',
                          bgcolor: m.color, color: '#fff', boxShadow: (t) => `0 0 0 4px ${t.palette.background.paper}`,
                        }}>
                          <Icon sx={{ fontSize: 17 }} />
                        </Box>

                        <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
                          <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap" role="button" tabIndex={0} aria-expanded={openId === r.id}
                            aria-label={`${openId === r.id ? 'Hide' : 'Show'} details`}
                            onClick={(e) => { if (!e.target.closest('a')) setOpenId(openId === r.id ? null : r.id); }}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(openId === r.id ? null : r.id); } }}
                            sx={{ cursor: 'pointer', outline: 'none' }}>
                            <Tooltip title={fullName(r.user)} arrow>
                              <Avatar sx={{ width: 30, height: 30, fontSize: 12, fontWeight: 700, bgcolor: m.color }}>
                                {initials(r.user)}
                              </Avatar>
                            </Tooltip>
                            <Box sx={{ flex: 1, minWidth: 200 }}>
                              <Typography variant="body2">
                                <b>{fullName(r.user)}</b>{' '}
                                <Box component="span" sx={{ color: m.color, fontWeight: 700 }}>{m.label.toLowerCase()}</Box>{' '}
                                {showEntity && <Box component="span">a{/aeiou/i.test(r.entity[0]) ? 'n' : ''} <b>{r.entity}</b></Box>}
                                {hint && <Box component="span" color="text.secondary"> — {hint}</Box>}
                              </Typography>
                              {r.entityId && (
                                <Typography variant="caption" color="text.disabled" sx={{ fontFamily: 'monospace' }}>
                                  {r.entityId}
                                </Typography>
                              )}
                            </Box>
                            {client && (
                              <Tooltip title={client.title} arrow>
                                <Chip size="small" variant="outlined" color={client.mobile ? 'info' : 'default'} icon={client.mobile ? <PhoneIcon /> : <ComputerIcon />} label={client.label}
                                  sx={{ height: 22, fontSize: 11.5, maxWidth: 220 }} />
                              </Tooltip>
                            )}
                            <PlaceChip client={source} />
                            <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                              {timeLabel(r.createdAt)}
                            </Typography>
                            <ExpandMoreIcon fontSize="small" sx={{ color: 'text.secondary', transition: 'transform .2s', transform: openId === r.id ? 'rotate(180deg)' : 'none' }} />
                          </Stack>
                          <Collapse in={openId === r.id} unmountOnExit>
                            <Divider sx={{ mt: 1.25 }} />
                            <ActivityDetails row={r} />
                          </Collapse>
                        </CardContent>
                      </Card>
                    );
                  })}
                </Stack>
              </Box>
            </Box>
          ))}

          <Box sx={{ textAlign: 'center', mt: 3 }}>
            {hasMore ? (
              <Button variant="outlined" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? 'Loading…' : `Load more (${total - rows.length} older)`}
              </Button>
            ) : (
              <Typography variant="caption" color="text.disabled">— that's the beginning of the log —</Typography>
            )}
          </Box>
        </>
      )}
    </Box>
  );
}

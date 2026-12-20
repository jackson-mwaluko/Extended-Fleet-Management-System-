import { useEffect, useMemo, useState } from 'react';
import {
  Box, Grid, Stack, Typography, Table, TableHead, TableRow, TableCell, TableBody, Skeleton, Chip, Alert, Link,
} from '@mui/material';
import PhoneIcon from '@mui/icons-material/PhoneAndroidOutlined';
import TodayIcon from '@mui/icons-material/TodayOutlined';
import WeekIcon from '@mui/icons-material/DateRangeOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import { api } from '../api/client.js';
import { EmptyState } from '../components/common/ui.jsx';
import { StatCard, SearchField, Picker, TableCard, TableScroll, Paging, SidePanel, Facts } from '../components/design/index.jsx';

const PAGE = 15;
const PLATFORMS = { '': 'All phones', android: 'Android', ios: 'iPhone' };

/** A map at the point (opens in a new tab). */
export const mapUrl = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

/** Why a phone or browser sent no location. */
export const LOCATION_STATUS = {
  denied: 'Location permission was refused',
  off: 'Location is switched off on the phone',
  unavailable: 'No location fix could be taken',
  unsupported: 'This browser cannot share its location',
  pending: 'The location had not been read yet',
  stale: 'The last location was over an hour old',
};

const name = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.username || u.email : '—');
const when = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/** "5 min ago", "3 days ago" — how long since the phone was last used. */
export function ago(d, now = Date.now()) {
  if (!d) return '—';
  const s = Math.max(0, Math.round((now - new Date(d).getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

const phone = (d) => (d.manufacturer && d.model && !d.model.toLowerCase().startsWith(d.manufacturer.toLowerCase())
  ? `${d.manufacturer} ${d.model}` : (d.model || d.manufacturer || 'Unknown phone'));

/** The phone's last known place as a map link, and why a newer one is missing. */
function Place({ d, long = false }) {
  const has = d.lastLatitude != null && d.lastLongitude != null;
  const why = d.locationStatus ? LOCATION_STATUS[d.locationStatus] || d.locationStatus : null;
  if (!has) return <Typography variant="body2" color="text.secondary" component="span">{why || '—'}</Typography>;
  return (
    <Box component="span">
      <Link href={mapUrl(d.lastLatitude, d.lastLongitude)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} sx={{ fontWeight: 700 }}>
        {long ? `${d.lastLatitude.toFixed(5)}, ${d.lastLongitude.toFixed(5)}` : 'Map'}
      </Link>
      <Typography variant="caption" color="text.secondary" component="span">
        {' '}{ago(d.lastLocationAt)}{long && d.lastLocationAccuracy != null ? ` · within ${Math.round(d.lastLocationAccuracy)} m` : ''}
        {why ? ` · now: ${why.toLowerCase()}` : ''}
      </Typography>
    </Box>
  );
}

/** Every phone the mobile app is installed and signed in on. */
export default function MobileDevices() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [platform, setPlatform] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    let live = true;
    api.get('/mobile/devices')
      .then(({ data: res }) => { if (live) setData(res); })
      .catch((e) => { if (live) setError(e?.response?.data?.message || 'Could not load the mobile devices.'); });
    return () => { live = false; };
  }, []);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.data || []).filter((d) => {
      if (platform && (d.platform || '') !== platform) return false;
      if (!q) return true;
      return [d.label, d.installId, name(d.user), d.user?.email, d.user?.username].some((v) => v && v.toLowerCase().includes(q));
    });
  }, [data, search, platform]);
  useEffect(() => setPage(1), [search, platform]);

  if (error) return <Alert severity="error">{error}</Alert>;
  const s = data?.summary;
  const versions = s ? Object.entries(s.byAppVersion).sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true })) : [];
  const shown = rows.slice((page - 1) * PAGE, page * PAGE);

  return (
    <Stack spacing={2.5}>
      <Grid container spacing={2}>
        {[
          { icon: PhoneIcon, label: 'Phones with the app', value: s?.total, tone: 'primary', hint: s ? `${s.newLast7d} new in the last 7 days` : null },
          { icon: TodayIcon, label: 'Used today', value: s?.active24h, tone: 'success', hint: 'in the last 24 hours' },
          { icon: WeekIcon, label: 'Used this week', value: s?.active7d, tone: 'info', hint: s ? `${s.active30d} in the last 30 days` : null },
          { icon: PeopleIcon, label: 'People using it', value: s?.users, tone: 'warning', hint: s ? Object.entries(s.byPlatform).map(([k, v]) => `${PLATFORMS[k] || k} ${v}`).join(' · ') : null },
        ].map((c) => (
          <Grid key={c.label} item xs={12} sm={6} lg={3}>
            <StatCard {...c} value={c.value ?? <Skeleton width={40} />} />
          </Grid>
        ))}
      </Grid>

      {versions.length > 0 && (
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="body2" fontWeight={800} color="text.secondary">App versions:</Typography>
          {versions.map(([v, n]) => <Chip key={v} size="small" label={`${v === 'unknown' ? 'Unknown' : v} · ${n}`} />)}
        </Stack>
      )}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <SearchField value={search} onChange={setSearch} placeholder="Search phone, person or version" />
        <Picker value={platform} onChange={setPlatform} options={PLATFORMS} label="Platform" />
      </Stack>

      <TableCard>
        {!data ? (
          <Box sx={{ p: 2 }}>{[...Array(5)].map((_, i) => <Skeleton key={i} height={44} />)}</Box>
        ) : rows.length === 0 ? (
          <EmptyState icon={PhoneIcon} title="No phones yet" subtitle="A phone appears here the first time someone signs in to the updated mobile app on it." />
        ) : (
          <>
            <TableScroll>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Phone</TableCell>
                    <TableCell>System</TableCell>
                    <TableCell>App</TableCell>
                    <TableCell>Used by</TableCell>
                    <TableCell>First seen</TableCell>
                    <TableCell>Last used</TableCell>
                    <TableCell>Last place</TableCell>
                    <TableCell align="right">Opens</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shown.map((d) => (
                    <TableRow key={d.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(d)}>
                      <TableCell sx={{ fontWeight: 700 }}>{phone(d)}</TableCell>
                      <TableCell>{d.osVersion || '—'}</TableCell>
                      <TableCell>{d.appVersion ? `${d.appVersion}${d.appBuild ? ` (${d.appBuild})` : ''}` : '—'}</TableCell>
                      <TableCell>{name(d.user)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{when(d.firstSeenAt)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }} title={when(d.lastSeenAt)}>{ago(d.lastSeenAt)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}><Place d={d} /></TableCell>
                      <TableCell align="right">{d.opens}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>
            <Paging page={page} total={rows.length} pageSize={PAGE} onChange={setPage} noun="phone" />
          </>
        )}
      </TableCard>

      <SidePanel open={Boolean(open)} onClose={() => setOpen(null)} title={open ? phone(open) : ''}>
        {open && (
          <Facts labelWidth={130} rows={[
            ['Make', open.manufacturer],
            ['Model', open.model],
            ['System', open.osVersion],
            ['Platform', PLATFORMS[open.platform] || open.platform],
            ['App version', open.appVersion ? `${open.appVersion}${open.appBuild ? ` (build ${open.appBuild})` : ''}` : null],
            ['Used by', open.user ? `${name(open.user)}${open.user.email ? ` · ${open.user.email}` : ''}` : null],
            ['First seen', when(open.firstSeenAt)],
            ['Last opened', when(open.lastOpenedAt)],
            ['Last used', `${when(open.lastSeenAt)} (${ago(open.lastSeenAt)})`],
            ['Times opened', open.opens],
            ['Last place', <Place d={open} long />],
            ['Notifications', open.pushEnabled ? 'On' : 'Off'],
            ['Last IP', open.lastIp],
            ['Install id', <Box component="span" sx={{ fontFamily: 'monospace', fontSize: 12 }}>{open.installId}</Box>],
          ]} />
        )}
      </SidePanel>
    </Stack>
  );
}

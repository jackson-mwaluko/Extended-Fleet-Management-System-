/*
 * New in the system: trucks, trailers and drivers added in the last 30 days
 * that have no compliance documents yet. Shown on the Compliance dashboard
 * (all three) and on each register (just its own kind), so Compliance can add
 * their documents. Shows nothing when there is nothing new.
 *
 * Reads /fleet/compliance/new-assets.
 */
import { useEffect, useState } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import NewReleasesIcon from '@mui/icons-material/NewReleasesOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';

const KIND = {
  VEHICLE: { key: 'trucks', name: 'Truck', icon: LocalShippingIcon, color: '#2563eb' },
  TRAILER: { key: 'trailers', name: 'Trailer', icon: RvHookupIcon, color: '#7c3aed' },
  DRIVER: { key: 'drivers', name: 'Driver', icon: BadgeIcon, color: '#0891b2' },
};
const SHOW = 6;

export function addedAgo(date, now = Date.now()) {
  const days = Math.floor((now - new Date(date).getTime()) / 864e5);
  if (days <= 0) return 'added today';
  if (days === 1) return 'added yesterday';
  return `added ${days} days ago`;
}

/** The new ones as one list, newest first; `only` keeps one kind. */
export function newItems(data, only = null) {
  if (!data) return [];
  return Object.entries(KIND)
    .filter(([type]) => !only || only === type)
    .flatMap(([type, k]) => (data[k.key] || []).map((item) => ({ ...item, ownerType: type })))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

/**
 * @param only     'VEHICLE' | 'TRAILER' | 'DRIVER' — a register shows only its own kind
 * @param version  anything that changes when documents change, to reload
 * @param onOpen   (path) → the item's compliance page
 * @param onAdd    (ownerType, id) → add a document for it; null when the user may not
 * @param expanded show the whole list from the start (a notification's "see all" link)
 */
/** The new ones from the server; reloads when `version` changes. */
function useNewAssets(version) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    api.get('/fleet/compliance/new-assets', { _silent: true })
      .then((r) => { if (live) setData(r?.data?.data || null); })
      .catch(() => { if (live) setData(null); });
    return () => { live = false; };
  }, [version]);
  return data;
}

/**
 * One slim line for the dashboard: how many new trucks, trailers and drivers
 * are waiting for documents. Each count opens its register, with the list open.
 */
export function NewAssetsStripe({ version, onOpen, sx }) {
  const data = useNewAssets(version);
  if (!data) return null;
  const total = data.total || 0;
  const calm = total === 0;
  return (
    <Stack direction="row" alignItems="center" spacing={1.25} flexWrap="wrap" useFlexGap
      sx={{ px: 1.5, py: 1, borderRadius: '14px', border: '1px solid', borderLeft: '4px solid',
        borderColor: (t) => alpha(calm ? '#16a34a' : t.palette.primary.main, 0.3),
        borderLeftColor: calm ? '#16a34a' : 'primary.main',
        bgcolor: (t) => alpha(calm ? '#16a34a' : t.palette.primary.main, 0.05), ...sx }}>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ color: calm ? '#16a34a' : 'primary.main' }}>
        <NewReleasesIcon sx={{ fontSize: 20 }} />
        <Typography sx={{ fontSize: 13.5, fontWeight: 900 }}>New in the system</Typography>
      </Stack>
      {Object.entries(KIND).map(([type, k]) => {
        const n = (data[k.key] || []).length;
        const Icon = k.icon;
        return (
          <Box key={type} component={n ? 'button' : 'span'} type={n ? 'button' : undefined}
            onClick={n ? () => onOpen?.(`${{ VEHICLE: '/compliance/trucks', TRAILER: '/compliance/trailers', DRIVER: '/compliance/drivers' }[type]}?new=1`) : undefined}
            aria-label={`${n} new ${k.key}`}
            sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1.1, py: 0.4, borderRadius: 999, font: 'inherit', fontSize: 13, fontWeight: 800,
              border: '1px solid', borderColor: alpha(k.color, n ? 0.35 : 0.15), color: n ? k.color : 'text.secondary', bgcolor: n ? alpha(k.color, 0.1) : 'transparent',
              cursor: n ? 'pointer' : 'default', '&:hover': n ? { bgcolor: alpha(k.color, 0.18) } : undefined }}>
            <Icon sx={{ fontSize: 16 }} />
            <span>{n} {n === 1 ? k.name : `${k.name}s`}</span>
          </Box>
        );
      })}
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary', flex: 1, minWidth: 180, textAlign: { md: 'right' } }}>
        {calm ? 'Nothing new is waiting for documents.' : 'Added recently with no compliance documents yet. Tap one to add them.'}
      </Typography>
    </Stack>
  );
}

export default function NewAssetsCard({ only = null, version, onOpen, onAdd, expanded = false, sx }) {
  const data = useNewAssets(version);
  const [all, setAll] = useState(expanded);

  const items = newItems(data, only);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, SHOW);
  const noun = only ? `${KIND[only].name.toLowerCase()}${items.length === 1 ? '' : 's'}` : items.length === 1 ? 'item' : 'items';

  return (
    <Box sx={{ p: 1.75, borderRadius: '18px', bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.25), boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)', ...sx }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
        <Box sx={{ width: 40, height: 40, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}>
          <NewReleasesIcon />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 15.5, fontWeight: 900 }}>New in the system — add compliance details</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
            {items.length} new {noun} added in the last {data.days || 30} days with no documents yet.
          </Typography>
        </Box>
        <Box sx={{ px: 1.2, py: 0.35, borderRadius: 999, fontSize: 13, fontWeight: 900, color: '#fff', bgcolor: 'primary.main', flexShrink: 0 }}>{items.length}</Box>
      </Stack>

      <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))' }}>
        {shown.map((item) => {
          const k = KIND[item.ownerType];
          const Icon = k.icon;
          return (
            <Stack key={`${item.ownerType}-${item.id}`} direction="row" spacing={1} alignItems="center"
              onClick={() => onOpen?.(item.path)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onOpen?.(item.path); }}
              sx={{ p: 1, borderRadius: '12px', cursor: 'pointer', bgcolor: (t) => alpha(t.palette.text.primary, 0.03), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.07) } }}>
              <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: k.color, bgcolor: alpha(k.color, 0.12) }}><Icon sx={{ fontSize: 18 }} /></Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 850 }} noWrap title={item.label}>{item.label}</Typography>
                <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{k.name} · {addedAgo(item.createdAt)}</Typography>
              </Box>
              {onAdd && (
                <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />}
                  onClick={(e) => { e.stopPropagation(); onAdd(item.ownerType, item.id); }}
                  sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 99, height: 28, flexShrink: 0 }}>
                  Add
                </Button>
              )}
            </Stack>
          );
        })}
      </Box>
      {items.length > SHOW && (
        <Button size="small" onClick={() => setAll((v) => !v)} sx={{ mt: 1, textTransform: 'none', fontWeight: 800 }}>
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </Button>
      )}
    </Box>
  );
}

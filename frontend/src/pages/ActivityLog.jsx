import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Avatar, Chip, TextField,
  InputAdornment, Button, ToggleButtonGroup, ToggleButton, Skeleton, Divider, Tooltip,
} from '@mui/material';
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
import { api } from '../api/client.js';
import { PageHeader, EmptyState } from '../components/common/ui.jsx';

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
};
const metaFor = (action) => ACTION_META[action] || { color: '#6366f1', icon: BoltIcon, label: (action || 'Action').replace(/_/g, ' ') };

const ACTION_FILTERS = ['ALL', 'CREATE', 'UPDATE', 'DELETE', 'RESTORE', 'ASSIGN', 'LOGIN'];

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
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('ALL');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const LIMIT = 30;

  const fetchPage = useCallback(async (p, replace) => {
    const params = { page: p, limit: LIMIT };
    if (search.trim()) params.search = search.trim();
    if (action !== 'ALL') params.action = action;
    const { data } = await api.get('/activity', { params });
    setTotal(data.meta?.total || 0);
    setRows((prev) => (replace ? data.data : [...prev, ...data.data]));
  }, [search, action]);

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
      <PageHeader
        title="Activity Log"
        subtitle="A running audit trail of everything that happens across the system — who did what, and when."
      />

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
                    return (
                      <Card key={r.id} variant="outlined" sx={{ position: 'relative', overflow: 'visible', transition: 'box-shadow .15s, transform .15s', '&:hover': { boxShadow: 3, transform: 'translateX(2px)' } }}>
                        {/* node dot on the rail */}
                        <Box sx={{
                          position: 'absolute', left: { xs: -21, sm: -29 }, top: '50%', transform: 'translateY(-50%)',
                          width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center',
                          bgcolor: m.color, color: '#fff', boxShadow: (t) => `0 0 0 4px ${t.palette.background.paper}`,
                        }}>
                          <Icon sx={{ fontSize: 17 }} />
                        </Box>

                        <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
                          <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap">
                            <Tooltip title={fullName(r.user)} arrow>
                              <Avatar sx={{ width: 30, height: 30, fontSize: 12, fontWeight: 700, bgcolor: m.color }}>
                                {initials(r.user)}
                              </Avatar>
                            </Tooltip>
                            <Box sx={{ flex: 1, minWidth: 200 }}>
                              <Typography variant="body2">
                                <b>{fullName(r.user)}</b>{' '}
                                <Box component="span" sx={{ color: m.color, fontWeight: 700 }}>{m.label.toLowerCase()}</Box>{' '}
                                {r.entity && <Box component="span">a{/aeiou/i.test(r.entity[0]) ? 'n' : ''} <b>{r.entity}</b></Box>}
                                {hint && <Box component="span" color="text.secondary"> — {hint}</Box>}
                              </Typography>
                              {r.entityId && (
                                <Typography variant="caption" color="text.disabled" sx={{ fontFamily: 'monospace' }}>
                                  {r.entityId}
                                </Typography>
                              )}
                            </Box>
                            <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                              {timeLabel(r.createdAt)}
                            </Typography>
                          </Stack>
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

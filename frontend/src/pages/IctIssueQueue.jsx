import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Button, Chip, MenuItem, Stack, TextField, Typography, Avatar, Skeleton,
  ToggleButton, ToggleButtonGroup, InputAdornment,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ViewModuleIcon from '@mui/icons-material/ViewModuleOutlined';
import ViewListIcon from '@mui/icons-material/ViewListOutlined';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import { api } from '../api/client.js';
import { EmptyState, StatusChip, PRIORITY_COLORS } from '../components/common/ui.jsx';
import { SlaBadge } from '../components/common/SlaBadge.jsx';
import { normalizeLegacyIctIssue, normalizeServiceReport, issueDetailPath, matchesIssueFilters } from '../utils/issueCompatibility.js';
import { IctShell, IctDeskTable, ictPanelSx, ictChipSx, ictActionBtnSx } from './ict/_ui.jsx';

const CATEGORIES = ['COMPUTER', 'PRINTER', 'NETWORK', 'INTERNET', 'SOFTWARE', 'EMAIL', 'CCTV', 'ERP'];
const PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const STATUSES = ['SUBMITTED', 'ACKNOWLEDGED', 'OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_REPORTER', 'WAITING_USER', 'UNDER_INVESTIGATION', 'RESOLVED', 'CLOSED', 'REOPENED'];
const label = (s) => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : '');

const timeAgo = (d) => {
  if (!d) return '';
  const mins = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};

export default function IctIssueQueue() {
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchParams] = useSearchParams();
  const [filters, setFilters] = useState({ search: '', status: searchParams.get('status') || '', priority: '', category: '' });
  const [view, setView] = useState(() => {
    const saved = localStorage.getItem('fleetops.ictIssueView') || 'table';
    return saved === 'cards' ? 'list' : saved;
  });
  useEffect(() => { localStorage.setItem('fleetops.ictIssueView', view); }, [view]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [legacy, consolidated] = await Promise.all([
        api.get('/tickets', { params: { limit: 300 } }),
        api.get('/sheq/reports', { params: { scope: 'team', area: 'ICT' } }),
      ]);
      const merged = [
        ...(consolidated.data.data || []).map(normalizeServiceReport),
        ...(legacy.data.data || []).map(normalizeLegacyIctIssue),
      ]
        .filter((row) => matchesIssueFilters(row, filters))
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      setRows(merged);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { load(); }, [load]);

  const openIssue = (issue) => navigate(issueDetailPath(issue), { state: { from: '/ict/issues' } });

  return (
    <IctShell
      icon={ConfirmationNumberIcon}
      title="ICT Issue Queue"
      action={<Button variant="contained" disableElevation size="small" startIcon={<AddIcon />} onClick={() => navigate('/report')} sx={ictActionBtnSx}>Report Issue</Button>}
    >
      <Box sx={{ ...ictPanelSx, mb: 1.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ p: 1.5 }}>
          <TextField
            size="small" placeholder="Search ICT issues…" value={filters.search}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))} sx={{ flex: 1 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
          <TextField select size="small" label="Status" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))} sx={{ minWidth: 140 }}>
            <MenuItem value="">All</MenuItem>
            {STATUSES.map((s) => <MenuItem key={s} value={s}>{label(s)}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Priority" value={filters.priority} onChange={(e) => setFilters((f) => ({ ...f, priority: e.target.value }))} sx={{ minWidth: 130 }}>
            <MenuItem value="">All</MenuItem>
            {PRIORITIES.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Category" value={filters.category} onChange={(e) => setFilters((f) => ({ ...f, category: e.target.value }))} sx={{ minWidth: 140 }}>
            <MenuItem value="">All</MenuItem>
            {CATEGORIES.map((cat) => <MenuItem key={cat} value={cat}>{cat}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_e, v) => v && setView(v)} sx={{ flexShrink: 0, '& .MuiToggleButton-root': { borderRadius: '6px !important', px: 1.25 } }}>
            <ToggleButton value="list" aria-label="List view"><ViewModuleIcon fontSize="small" /></ToggleButton>
            <ToggleButton value="table" aria-label="Table view"><ViewListIcon fontSize="small" /></ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        <Box sx={{ px: 1.5, pb: 1, pt: 0, borderTop: 1, borderColor: 'divider' }}>
          <Chip size="small" label={`${rows.length} issue${rows.length === 1 ? '' : 's'}`} sx={{ fontWeight: 700, borderRadius: '4px' }} />
        </Box>
      </Box>

      {loading ? (
        <Stack spacing={0.75}>
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} variant="rectangular" height={64} sx={{ borderRadius: '6px' }} />)}
        </Stack>
      ) : !rows.length ? (
        <EmptyState title="No ICT issues" subtitle="No issues match your filters." />
      ) : view === 'list' ? (
        <IssueFlatList rows={rows} onOpen={openIssue} />
      ) : (
        <Box sx={ictPanelSx}>
          <IctDeskTable
            headers={['Issue', 'Subject', 'Category', 'Priority', 'Status', 'SLA', 'Assignee', 'Created']}
            columnWidths={['11%', '24%', '11%', '10%', '12%', '12%', '12%', '8%']}
            rows={rows}
            wrapCells
            maxHeight={rows.length > 8 ? 560 : undefined}
            onRowClick={openIssue}
            renderRow={(t) => [
              <Typography variant="body2" fontWeight={800} sx={{ fontSize: 12, fontFamily: 'monospace' }}>{t.ticketNo}</Typography>,
              <Typography variant="body2" sx={{ fontSize: 12, lineHeight: 1.45, wordBreak: 'break-word' }}>{t.subject}</Typography>,
              <Chip size="small" label={label(t.category)} sx={ictChipSx('default')} />,
              <Chip size="small" label={t.priority} sx={ictChipSx(PRIORITY_COLORS[t.priority] || 'default')} />,
              <StatusChip value={t.status} />,
              <SlaBadge resolutionDueAt={t.resolutionDueAt} slaBreached={t.slaBreached} status={t.status} />,
              <Typography variant="caption" sx={{ fontSize: 11.5 }}>{t.assignee ? `${t.assignee.firstName} ${t.assignee.lastName}` : 'Unassigned'}</Typography>,
              <Typography variant="caption" sx={{ fontSize: 11.5 }}>{new Date(t.createdAt).toLocaleDateString()}</Typography>,
            ]}
          />
        </Box>
      )}
    </IctShell>
  );
}

/** Flat list rows inside one panel — no individual rounded cards. */
function IssueFlatList({ rows, onOpen }) {
  return (
    <Box sx={ictPanelSx}>
      {rows.map((t, i) => {
        const pColor = PRIORITY_COLORS[t.priority] || 'primary';
        return (
          <Stack
            key={t.id}
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.25}
            alignItems={{ sm: 'center' }}
            onClick={() => onOpen(t)}
            sx={{
              px: 1.5,
              py: 1.15,
              cursor: 'pointer',
              borderBottom: i < rows.length - 1 ? 1 : 0,
              borderColor: 'divider',
              borderLeft: '3px solid',
              borderLeftColor: `${pColor}.main`,
              transition: 'background-color .12s ease',
              '&:hover': { bgcolor: (th) => alpha(th.palette.primary.main, 0.04) },
            }}
          >
            <Box sx={{ width: { sm: 130 }, flexShrink: 0 }}>
              <Typography variant="caption" sx={{ fontFamily: 'monospace', fontSize: 11.5, fontWeight: 700, display: 'block' }}>{t.ticketNo}</Typography>
              <Stack direction="row" spacing={0.4} sx={{ mt: 0.4 }} flexWrap="wrap" useFlexGap>
                <Chip size="small" label={t.priority} sx={{ ...ictChipSx(pColor), height: 20, fontSize: 10 }} />
                {t.category && <Chip size="small" label={label(t.category)} variant="outlined" sx={{ height: 20, fontSize: 10, borderRadius: '4px' }} />}
              </Stack>
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word' }}>{t.subject}</Typography>
              <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.35 }}>
                <Avatar sx={{ width: 20, height: 20, fontSize: 9, fontWeight: 800, color: 'primary.main', bgcolor: (th) => alpha(th.palette.primary.main, 0.12) }} src={t.requester?.avatarUrl || undefined}>
                  {t.requester ? `${t.requester.firstName?.[0] || ''}${t.requester.lastName?.[0] || ''}` : '?'}
                </Avatar>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5 }}>
                  {t.requester ? `${t.requester.firstName} ${t.requester.lastName}` : 'Unknown'} · {timeAgo(t.createdAt)}
                </Typography>
              </Stack>
            </Box>
            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexShrink: 0 }}>
              <StatusChip value={t.status} />
              <SlaBadge resolutionDueAt={t.resolutionDueAt} slaBreached={t.slaBreached} status={t.status} />
            </Stack>
          </Stack>
        );
      })}
    </Box>
  );
}

/*
 * ICT Issue Queue: every ICT issue (legacy tickets and unified ICT issues) with
 * five headline figures, filters, status pills, a paged table and a card view.
 */
import { useEffect, useMemo, useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Button, Chip, IconButton, InputAdornment, ListItemIcon, Menu, MenuItem, Pagination, Skeleton, Stack, TextField, Tooltip, Typography, Avatar,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ViewModuleIcon from '@mui/icons-material/ViewModuleOutlined';
import ViewListIcon from '@mui/icons-material/ViewListOutlined';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import BarChartIcon from '@mui/icons-material/BarChartRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import MoreIcon from '@mui/icons-material/MoreHoriz';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import OpenIcon from '@mui/icons-material/OpenInNewOutlined';
import LinkIcon from '@mui/icons-material/LinkOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlineOutlined';
import FireIcon from '@mui/icons-material/LocalFireDepartmentOutlined';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import LaptopIcon from '@mui/icons-material/LaptopOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import RouterIcon from '@mui/icons-material/RouterOutlined';
import LanguageIcon from '@mui/icons-material/LanguageOutlined';
import AppsIcon from '@mui/icons-material/AppsOutlined';
import EmailIcon from '@mui/icons-material/EmailOutlined';
import VideocamIcon from '@mui/icons-material/VideocamOutlined';
import StorageIcon from '@mui/icons-material/StorageOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';
import { EmptyState, StatusChip, PRIORITY_COLORS } from '../components/common/ui.jsx';
import { SlaBadge } from '../components/common/SlaBadge.jsx';
import { normalizeLegacyIctIssue, normalizeServiceReport, issueDetailPath, matchesIssueFilters } from '../utils/issueCompatibility.js';
import { IctShell, IctStatRow, IctQueueTabs, IctDeskTable, ictPanelSx, ictChipSx, ictActionBtnSx } from './ict/_ui.jsx';
import { Stat } from './workshop/StoresDashboard.jsx';
import { TYPE } from '../theme/typeScale.js';
import { TABS, PERIODS, queueSummary, inPeriod, assigneeKey, assigneeName, assigneeOptions } from './ict/issueQueueModel.js';

const CATEGORIES = ['COMPUTER', 'PRINTER', 'NETWORK', 'INTERNET', 'SOFTWARE', 'EMAIL', 'CCTV', 'ERP'];
const PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const STATUSES = ['SUBMITTED', 'ACKNOWLEDGED', 'OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_REPORTER', 'WAITING_USER', 'UNDER_INVESTIGATION', 'RESOLVED', 'CLOSED', 'REOPENED'];
const PAGE = 10;
const label = (s) => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : '');
const CATEGORY_ICON = { COMPUTER: LaptopIcon, PRINTER: PrintIcon, NETWORK: RouterIcon, INTERNET: LanguageIcon, SOFTWARE: AppsIcon, EMAIL: EmailIcon, CCTV: VideocamIcon, ERP: StorageIcon };
const categoryLabel = (c) => (CATEGORY_ICON[c] ? label(c) : (c && c !== 'OTHER' ? label(c) : 'Other ICT issue'));
const stamp = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

const timeAgo = (d) => {
  if (!d) return '';
  const mins = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};

/** A change chip: green when the change is good, red when it is not. */
function Change({ value, unit = '%', goodWhenUp = true, note }) {
  if (value == null) return note ? <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{note}</Typography> : null;
  const up = value >= 0;
  const good = up === goodWhenUp || value === 0;
  return (
    <Stack direction="row" spacing={0.75} alignItems="center">
      <Chip size="small" icon={up ? <UpIcon sx={{ fontSize: '14px !important' }} /> : <DownIcon sx={{ fontSize: '14px !important' }} />} label={`${up ? '+' : ''}${value}${unit}`}
        color={good ? 'success' : 'error'} variant="outlined" sx={{ height: 22, fontWeight: 800, fontSize: TYPE.tiny, '& .MuiChip-label': { px: 0.75 } }} />
      {note && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{note}</Typography>}
    </Stack>
  );
}

function PriorityChip({ value }) {
  const hot = value === 'CRITICAL' || value === 'HIGH';
  return <Chip size="small" icon={hot ? <FireIcon sx={{ fontSize: '15px !important' }} /> : undefined} label={label(value)} sx={{ ...ictChipSx(PRIORITY_COLORS[value] || 'default'), fontWeight: 800 }} />;
}

function CategoryCell({ value }) {
  const Icon = CATEGORY_ICON[value] || BuildIcon;
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Icon fontSize="small" sx={{ color: 'text.secondary' }} />
      <Typography sx={{ fontSize: TYPE.body, fontWeight: 600 }}>{categoryLabel(value)}</Typography>
    </Stack>
  );
}

function RowMenu({ issue, onOpen }) {
  const { toast } = useToast();
  const [el, setEl] = useState(null);
  const close = (e) => { e?.stopPropagation?.(); setEl(null); };
  const copy = (e) => {
    close(e);
    const url = `${window.location.origin}${issueDetailPath(issue)}`;
    navigator.clipboard?.writeText(url).then(() => toast.success('Link copied'), () => {});
  };
  return (
    <>
      <IconButton size="small" aria-label={`Actions for ${issue.ticketNo}`} onClick={(e) => { e.stopPropagation(); setEl(e.currentTarget); }}><MoreVertIcon fontSize="small" /></IconButton>
      <Menu anchorEl={el} open={!!el} onClose={close} onClick={(e) => e.stopPropagation()}>
        <MenuItem onClick={(e) => { close(e); onOpen(issue); }}><ListItemIcon><OpenIcon fontSize="small" /></ListItemIcon>Open issue</MenuItem>
        <MenuItem onClick={copy}><ListItemIcon><LinkIcon fontSize="small" /></ListItemIcon>Copy link</MenuItem>
      </Menu>
    </>
  );
}

export default function IctIssueQueue() {
  const navigate = useNavigate();
  const theme = useTheme();
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchParams] = useSearchParams();
  const [filters, setFilters] = useState({ search: '', status: searchParams.get('status') || '', priority: '', category: '', assignee: '', period: '' });
  const [tab, setTab] = useState(searchParams.get('tab') || 'all');
  const [page, setPage] = useState(1);
  const [menu, setMenu] = useState(null); // { kind: 'period' | 'more', el }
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
      setIssues([
        ...(consolidated.data.data || []).map(normalizeServiceReport),
        ...(legacy.data.data || []).map(normalizeLegacyIctIssue),
      ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const now = Date.now();
  const summary = useMemo(() => queueSummary(issues, now), [issues]); // eslint-disable-line react-hooks/exhaustive-deps
  // The filters (not the pills) decide what the pill counts are counted over.
  const filtered = useMemo(() => issues.filter((i) => matchesIssueFilters(i, filters)
    && (!filters.assignee || assigneeKey(i) === filters.assignee)
    && inPeriod(i, filters.period, now)), [issues, filters]); // eslint-disable-line react-hooks/exhaustive-deps
  const tabs = TABS.map((t) => ({ key: t.key, label: t.label, count: filtered.filter((i) => t.test(i, now)).length }));
  const activeTab = TABS.find((t) => t.key === tab) || TABS[0];
  const rows = filtered.filter((i) => activeTab.test(i, now));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  useEffect(() => { setPage(1); }, [filters, tab]);
  const shown = rows.slice((page - 1) * PAGE, page * PAGE);
  const people = useMemo(() => assigneeOptions(issues), [issues]);
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const pick = (key) => setTab(key);

  const openIssue = (issue) => navigate(issueDetailPath(issue), { state: { from: '/ict/issues' } });
  const dash = loading ? '—' : undefined;

  return (
    <IctShell icon={ConfirmationNumberIcon} title="ICT Issue Queue" subtitle="Track, manage and resolve every ICT issue and service request">
      <IctStatRow columns={5}>
        <Stat icon={ConfirmationNumberIcon} tone="primary" label="Open issues" value={dash ?? summary.open} selected={tab === 'open'} onClick={() => pick('open')}
          foot={<Change value={summary.raisedChangePct} goodWhenUp={false} note="raised vs last month" />} />
        <Stat icon={CheckCircleIcon} tone="success" label="Resolved (this month)" value={dash ?? summary.resolvedThisMonth} selected={tab === 'resolved'} onClick={() => pick('resolved')}
          foot={<Change value={summary.resolvedChangePct} note="vs last month" />} />
        <Stat icon={ScheduleIcon} tone="info" label="In progress" value={dash ?? summary.inProgress} selected={tab === 'progress'} onClick={() => pick('progress')}
          foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>Being worked on</Typography>} />
        <Stat icon={WarningIcon} tone="warning" label="Overdue" value={dash ?? summary.overdue} selected={tab === 'overdue'} onClick={() => pick('overdue')}
          foot={<Typography color={summary.overdue ? 'error.main' : 'text.secondary'} sx={{ fontSize: TYPE.small }}>Past the SLA</Typography>} />
        <Stat icon={BarChartIcon} tone="secondary" label="SLA compliance" value={dash ?? (summary.slaPct == null ? '—' : `${summary.slaPct}%`)}
          foot={<Change value={summary.slaChangePts} unit=" pts" note={summary.slaPct == null ? 'No resolved issues with an SLA this month' : 'resolved on time'} />} />
      </IctStatRow>

      <Box sx={{ ...ictPanelSx, mb: 1.5 }}>
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1} sx={{ p: 1.5 }} alignItems={{ lg: 'center' }}>
          <TextField size="small" placeholder="Search ICT issues…" value={filters.search} onChange={set('search')} sx={{ flex: 1, minWidth: 220 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <TextField select size="small" label="Status" value={filters.status} onChange={set('status')} sx={{ minWidth: 130 }}>
            <MenuItem value="">All</MenuItem>
            {STATUSES.map((s) => <MenuItem key={s} value={s}>{label(s)}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Priority" value={filters.priority} onChange={set('priority')} sx={{ minWidth: 125 }}>
            <MenuItem value="">All</MenuItem>
            {PRIORITIES.map((p) => <MenuItem key={p} value={p}>{label(p)}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Category" value={filters.category} onChange={set('category')} sx={{ minWidth: 135 }}>
            <MenuItem value="">All</MenuItem>
            {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{label(c)}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Assignee" value={filters.assignee} onChange={set('assignee')} sx={{ minWidth: 140 }}>
            <MenuItem value="">Anyone</MenuItem>
            {people.map(([k, name]) => <MenuItem key={k} value={k}>{name}</MenuItem>)}
          </TextField>
          <Stack direction="row" spacing={1} alignItems="center">
            <Tooltip title={`Raised: ${PERIODS.find((p) => p.key === filters.period)?.label}`}>
              <IconButton aria-label="Raised when" onClick={(e) => setMenu({ kind: 'period', el: e.currentTarget })}
                sx={{ border: 1, borderColor: filters.period ? 'primary.main' : 'divider', borderRadius: '10px', color: filters.period ? 'primary.main' : 'text.secondary' }}><CalendarIcon fontSize="small" /></IconButton>
            </Tooltip>
            <Tooltip title="More">
              <IconButton aria-label="More options" onClick={(e) => setMenu({ kind: 'more', el: e.currentTarget })} sx={{ border: 1, borderColor: 'divider', borderRadius: '10px' }}><MoreIcon fontSize="small" /></IconButton>
            </Tooltip>
            <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => navigate('/report?serviceArea=ICT')} sx={{ ...ictActionBtnSx, height: 40 }}>Report Issue</Button>
          </Stack>
        </Stack>
      </Box>
      <Menu anchorEl={menu?.el} open={menu?.kind === 'period'} onClose={() => setMenu(null)}>
        {PERIODS.map((p) => <MenuItem key={p.key || 'any'} selected={filters.period === p.key} onClick={() => { setFilters((f) => ({ ...f, period: p.key })); setMenu(null); }}>{p.label}</MenuItem>)}
      </Menu>
      <Menu anchorEl={menu?.el} open={menu?.kind === 'more'} onClose={() => setMenu(null)}>
        <MenuItem selected={view === 'table'} onClick={() => { setView('table'); setMenu(null); }}><ListItemIcon><ViewListIcon fontSize="small" /></ListItemIcon>Table view</MenuItem>
        <MenuItem selected={view === 'list'} onClick={() => { setView('list'); setMenu(null); }}><ListItemIcon><ViewModuleIcon fontSize="small" /></ListItemIcon>Card view</MenuItem>
        <MenuItem onClick={() => { setFilters({ search: '', status: '', priority: '', category: '', assignee: '', period: '' }); setTab('all'); setMenu(null); }}>Clear all filters</MenuItem>
      </Menu>

      <Box sx={ictPanelSx}>
        <IctQueueTabs tabs={tabs} value={activeTab.key} onChange={pick} />
        {loading ? (
          <Stack spacing={0.75} sx={{ p: 1.5 }}>
            {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} variant="rectangular" height={52} sx={{ borderRadius: '12px' }} />)}
          </Stack>
        ) : !rows.length ? (
          <Box sx={{ p: 3 }}><EmptyState title="No ICT issues" subtitle="No issues match these filters." /></Box>
        ) : view === 'list' ? (
          <IssueFlatList rows={shown} onOpen={openIssue} />
        ) : (
          <IctDeskTable
            headers={['Issue #', 'Subject', 'Category', 'Priority', 'Status', 'SLA', 'Assignee', 'Created', '']}
            columnWidths={['12%', '24%', '13%', '9%', '11%', '11%', '10%', '9%', '1%']}
            rows={shown}
            wrapCells
            onRowClick={openIssue}
            renderRow={(t) => [
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, color: 'primary.main', whiteSpace: 'nowrap' }}>{t.ticketNo}</Typography>,
              <Typography sx={{ fontSize: TYPE.body, lineHeight: 1.45, wordBreak: 'break-word' }}>{t.subject}</Typography>,
              <CategoryCell value={t.category} />,
              <PriorityChip value={t.priority} />,
              <StatusChip value={t.status} />,
              <SlaBadge resolutionDueAt={t.resolutionDueAt} slaBreached={t.slaBreached} status={t.status} />,
              <Stack direction="row" spacing={0.75} alignItems="center"><PersonIcon fontSize="small" sx={{ color: 'text.secondary' }} /><Typography sx={{ fontSize: TYPE.body, color: t.assignee ? 'text.primary' : 'text.secondary' }}>{assigneeName(t)}</Typography></Stack>,
              <Typography sx={{ fontSize: TYPE.small, whiteSpace: 'nowrap' }}>{stamp(t.createdAt)}</Typography>,
              <RowMenu issue={t} onOpen={openIssue} />,
            ]}
          />
        )}
        {!loading && rows.length > 0 && (
          <Stack direction={{ xs: 'column', sm: 'row' }} alignItems="center" spacing={1.5} sx={{ px: 2.5, py: 1.75, borderTop: 1, borderColor: alpha(theme.palette.divider, 0.6) }}>
            <Typography color="text.secondary" sx={{ flex: 1, fontSize: TYPE.body }}>
              {`Showing ${(page - 1) * PAGE + 1} – ${Math.min(page * PAGE, rows.length)} of ${rows.length} issue${rows.length === 1 ? '' : 's'}`}
            </Typography>
            {pages > 1 && <Pagination count={pages} page={page} onChange={(_, v) => setPage(v)} color="primary" shape="rounded" />}
          </Stack>
        )}
      </Box>
    </IctShell>
  );
}

function IssueFlatList({ rows, onOpen }) {
  return (
    <Box>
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
                {t.category && <Chip size="small" label={label(t.category)} variant="outlined" sx={{ height: 20, fontSize: 10, borderRadius: '8px' }} />}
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

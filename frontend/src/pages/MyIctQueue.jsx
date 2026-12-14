import { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Chip, Grid, Skeleton, Stack, Typography } from '@mui/material';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import { api } from '../api/client.js';
import { EmptyState, StatusChip, PRIORITY_COLORS } from '../components/common/ui.jsx';
import { SlaBadge } from '../components/common/SlaBadge.jsx';
import { normalizeLegacyIctIssue, normalizeServiceReport, issueDetailPath, CLOSED_ISSUE_STATUSES } from '../utils/issueCompatibility.js';
import { IctShell, IctMiniCard, IctQueueTabs, IctDeskTable, ictChipSx, ictPanelSx } from './ict/_ui.jsx';

const label = (s) => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : '');
const timeAgo = (d) => {
  if (!d) return '';
  const mins = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};

export default function MyIctQueue() {
  const navigate = useNavigate();
  const [tickets, setTickets] = useState([]);
  const [meta, setMeta] = useState({ openCount: 0, resolvedToday: 0, total: 0, overdue: 0, byStatus: {} });
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('ALL');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [legacy, consolidated] = await Promise.all([
        api.get('/tickets/my-queue', { _silent: true }),
        api.get('/sheq/reports', { params: { scope: 'assigned', area: 'ICT' }, _silent: true }),
      ]);
      const legacyRows = (legacy.data.data || []).map(normalizeLegacyIctIssue);
      const consolidatedRows = (consolidated.data.data || []).map(normalizeServiceReport);
      const all = [...consolidatedRows, ...legacyRows].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      const open = all.filter((row) => !CLOSED_ISSUE_STATUSES.has(row.status));
      const start = new Date(); start.setHours(0, 0, 0, 0);
      const byStatus = open.reduce((acc, row) => { acc[row.status] = (acc[row.status] || 0) + 1; return acc; }, {});
      setTickets(open);
      setMeta({
        openCount: open.length,
        resolvedToday: all.filter((row) => CLOSED_ISSUE_STATUSES.has(row.status) && new Date(row.updatedAt || row.createdAt) >= start).length,
        total: Number(legacy.data.meta?.total || legacyRows.length) + consolidatedRows.length,
        overdue: open.filter((row) => row.slaBreached).length,
        byStatus,
      });
    } catch { /* handled by global toast */ } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const tabs = useMemo(() => {
    const items = [{ key: 'ALL', label: 'All', count: tickets.length }];
    ['SUBMITTED', 'ACKNOWLEDGED', 'OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_REPORTER', 'WAITING_USER']
      .filter((s) => meta.byStatus?.[s])
      .forEach((s) => items.push({ key: s, label: label(s), count: meta.byStatus[s] }));
    return items;
  }, [tickets.length, meta.byStatus]);

  const shown = filter === 'ALL' ? tickets : tickets.filter((t) => t.status === filter);

  return (
    <IctShell icon={InboxIcon} title="My ICT Queue" subtitle="ICT issues assigned to you, with their SLA">
      <Grid container spacing={1.25} sx={{ mb: 1.5 }}>
        <Grid item xs={6} md={3}><IctMiniCard label="Open Assigned" value={loading ? '—' : meta.openCount} icon={ConfirmationNumberIcon} color="primary" /></Grid>
        <Grid item xs={6} md={3}><IctMiniCard label="Overdue SLA" value={loading ? '—' : meta.overdue} icon={WarningIcon} color="error" alert={!!meta.overdue} sub="Past target" /></Grid>
        <Grid item xs={6} md={3}><IctMiniCard label="Resolved Today" value={loading ? '—' : meta.resolvedToday} icon={CheckCircleIcon} color="success" /></Grid>
        <Grid item xs={6} md={3}><IctMiniCard label="Total Assigned" value={loading ? '—' : meta.total} icon={InboxIcon} color="info" /></Grid>
      </Grid>

      <Box sx={ictPanelSx}>
        {!loading && tickets.length > 0 && (
          <IctQueueTabs tabs={tabs} value={filter} onChange={setFilter} />
        )}

        {loading ? (
          <Stack spacing={1} sx={{ p: 1.5 }}>{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} variant="rounded" height={72} sx={{ borderRadius: 2 }} />)}</Stack>
        ) : shown.length === 0 ? (
          <Box sx={{ p: 3 }}><EmptyState icon={CheckCircleIcon} title="You're all caught up" subtitle="No open ICT issues are assigned to you." /></Box>
        ) : (
          <IctDeskTable
            headers={['Issue', 'Subject', 'Priority', 'Status', 'Reporter', 'Opened', 'SLA']}
            columnWidths={['11%', '28%', '10%', '12%', '14%', '10%', '15%']}
            rows={shown}
            wrapCells
            maxHeight={shown.length > 8 ? 560 : undefined}
            onRowClick={(t) => navigate(issueDetailPath(t), { state: { from: '/ict/my-queue' } })}
            renderRow={(t) => [
              <Typography variant="body2" fontWeight={800} sx={{ fontSize: 12, fontFamily: 'monospace' }}>{t.ticketNo}</Typography>,
              <Typography variant="body2" sx={{ fontSize: 12, lineHeight: 1.45, wordBreak: 'break-word' }}>{t.subject}</Typography>,
              <Chip size="small" label={label(t.priority)} sx={ictChipSx(PRIORITY_COLORS[t.priority] || 'default')} />,
              <StatusChip value={t.status} />,
              <Typography variant="caption" sx={{ fontSize: 11.5, lineHeight: 1.4, wordBreak: 'break-word' }}>
                {t.requester ? `${t.requester.firstName} ${t.requester.lastName}` : 'Unknown'}
                {t.asset?.serialNumber ? ` · ${t.asset.serialNumber}` : ''}
              </Typography>,
              <Typography variant="caption" sx={{ fontSize: 11.5 }}>{timeAgo(t.createdAt)}</Typography>,
              <SlaBadge resolutionDueAt={t.resolutionDueAt} slaBreached={t.slaBreached} status={t.status} />,
            ]}
          />
        )}
      </Box>
    </IctShell>
  );
}

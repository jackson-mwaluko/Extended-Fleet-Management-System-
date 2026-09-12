import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Card, Chip, Grid, Stack, Typography } from '@mui/material';
import BuildCircleIcon from '@mui/icons-material/BuildCircleOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, SheqQueueTabs, SheqDeskTable, sheqChipSx, sheqActionBtnSx } from './_ui.jsx';

const NEXT = {
  PROPOSED: ['APPROVED', 'REJECTED'], APPROVED: ['ASSIGNED', 'IN_PROGRESS'], ASSIGNED: ['IN_PROGRESS'],
  IN_PROGRESS: ['AWAITING_EVIDENCE', 'PENDING_VERIFICATION', 'COMPLETED'], AWAITING_EVIDENCE: ['PENDING_VERIFICATION', 'COMPLETED'],
  COMPLETED: ['PENDING_VERIFICATION', 'CLOSED'], PENDING_VERIFICATION: ['VERIFIED', 'REJECTED'], VERIFIED: ['CLOSED'],
  REJECTED: ['IN_PROGRESS', 'CLOSED'], OVERDUE: ['IN_PROGRESS', 'PENDING_VERIFICATION', 'COMPLETED'],
};
const priChip = (p) => ({ CRITICAL: 'error', HIGH: 'warning' }[p] || 'default');
const statusChip = (s) => ({ VERIFIED: 'success', CLOSED: 'success', REJECTED: 'error' }[s] || 'default');

export default function SheqActions() {
  const { toast } = useToast();
  const [scope, setScope] = useState('mine');
  const [rows, setRows] = useState([]);
  const load = useCallback(() => api.get('/sheq/actions', { params: { scope } }).then((r) => setRows(r.data.data || [])).catch(() => setRows([])), [scope]);
  useEffect(() => { load(); }, [load]);

  const advance = async (a, status) => {
    try { await api.patch(`/sheq/actions/${a.id}`, { status }, { _silent: true }); toast.success(`${a.actionNumber} → ${pretty(status)}`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Update failed'); }
  };

  const tabs = [
    { key: 'mine', label: 'My Actions', count: scope === 'mine' ? rows.length : undefined },
    { key: 'team', label: 'Company', count: scope === 'team' ? rows.length : undefined },
  ];

  return (
    <SheqShell icon={BuildCircleIcon} title="Corrective Actions">
      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <SheqQueueTabs tabs={tabs} value={scope} onChange={setScope} />
        {!rows.length ? (
          <Box sx={{ p: 3 }}><EmptyState title="No actions" subtitle="" /></Box>
        ) : (
          <SheqDeskTable
            headers={['Action', 'Description', 'Priority', 'Due', 'Progress', 'Status', 'Workflow']}
            columnWidths={['11%', '24%', '9%', '9%', '8%', '11%', '28%']}
            rows={rows}
            maxHeight={560}
            renderRow={(a) => [
              <Box key="action" sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word' }}>{a.actionNumber}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ wordBreak: 'break-word' }}>{pretty(a.type)}</Typography>
              </Box>,
              <Typography key="desc" variant="body2" sx={{ fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word' }}>{a.description}</Typography>,
              <Chip size="small" label={a.priority || 'MEDIUM'} sx={sheqChipSx(priChip(a.priority))} />,
              <Typography variant="caption" fontWeight={700} color={a.dueDate && new Date(a.dueDate) < new Date() ? 'error.main' : 'text.secondary'}>{a.dueDate ? new Date(a.dueDate).toLocaleDateString() : '—'}</Typography>,
              <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{a.completionPct}%</Typography>,
              <Chip size="small" label={pretty(a.status)} sx={sheqChipSx(statusChip(a.status))} />,
              <Stack direction="row" spacing={0.35} justifyContent="flex-end" flexWrap="wrap" useFlexGap sx={{ rowGap: 0.35 }}>
                {(NEXT[a.status] || []).map((s) => <Button key={s} size="small" variant="outlined" onClick={() => advance(a, s)} sx={sheqActionBtnSx}>{pretty(s)}</Button>)}
              </Stack>,
            ]}
          />
        )}
      </Card>
    </SheqShell>
  );
}

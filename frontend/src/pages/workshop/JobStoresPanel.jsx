/*
 * On a workshop job card: the parts asked of Stores for this job, what is
 * reserved, short and issued, and a button to ask for more. Issued parts
 * appear in the job's parts at the store's average cost.
 */
import { useState } from 'react';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import WarehouseIcon from '@mui/icons-material/WarehouseOutlined';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { ReqStatus, RequisitionDialog, RequisitionDrawer, errText, qty } from './StoresParts.jsx';
import { PurchaseProgress } from '../procurement/RequestParts.jsx';

export default function JobStoresPanel({ job, Panel, onChanged }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const meta = useApiData('/stores/meta');
  const reqs = useApiData('/stores/requisitions', { params: { jobId: job.id } });
  const [asking, setAsking] = useState(false);
  const stock = useApiData('/stores/stock', { enabled: asking });
  const [open, setOpen] = useState(null);
  const can = meta.data?.can || {};
  const rows = reqs.data || [];
  const closed = ['COMPLETED', 'RELEASED'].includes(job.status);
  const show = async (id) => {
    try { const { data } = await api.get(`/stores/requisitions/${id}`); setOpen(data.data); } catch (e) { toast.error(errText(e, 'Could not open the requisition')); }
  };
  if (meta.error && !rows.length) return null; // no Stores access: the parts list above still shows what was used
  return (
    <Panel
      icon={WarehouseIcon}
      title="Parts from Stores"
      action={can.request && !closed ? <Button size="small" startIcon={<AddIcon />} onClick={() => setAsking(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>Request parts</Button> : null}
    >
      <Stack spacing={0.75}>
        {job.stockApprovalRequired && !closed && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Request stock here for approval before Stores issues it to this job.</Typography>}
        {rows.map((r) => (
          <Box key={r.id} role="button" tabIndex={0} onClick={() => show(r.id)} onKeyDown={(e) => { if (e.key === 'Enter') show(r.id); }} sx={{ p: 1, borderRadius: '12px', cursor: 'pointer', border: 1, borderColor: 'divider', '&:hover': { borderColor: 'primary.main' } }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography sx={{ fontSize: 13.5, fontWeight: 800, flex: 1 }}>{r.number}</Typography>
              {r.shortLines > 0 && <Chip size="small" color="warning" variant="outlined" label={`${r.shortLines} short`} />}
              <ReqStatus status={r.status} />
            </Stack>
            <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{r.lines.map((l) => `${qty(l.quantity)} × ${l.item?.name || 'item'}${Number(l.issuedQty) ? ` (${qty(l.issuedQty)} issued)` : ''}`).join(', ')}</Typography>
          </Box>
        ))}
        {!rows.length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{reqs.loading ? 'Loading…' : 'Nothing requested from Stores for this job.'}</Typography>}
      </Stack>
      {/* Parts the store did not have: Procurement is buying them. */}
      <PurchaseProgress params={{ jobId: job.id }} title="Being bought for this job" />
      {asking && (
        <RequisitionDialog
          warehouses={meta.data?.warehouses || []} items={stock.data || []} fixedJob={job}
          onClose={() => setAsking(false)}
          onDone={(r) => { setAsking(false); reqs.refresh(); show(r.id); }}
        />
      )}
      {open && <RequisitionDrawer requisition={open} can={can} userId={user?.id} onClose={() => setOpen(null)} onChanged={(r) => { reqs.refresh(); onChanged?.(); if (r) show(r.id); }} />}
    </Panel>
  );
}

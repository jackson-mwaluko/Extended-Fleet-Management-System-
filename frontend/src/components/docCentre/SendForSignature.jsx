/*
 * "Send for signature" on a record of another module (an invoice, a purchase
 * order, an incident report). The server makes the record's own PDF, checks
 * the record has been approved, and starts a draft signing request; any
 * request already made for it shows here with its status.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Chip, Stack, Tooltip } from '@mui/material';
import DrawIcon from '@mui/icons-material/DrawOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { STATUS, errorText } from './docUi.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { isModuleEnabled } from '../../utils/moduleAccess.js';

const LIVE = ['DRAFT', 'AWAITING_SIGNATURE', 'PARTIALLY_SIGNED', 'AWAITING_STAMP', 'RETURNED'];

export default function SendForSignature(props) {
  // Only where the Document Centre module is on for the company.
  const { moduleVisibility } = useAuth();
  return isModuleEnabled(moduleVisibility, 'documents') ? <SendButton {...props} /> : null;
}

function SendButton({ source, id, size = 'medium', kind, sx }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [requests, setRequests] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    // Never let a status lookup break the page it sits on.
    Promise.resolve().then(() => api.get(`/doc-centre/for/${source}/${id}`, { _silent: true }))
      .then((r) => live && setRequests(Array.isArray(r?.data?.data) ? r.data.data : [])).catch(() => null);
    return () => { live = false; };
  }, [source, id]);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/doc-centre/from/${source}/${id}`, kind ? { kind } : {}, { _silent: true, timeout: 180000 });
      if (!r.data.data.existing) toast.success('Signing request started. Choose who signs and place their boxes.');
      navigate(`/doc-centre/documents/${r.data.data.id}`);
    } catch (e) { toast.error(errorText(e, 'Could not send it for signature.')); } finally { setBusy(false); }
  };
  const hasLive = requests.some((r) => LIVE.includes(r.status));
  return (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={sx}>
      {requests.slice(0, 3).map((r) => (
        <Tooltip key={r.id} title={`${r.number}: open the signing request`}>
          <Chip size="small" clickable color={STATUS[r.status]?.color || 'default'} label={STATUS[r.status]?.label || r.status} onClick={() => navigate(`/doc-centre/documents/${r.id}`)} sx={{ fontWeight: 700 }} />
        </Tooltip>
      ))}
      {!hasLive && (
        <Button size={size} variant="outlined" startIcon={<DrawIcon />} disabled={busy} onClick={send} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '10px' }}>
          {busy ? 'Preparing…' : 'Send for signature'}
        </Button>
      )}
    </Stack>
  );
}

/*
 * HR ↔ Finance notes on a payroll run: questions and answers while the run is
 * reviewed, approved, posted and paid. Only payroll grant holders see them.
 */
import { useCallback, useEffect, useState } from 'react';
import { Avatar, Box, Button, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import SendIcon from '@mui/icons-material/SendRounded';
import ForumIcon from '@mui/icons-material/ForumOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { Pill, hrButtonSx, hrFieldSx } from '../../components/hr/hrUi.jsx';

const STAGE = { HR_REVIEW: 'HR review', FINANCE_REVIEW: 'Finance review', GENERAL_MANAGER_REVIEW: 'GM review', FINAL_APPROVAL: 'Final approval', GCFO_FINAL_APPROVAL: 'GCFO approval', GCEO_FINAL_APPROVAL: 'GCEO approval' };
const nameOf = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || 'Someone';
const when = (d) => (Number.isNaN(new Date(d).getTime()) ? '' : new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }));

export default function RunNotes({ runId, meId }) {
  const { toast } = useToast();
  const [notes, setNotes] = useState(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const load = useCallback(() => {
    api.get(`/payroll/runs/${runId}/notes`, { _silent: true }).then((r) => setNotes(r.data?.data || [])).catch(() => setNotes([]));
  }, [runId]);
  useEffect(load, [load]);

  const send = async () => {
    if (!text.trim()) return;
    setSending(true);
    try {
      const { data } = await api.post(`/payroll/runs/${runId}/notes`, { body: text.trim() }, { _silent: true });
      setNotes((list) => [...(list || []), data.data]);
      setText('');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not send the note'); } finally { setSending(false); }
  };

  return (
    <Box>
      <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', mb: 2 }}>
        HR and Finance discuss this run here. The reviewers of the current stage and everyone in the thread are notified. Visible only to people with payroll access.
      </Typography>
      {!notes ? <Stack spacing={1}>{[0, 1].map((i) => <Skeleton key={i} animation="wave" variant="rounded" height={64} sx={{ borderRadius: '14px' }} />)}</Stack> : (
        <Stack spacing={1.5} sx={{ mb: 2 }}>
          {!notes.length && (
            <Stack alignItems="center" sx={{ py: 3, color: 'text.secondary' }}>
              <ForumIcon sx={{ fontSize: 40, mb: 1, color: (t) => alpha(t.palette.primary.main, 0.5) }} />
              <Typography sx={{ fontSize: TYPE.body }}>No notes yet. Ask a question or explain a change.</Typography>
            </Stack>
          )}
          {notes.map((n) => {
            const mine = n.user?.id === meId;
            return (
              <Stack key={n.id} direction={mine ? 'row-reverse' : 'row'} spacing={1.25} alignItems="flex-start">
                <Avatar src={n.user?.avatarUrl || undefined} sx={{ width: 34, height: 34, fontSize: TYPE.small, fontWeight: 800 }}>{nameOf(n.user).split(' ').map((p) => p[0]).join('').slice(0, 2)}</Avatar>
                <Box sx={{ maxWidth: '75%', px: 1.75, py: 1.25, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(mine ? t.palette.primary.main : t.palette.text.primary, mine ? 0.18 : 0.07), bgcolor: (t) => (mine ? alpha(t.palette.primary.main, 0.1) : alpha(t.palette.text.primary, 0.04)) }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.25 }}>
                    <Typography sx={{ fontSize: TYPE.small, fontWeight: 800 }}>{mine ? 'You' : nameOf(n.user)}</Typography>
                    {n.user?.role && !mine && <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{n.user.role.replace(/_/g, ' ').toLowerCase()}</Typography>}
                    {n.stage && <Pill tone="primary" sx={{ fontSize: TYPE.tiny }}>{STAGE[n.stage] || n.stage}</Pill>}
                    <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{when(n.createdAt)}</Typography>
                  </Stack>
                  <Typography sx={{ fontSize: TYPE.body, whiteSpace: 'pre-wrap' }}>{n.body}</Typography>
                </Box>
              </Stack>
            );
          })}
        </Stack>
      )}
      <Stack direction="row" spacing={1} alignItems="flex-end">
        <TextField fullWidth multiline minRows={1} maxRows={5} placeholder="Write a note for HR or Finance…" value={text} onChange={(e) => setText(e.target.value)} inputProps={{ maxLength: 2000, 'aria-label': 'Note' }}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }}
          sx={{ ...hrFieldSx, '& .MuiInputBase-input': { fontSize: TYPE.body } }} />
        <Button variant="contained" endIcon={<SendIcon />} onClick={send} disabled={sending || !text.trim()} sx={{ ...hrButtonSx, height: 44 }}>Send</Button>
      </Stack>
    </Box>
  );
}

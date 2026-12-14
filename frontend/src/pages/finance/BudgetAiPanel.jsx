/*
 * Budget Builder · Ask AI. The user describes a change ("Diesel up 8% from
 * April, reduce May volumes by 10%") or asks a question. Claude proposes
 * changes to the drivers; the server checks each one and shows what it does to
 * every account. The user ticks the changes to keep and adds them to the
 * builder. Nothing reaches the draft until the builder is applied as usual.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, DialogContent, FormControlLabel, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { api } from '../../api/client.js';
import { fmt } from './_ui.jsx';

const EXAMPLES = [
  'Diesel up 8% from April, reduce May volumes by 10%',
  'Why is fuel different from last year?',
  'What inputs are missing or weak?',
];
const errText = (e, f) => e?.response?.data?.message || f;
const signed = (v) => (v === 0 ? '—' : `${v > 0 ? '+' : '−'}${fmt(Math.abs(v))}`);

/** Join the builder's note and a new one, without repeating it (pure). */
export function addNote(existing, note) {
  const add = (note || '').trim();
  if (!add || (existing || '').includes(add)) return existing || '';
  return [(existing || '').trim(), add].filter(Boolean).join('\n\n');
}

export default function BudgetAiPanel({ open, onClose, budgetId, drivers, currency, onUse }) {
  const [request, setRequest] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [proposal, setProposal] = useState(null);
  const [baseDrivers, setBaseDrivers] = useState(null);
  const [chosen, setChosen] = useState(new Set());
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [note, setNote] = useState('');
  const [keepNote, setKeepNote] = useState(true);

  useEffect(() => { if (open) { setError(''); } }, [open]);

  const ask = async (text = request) => {
    if (!text.trim()) return;
    setRequest(text); setBusy(true); setError(''); setProposal(null); setPreview(null);
    try {
      const { data } = await api.post('/finance/budgets/builder/ai/propose', { budgetId, drivers, request: text });
      const p = data.data;
      setProposal(p); setBaseDrivers(drivers); setPreview(p);
      setChosen(new Set(p.results.filter((r) => r.ok).map((r) => r.index)));
      setNote(p.assumptionsNote || ''); setKeepNote(!!p.assumptionsNote);
    } catch (e) { setError(errText(e, 'Could not get a proposal')); } finally { setBusy(false); }
  };

  const toggle = async (index, on) => {
    const next = new Set(chosen);
    if (on) next.add(index); else next.delete(index);
    setChosen(next); setPreviewing(true);
    try {
      const operations = proposal.results.filter((r) => r.ok && next.has(r.index)).map((r) => r.op);
      const { data } = await api.post('/finance/budgets/builder/ai/preview', { budgetId, drivers: baseDrivers, operations });
      setPreview(data.data); setError('');
    } catch (e) { setError(errText(e, 'Could not check the changes')); } finally { setPreviewing(false); }
  };

  const use = () => {
    onUse({ ...preview.drivers, notes: keepNote ? addNote(baseDrivers.notes, note) : (baseDrivers.notes || '') }, chosen.size);
    setProposal(null); setPreview(null); setRequest('');
  };

  const okCount = proposal ? proposal.results.filter((r) => r.ok).length : 0;
  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 850 }}>Ask AI about this budget</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">Describe a change or ask a question. The AI proposes changes to the drivers; FleetOps checks each one and shows what it does before you use it. Only account totals, route figures and the drivers are sent: no trips, people or bank details.</Typography>
          <TextField multiline minRows={2} value={request} onChange={(e) => setRequest(e.target.value)} placeholder="e.g. Diesel up 8% from April, reduce May volumes by 10%" inputProps={{ 'aria-label': 'Request', maxLength: 1000 }} />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            {EXAMPLES.map((x) => <Chip key={x} label={x} size="small" variant="outlined" onClick={() => ask(x)} disabled={busy} />)}
            <Box sx={{ flex: 1 }} />
            <Button variant="contained" onClick={() => ask()} disabled={busy || !request.trim()}>{busy ? 'Thinking…' : 'Propose'}</Button>
          </Stack>
          {busy && <Stack direction="row" spacing={1} alignItems="center"><CircularProgress size={18} /><Typography variant="body2" color="text.secondary">Reading the baseline and drivers…</Typography></Stack>}
          {error && <Alert severity="error">{error}</Alert>}
          {proposal && (
            <>
              {proposal.summary && <Typography variant="body2">{proposal.summary}</Typography>}
              {proposal.questions.length > 0 && (
                <Alert severity="info">
                  <Typography variant="body2" fontWeight={700}>The AI needs from you:</Typography>
                  {proposal.questions.map((q) => <Typography key={q} variant="body2">{`• ${q}`}</Typography>)}
                </Alert>
              )}
              {proposal.results.length > 0 && (
                <Box>
                  <Typography fontWeight={800} sx={{ mb: 0.5 }}>Proposed changes</Typography>
                  {proposal.results.map((r) => (
                    <Stack key={r.index} direction="row" alignItems="flex-start" spacing={0.5}>
                      <Checkbox size="small" checked={r.ok && chosen.has(r.index)} disabled={!r.ok || previewing} onChange={(e) => toggle(r.index, e.target.checked)} inputProps={{ 'aria-label': r.ok ? `Use: ${r.description}` : `Rejected change ${r.index + 1}` }} sx={{ mt: -0.5 }} />
                      <Box>
                        <Typography variant="body2" fontWeight={700} color={r.ok ? 'text.primary' : 'text.disabled'}>{r.ok ? r.description : `Not used: ${r.error}`}</Typography>
                        {r.op.reason && <Typography variant="caption" color="text.secondary">{r.op.reason}</Typography>}
                      </Box>
                    </Stack>
                  ))}
                </Box>
              )}
              {proposal.varianceNotes.length > 0 && (
                <Box>
                  <Typography fontWeight={800} sx={{ mb: 0.5 }}>Explanations</Typography>
                  {proposal.varianceNotes.map((v) => <Typography key={v.account} variant="body2"><b>{v.label}:</b>{` ${v.note}`}</Typography>)}
                </Box>
              )}
              {preview && preview.accounts.length > 0 && (
                <Box>
                  <Typography fontWeight={800} sx={{ mb: 0.5 }}>{`What it does (${currency})`}</Typography>
                  <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '12px' }}>
                    <Table size="small" sx={{ '& td, & th': { whiteSpace: 'nowrap', px: 1 } }}>
                      <TableHead><TableRow><TableCell>Account</TableCell><TableCell align="right">Now</TableCell><TableCell align="right">With the changes</TableCell><TableCell align="right">Change</TableCell></TableRow></TableHead>
                      <TableBody>
                        {preview.accounts.map((a) => (
                          <TableRow key={a.key}>
                            <TableCell><Typography variant="body2" fontWeight={700}>{a.label}</Typography></TableCell>
                            <TableCell align="right">{fmt(a.beforeTotal)}</TableCell>
                            <TableCell align="right"><Typography variant="body2" fontWeight={800}>{fmt(a.afterTotal)}</Typography></TableCell>
                            <TableCell align="right">{signed(a.change)}</TableCell>
                          </TableRow>
                        ))}
                        {['base', 'downside', 'upside'].map((s) => (
                          <TableRow key={s}>
                            <TableCell sx={{ textTransform: 'capitalize', color: 'text.secondary' }}>{`Net · ${s}`}</TableCell>
                            <TableCell align="right">{fmt(preview.scenarios[s].before.net)}</TableCell>
                            <TableCell align="right">{fmt(preview.scenarios[s].after.net)}</TableCell>
                            <TableCell align="right">{signed(Math.round((preview.scenarios[s].after.net - preview.scenarios[s].before.net) * 100) / 100)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Box>
              )}
              {okCount > 0 && (
                <Box>
                  <FormControlLabel control={<Checkbox size="small" checked={keepNote} onChange={(e) => setKeepNote(e.target.checked)} />} label="Add this note to the draft's assumptions when the builder is applied" />
                  <TextField multiline minRows={2} fullWidth value={note} onChange={(e) => setNote(e.target.value)} disabled={!keepNote} inputProps={{ 'aria-label': 'Assumptions note', maxLength: 2000 }} />
                </Box>
              )}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" onClick={use} disabled={!preview || !chosen.size || previewing}>{`Use ${chosen.size} change${chosen.size === 1 ? '' : 's'}`}</Button>
      </DialogActions>
    </Dialog>
  );
}

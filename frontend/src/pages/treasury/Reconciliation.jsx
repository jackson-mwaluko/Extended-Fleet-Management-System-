import { useEffect, useState } from 'react';
import { Box, Grid, Card, CardContent, Typography, Stack, Button, Chip, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Table, TableHead, TableRow, TableCell, TableBody, Alert, LinearProgress } from '@mui/material';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import AutoFixHighIcon from '@mui/icons-material/AutoFixHighOutlined';
import RuleIcon from '@mui/icons-material/RuleOutlined';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { money, pretty } from './_shared.js';

const MATCH_COLOR = { MATCHED: 'success', MANUAL: 'success', SUGGESTED: 'info', UNMATCHED: 'default', IGNORED: 'warning' };

export default function Reconciliation() {
  const { toast } = useToast();
  const [statements, setStatements] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [importOpen, setImportOpen] = useState(false);
  const [imp, setImp] = useState({ bankAccountId: '', openingBalance: '', closingBalance: '', csv: '', fileName: '' });

  const load = () => { setLoading(true); api.get('/treasury/statements').then((r) => setStatements(r.data?.data || [])).catch(() => setStatements([])).finally(() => setLoading(false)); };
  useEffect(() => { load(); api.get('/treasury/bank-accounts').then((r) => setAccounts(r.data?.data || [])).catch(() => {}); }, []);
  const open = (id) => { setSelected(id); api.get(`/treasury/statements/${id}`).then((r) => setDetail(r.data?.data || null)).catch(() => setDetail(null)); };

  const onFile = (e) => { const file = e.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => setImp((s) => ({ ...s, csv: String(reader.result || ''), fileName: file.name })); reader.readAsText(file); };

  const doImport = async () => {
    try {
      const { data } = await api.post('/treasury/statements/import', { ...imp, openingBalance: imp.openingBalance ? Number(imp.openingBalance) : undefined, closingBalance: imp.closingBalance ? Number(imp.closingBalance) : undefined });
      toast.success(`Imported ${data.data.lineCount} lines · ${data.data.autoMatch?.suggested || 0} auto-matched`);
      setImportOpen(false); setImp({ bankAccountId: '', openingBalance: '', closingBalance: '', csv: '', fileName: '' });
      load(); open(data.data.id);
    } catch (e) { toast.error(e.response?.data?.message || 'Import failed'); }
  };
  const autoMatch = async () => { try { const { data } = await api.post(`/treasury/statements/${selected}/auto-match`); toast.success(`${data.data.suggested} suggested`); open(selected); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const setMatch = async (lineId, status) => { try { await api.post(`/treasury/statement-lines/${lineId}/match`, { status }); open(selected); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };

  const s = detail?.summary;

  return (
    <Box>
      <PageHeader title="Bank Reconciliation" subtitle="Import bank statements, auto-match against recorded payments, and clear the differences"
        action={<Button variant="contained" startIcon={<UploadFileIcon />} onClick={() => setImportOpen(true)}>Import statement</Button>} />

      <Grid container spacing={2}>
        <Grid item xs={12} md={3}>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={800} gutterBottom>Statements</Typography>
            {loading ? <Typography color="text.secondary" variant="body2">Loading…</Typography>
              : !statements.length ? <Typography color="text.secondary" variant="body2">None imported.</Typography>
                : statements.map((st) => (
                  <Box key={st.id} onClick={() => open(st.id)} sx={{ p: 1.2, borderRadius: 2, cursor: 'pointer', bgcolor: selected === st.id ? 'action.selected' : 'transparent', '&:hover': { bgcolor: 'action.hover' }, mb: 0.5 }}>
                    <Stack direction="row" justifyContent="space-between"><Typography variant="body2" fontWeight={700}>{new Date(st.statementDate).toLocaleDateString()}</Typography><Chip size="small" label={pretty(st.status)} color={st.status === 'RECONCILED' ? 'success' : 'default'} /></Stack>
                    <Typography variant="caption" color="text.secondary">{st.fileName} · {st.matchedCount}/{st.lineCount} matched</Typography>
                  </Box>
                ))}
          </CardContent></Card>
        </Grid>

        <Grid item xs={12} md={9}>
          {!detail ? <Card variant="outlined"><CardContent><EmptyState icon={RuleIcon} title="Select or import a statement" subtitle="Auto-matching runs on import; confirm or override each suggested line." /></CardContent></Card>
            : (
              <Stack spacing={2}>
                {s && (
                  <Card variant="outlined"><CardContent>
                    <Grid container spacing={2}>
                      <Grid item xs={6} md={3}><Typography variant="caption" color="text.secondary">MATCHED</Typography><Typography variant="h6" fontWeight={800}>{s.matched}/{s.lineCount}</Typography></Grid>
                      <Grid item xs={6} md={3}><Typography variant="caption" color="text.secondary">UNMATCHED</Typography><Typography variant="h6" fontWeight={800}>{s.unmatched}</Typography></Grid>
                      <Grid item xs={6} md={3}><Typography variant="caption" color="text.secondary">COMPUTED CLOSE</Typography><Typography variant="h6" fontWeight={800}>{money(s.computedClosing, detail.currency)}</Typography></Grid>
                      <Grid item xs={6} md={3}><Typography variant="caption" color="text.secondary">DIFFERENCE</Typography><Typography variant="h6" fontWeight={800} color={s.balanced ? 'success.main' : 'error.main'}>{money(s.difference, detail.currency)}</Typography></Grid>
                    </Grid>
                    <LinearProgress variant="determinate" value={s.lineCount ? (s.matched / s.lineCount) * 100 : 0} sx={{ mt: 2, height: 8, borderRadius: 4 }} color={s.balanced ? 'success' : 'primary'} />
                    {s.balanced ? <Alert severity="success" sx={{ mt: 2 }}>Statement balances against recorded movements.</Alert> : <Alert severity="warning" sx={{ mt: 2 }}>Unreconciled difference of {money(s.difference, detail.currency)} remains.</Alert>}
                  </CardContent></Card>
                )}

                <Card variant="outlined"><CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                    <Typography variant="h6" fontWeight={700}>Statement lines</Typography>
                    <Button size="small" startIcon={<AutoFixHighIcon />} onClick={autoMatch}>Re-run auto-match</Button>
                  </Stack>
                  <Box sx={{ overflowX: 'auto' }}>
                    <Table size="small">
                      <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Description</TableCell><TableCell>Reference</TableCell><TableCell align="right">Amount</TableCell><TableCell>Match</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
                      <TableBody>
                        {detail.lines.map((l) => (
                          <TableRow key={l.id} hover>
                            <TableCell>{new Date(l.valueDate).toLocaleDateString()}</TableCell>
                            <TableCell sx={{ maxWidth: 220, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.description}</TableCell>
                            <TableCell>{l.reference || '—'}</TableCell>
                            <TableCell align="right" sx={{ fontWeight: 700, color: Number(l.amount) < 0 ? 'error.main' : 'success.main' }}>{money(l.amount, detail.currency)}</TableCell>
                            <TableCell><Chip size="small" label={pretty(l.matchStatus)} color={MATCH_COLOR[l.matchStatus] || 'default'} />{l.matchScore ? <Typography variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>{l.matchScore}%</Typography> : null}</TableCell>
                            <TableCell align="right">
                              {['SUGGESTED', 'UNMATCHED'].includes(l.matchStatus) && <Button size="small" color="success" onClick={() => setMatch(l.id, 'MATCHED')}>Confirm</Button>}
                              {l.matchStatus !== 'IGNORED' && <Button size="small" color="inherit" onClick={() => setMatch(l.id, 'IGNORED')}>Ignore</Button>}
                              {['MATCHED', 'MANUAL', 'SUGGESTED', 'IGNORED'].includes(l.matchStatus) && <Button size="small" onClick={() => setMatch(l.id, 'UNMATCHED')}>Reset</Button>}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Box>
                </CardContent></Card>
              </Stack>
            )}
        </Grid>
      </Grid>

      <Dialog open={importOpen} onClose={() => setImportOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Import bank statement (CSV)</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Columns are auto-detected (Date, Description, Reference, Debit/Credit or Amount, Balance).</Typography>
          <TextField select fullWidth margin="normal" label="Bank account" value={imp.bankAccountId} onChange={(e) => setImp({ ...imp, bankAccountId: e.target.value })}>
            {accounts.map((a) => <MenuItem key={a.id} value={a.id}>{a.accountName} · {a.accountNumber}</MenuItem>)}
          </TextField>
          <Stack direction="row" spacing={2}>
            <TextField margin="normal" label="Opening balance" type="number" value={imp.openingBalance} onChange={(e) => setImp({ ...imp, openingBalance: e.target.value })} fullWidth />
            <TextField margin="normal" label="Closing balance" type="number" value={imp.closingBalance} onChange={(e) => setImp({ ...imp, closingBalance: e.target.value })} fullWidth />
          </Stack>
          <Button component="label" variant="outlined" startIcon={<UploadFileIcon />} sx={{ mt: 1, mb: 1 }}>
            {imp.fileName || 'Choose CSV file'}
            <input type="file" accept=".csv,text/csv" hidden onChange={onFile} />
          </Button>
          <TextField fullWidth multiline minRows={5} margin="normal" label="…or paste CSV" value={imp.csv} onChange={(e) => setImp({ ...imp, csv: e.target.value })} placeholder={'Date,Description,Reference,Debit,Credit,Balance\n2026-06-01,RTGS TechSupply,PR-2026-000001,50000000,0,200000000'} />
        </DialogContent>
        <DialogActions><Button onClick={() => setImportOpen(false)}>Cancel</Button><Button variant="contained" disabled={!imp.bankAccountId || !imp.csv} onClick={doImport}>Import & auto-match</Button></DialogActions>
      </Dialog>
    </Box>
  );
}

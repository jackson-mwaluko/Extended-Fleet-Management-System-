import { useEffect, useState } from 'react';
import { Box, Grid, Card, CardContent, Typography, Stack, Button, Chip, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Table, TableHead, TableRow, TableCell, TableBody, IconButton, Alert } from '@mui/material';
import AddIcon from '@mui/icons-material/AddOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import { AreaChart, Area, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from 'recharts';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState, StatCard } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { money, pretty } from './_shared.js';

export default function CashFlow() {
  const { toast } = useToast();
  const [forecasts, setForecasts] = useState([]);
  const [selected, setSelected] = useState(null);
  const [proj, setProj] = useState(null);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [form, setForm] = useState({ name: '', openingBalance: '', horizonDays: 30 });
  const [entryOpen, setEntryOpen] = useState(false);
  const [entry, setEntry] = useState({ direction: 'OUTFLOW', amount: '', description: '', entryDate: '', certainty: 'EXPECTED' });

  const load = () => { setLoading(true); api.get('/treasury/forecasts').then((r) => setForecasts(r.data?.data || [])).catch(() => setForecasts([])).finally(() => setLoading(false)); };
  useEffect(() => { load(); }, []);
  const openForecast = (id) => { setSelected(id); api.get(`/treasury/forecasts/${id}`).then((r) => setProj(r.data?.data || null)).catch(() => setProj(null)); };

  const create = async () => {
    try { const { data } = await api.post('/treasury/forecasts', { name: form.name, openingBalance: Number(form.openingBalance || 0), horizonDays: Number(form.horizonDays || 30) }); toast.success('Forecast created'); setNewOpen(false); setForm({ name: '', openingBalance: '', horizonDays: 30 }); load(); openForecast(data.data.id); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const addEntry = async () => {
    try { await api.post(`/treasury/forecasts/${selected}/entries`, { ...entry, amount: Number(entry.amount || 0) }); toast.success('Entry added'); setEntryOpen(false); setEntry({ direction: 'OUTFLOW', amount: '', description: '', entryDate: '', certainty: 'EXPECTED' }); openForecast(selected); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const delEntry = async (id) => { try { await api.delete(`/treasury/forecast-entries/${id}`); openForecast(selected); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };

  const chartData = (proj?.series || []).map((s) => ({ date: s.date.slice(5), closing: Number(s.closing), inflow: Number(s.inflow), outflow: -Number(s.outflow) }));
  const allEntries = (proj?.series || []).flatMap((s) => s.items.map((it) => ({ ...it, date: s.date })));

  return (
    <Box>
      <PageHeader title="Cash Flow Forecast" subtitle="Project the balance forward from confirmed and expected in/out flows, including scheduled payments"
        action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setNewOpen(true)}>New Forecast</Button>} />

      <Grid container spacing={2}>
        <Grid item xs={12} md={3}>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={800} gutterBottom>Forecasts</Typography>
            {loading ? <Typography color="text.secondary" variant="body2">Loading…</Typography>
              : !forecasts.length ? <Typography color="text.secondary" variant="body2">None yet.</Typography>
                : forecasts.map((f) => (
                  <Box key={f.id} onClick={() => openForecast(f.id)} sx={{ p: 1.2, borderRadius: 2, cursor: 'pointer', bgcolor: selected === f.id ? 'action.selected' : 'transparent', '&:hover': { bgcolor: 'action.hover' }, mb: 0.5 }}>
                    <Typography variant="body2" fontWeight={700}>{f.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{f.horizonDays}d · {f._count?.entries ?? 0} entries</Typography>
                  </Box>
                ))}
          </CardContent></Card>
        </Grid>

        <Grid item xs={12} md={9}>
          {!proj ? <Card variant="outlined"><CardContent><EmptyState icon={TimelineIcon} title="Select or create a forecast" subtitle="Pick a forecast to see the projected daily balance." /></CardContent></Card>
            : (
              <Stack spacing={2}>
                <Grid container spacing={2}>
                  <Grid item xs={6} md={3}><StatCard label="Opening" value={money(proj.summary.openingBalance, proj.forecast.currency)} color="info" /></Grid>
                  <Grid item xs={6} md={3}><StatCard label="Projected close" value={money(proj.summary.closingBalance, proj.forecast.currency)} color="primary" /></Grid>
                  <Grid item xs={6} md={3}><StatCard label="Total inflow" value={money(proj.summary.totalInflow, proj.forecast.currency)} color="success" /></Grid>
                  <Grid item xs={6} md={3}><StatCard label="Lowest" value={money(proj.summary.lowestBalance, proj.forecast.currency)} color={proj.summary.shortfall ? 'error' : 'warning'} hint={proj.summary.lowestBalanceDate} /></Grid>
                </Grid>

                {proj.summary.shortfall && <Alert severity="error">Projected to go negative — lowest balance {money(proj.summary.lowestBalance, proj.forecast.currency)} on {proj.summary.lowestBalanceDate}.</Alert>}

                <Card variant="outlined"><CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                    <Typography variant="h6" fontWeight={700}>{proj.forecast.name}</Typography>
                    <Button size="small" startIcon={<AddIcon />} onClick={() => setEntryOpen(true)}>Add entry</Button>
                  </Stack>
                  <Box sx={{ height: 280 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                        <defs><linearGradient id="cf" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#1976d2" stopOpacity={0.35} /><stop offset="95%" stopColor="#1976d2" stopOpacity={0} /></linearGradient></defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} width={70} tickFormatter={(v) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(0)}M` : v)} />
                        <RTooltip formatter={(v) => money(v, proj.forecast.currency)} />
                        <ReferenceLine y={0} stroke="#d32f2f" strokeDasharray="4 4" />
                        <Area type="monotone" dataKey="closing" stroke="#1976d2" strokeWidth={2} fill="url(#cf)" name="Projected balance" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </Box>
                </CardContent></Card>

                <Card variant="outlined"><CardContent>
                  <Typography variant="subtitle1" fontWeight={700} gutterBottom>Scheduled movements</Typography>
                  {!allEntries.length ? <Typography color="text.secondary" variant="body2">No movements in the horizon.</Typography>
                    : (
                      <Box sx={{ overflowX: 'auto' }}>
                        <Table size="small">
                          <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Direction</TableCell><TableCell>Description</TableCell><TableCell>Certainty</TableCell><TableCell align="right">Amount</TableCell><TableCell /></TableRow></TableHead>
                          <TableBody>
                            {allEntries.map((e, i) => (
                              <TableRow key={i} hover>
                                <TableCell>{e.date.slice(5)}</TableCell>
                                <TableCell><Chip size="small" label={pretty(e.direction)} color={e.direction === 'INFLOW' ? 'success' : 'error'} /></TableCell>
                                <TableCell>{e.description}</TableCell>
                                <TableCell><Chip size="small" variant="outlined" label={pretty(e.certainty)} /></TableCell>
                                <TableCell align="right" sx={{ fontWeight: 700 }}>{money(e.amount, proj.forecast.currency)}</TableCell>
                                <TableCell align="right">{e.source === 'MANUAL' && e.id && <IconButton size="small" onClick={() => delEntry(e.id)}><DeleteIcon fontSize="small" /></IconButton>}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </Box>
                    )}
                </CardContent></Card>
              </Stack>
            )}
        </Grid>
      </Grid>

      <Dialog open={newOpen} onClose={() => setNewOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>New forecast</DialogTitle>
        <DialogContent>
          <TextField fullWidth margin="normal" label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <TextField fullWidth margin="normal" label="Opening balance" type="number" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} />
          <TextField fullWidth margin="normal" label="Horizon (days)" type="number" value={form.horizonDays} onChange={(e) => setForm({ ...form, horizonDays: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setNewOpen(false)}>Cancel</Button><Button variant="contained" disabled={!form.name} onClick={create}>Create</Button></DialogActions>
      </Dialog>

      <Dialog open={entryOpen} onClose={() => setEntryOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Add movement</DialogTitle>
        <DialogContent>
          <TextField select fullWidth margin="normal" label="Direction" value={entry.direction} onChange={(e) => setEntry({ ...entry, direction: e.target.value })}><MenuItem value="OUTFLOW">Outflow</MenuItem><MenuItem value="INFLOW">Inflow</MenuItem></TextField>
          <TextField fullWidth margin="normal" label="Amount" type="number" value={entry.amount} onChange={(e) => setEntry({ ...entry, amount: e.target.value })} />
          <TextField fullWidth margin="normal" label="Description" value={entry.description} onChange={(e) => setEntry({ ...entry, description: e.target.value })} />
          <TextField fullWidth margin="normal" label="Date" type="date" InputLabelProps={{ shrink: true }} value={entry.entryDate} onChange={(e) => setEntry({ ...entry, entryDate: e.target.value })} />
          <TextField select fullWidth margin="normal" label="Certainty" value={entry.certainty} onChange={(e) => setEntry({ ...entry, certainty: e.target.value })}><MenuItem value="CONFIRMED">Confirmed</MenuItem><MenuItem value="EXPECTED">Expected</MenuItem><MenuItem value="SCENARIO">Scenario</MenuItem></TextField>
        </DialogContent>
        <DialogActions><Button onClick={() => setEntryOpen(false)}>Cancel</Button><Button variant="contained" disabled={!entry.amount || !entry.description} onClick={addEntry}>Add</Button></DialogActions>
      </Dialog>
    </Box>
  );
}

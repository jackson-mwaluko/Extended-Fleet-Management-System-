import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Typography, Grid, TextField, MenuItem, Button, Switch, FormControlLabel, Table, TableHead, TableRow, TableCell, TableBody, Chip, Divider, Stack } from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

const money = (n) => Number(n || 0).toLocaleString();

export default function PayrollConfig() {
  const { toast } = useToast();
  const [config, setConfig] = useState({ prorationMethod: 'CALENDAR_DAYS', approvalMode: 'ANY_ONE', requireHrReview: true, requireFinanceReview: true, requireGeneralManagerReview: true, sdlEmployeeThreshold: 10, sdlExempt: false, baseCurrency: 'TZS' });
  const [taxRules, setTaxRules] = useState([]);
  const [components, setComponents] = useState([]);

  useEffect(() => {
    api.get('/payroll/configuration').then((r) => { if (r.data?.data) setConfig({ ...config, ...r.data.data }); }).catch(() => {});
    api.get('/payroll/tax-rules').then((r) => setTaxRules(r.data?.data || [])).catch(() => {});
    api.get('/payroll/components').then((r) => setComponents(r.data?.data || [])).catch(() => {});
  }, []); // eslint-disable-line

  const save = async () => {
    try { await api.put('/payroll/configuration', config); toast('Configuration saved', 'success'); }
    catch (e) { toast(e.response?.data?.message || 'Failed', 'error'); }
  };

  return (
    <Box>
      <PageHeader title="Payroll Configuration" subtitle="Statutory rules, calculation settings and components" />

      <Card variant="outlined" sx={{ mb: 2 }}>
        <CardContent>
          <Typography variant="h6" fontWeight={700} gutterBottom>Calculation & approval</Typography>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6} md={4}>
              <TextField select fullWidth label="Proration method" value={config.prorationMethod} onChange={(e) => setConfig({ ...config, prorationMethod: e.target.value })}>
                {['CALENDAR_DAYS', 'FIXED_30', 'WORKING_DAYS', 'SCHEDULED_DAYS', 'ATTENDANCE_DAYS'].map((m) => <MenuItem key={m} value={m}>{m.replaceAll('_', ' ')}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6} md={4}>
              <TextField select fullWidth label="Final approval mode" value={config.approvalMode} onChange={(e) => setConfig({ ...config, approvalMode: e.target.value })}>
                {['ANY_ONE', 'GCFO_ONLY', 'GCEO_ONLY', 'GCFO_THEN_GCEO', 'BOTH_REQUIRED'].map((m) => <MenuItem key={m} value={m}>{m.replaceAll('_', ' ')}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6} md={4}>
              <TextField fullWidth type="number" label="SDL headcount threshold" value={config.sdlEmployeeThreshold} onChange={(e) => setConfig({ ...config, sdlEmployeeThreshold: Number(e.target.value) })} />
            </Grid>
            <Grid item xs={12} sm={6} md={4}><FormControlLabel control={<Switch checked={!!config.requireHrReview} onChange={(e) => setConfig({ ...config, requireHrReview: e.target.checked })} />} label="Require HR review" /></Grid>
            <Grid item xs={12} sm={6} md={4}><FormControlLabel control={<Switch checked={!!config.requireFinanceReview} onChange={(e) => setConfig({ ...config, requireFinanceReview: e.target.checked })} />} label="Require Finance Manager review" /></Grid>
            <Grid item xs={12} sm={6} md={4}><FormControlLabel control={<Switch checked={config.requireGeneralManagerReview !== false} onChange={(e) => setConfig({ ...config, requireGeneralManagerReview: e.target.checked })} />} label="Require General Manager review" /></Grid>
            <Grid item xs={12} sm={6} md={4}><FormControlLabel control={<Switch checked={!!config.sdlExempt} onChange={(e) => setConfig({ ...config, sdlExempt: e.target.checked })} />} label="SDL exempt" /></Grid>
          </Grid>
          <Button variant="contained" sx={{ mt: 2 }} onClick={save}>Save configuration</Button>
        </CardContent>
      </Card>

      <Card variant="outlined" sx={{ mb: 2 }}>
        <CardContent>
          <Typography variant="h6" fontWeight={700} gutterBottom>PAYE tax rules</Typography>
          {taxRules.length === 0 ? <Typography color="text.secondary">No tax rules. Run the payroll seed to load Tanzania PAYE bands.</Typography>
            : taxRules.map((tr) => (
              <Box key={tr.id} sx={{ mb: 2 }}>
                <Stack direction="row" spacing={1} alignItems="center"><Typography fontWeight={600}>{tr.name}</Typography>{!tr.companyId && <Chip size="small" label="Global template" />}<Typography variant="caption" color="text.secondary">from {new Date(tr.effectiveFrom).toLocaleDateString()}</Typography></Stack>
                <Table size="small" sx={{ mt: 1 }}>
                  <TableHead><TableRow><TableCell>From</TableCell><TableCell>To</TableCell><TableCell align="right">Rate %</TableCell><TableCell align="right">Base tax</TableCell></TableRow></TableHead>
                  <TableBody>
                    {(tr.bands || []).map((b) => (
                      <TableRow key={b.id}><TableCell>{money(b.lowerBound)}</TableCell><TableCell>{b.upperBound ? money(b.upperBound) : '∞'}</TableCell><TableCell align="right">{Number(b.rate)}</TableCell><TableCell align="right">{money(b.baseTax)}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            ))}
        </CardContent>
      </Card>

      <Card variant="outlined">
        <CardContent>
          <Typography variant="h6" fontWeight={700} gutterBottom>Salary components</Typography>
          {components.length === 0 ? <Typography color="text.secondary">No components configured.</Typography>
            : (
              <Table size="small">
                <TableHead><TableRow><TableCell>Code</TableCell><TableCell>Name</TableCell><TableCell>Type</TableCell><TableCell>Taxable</TableCell><TableCell>Pensionable</TableCell></TableRow></TableHead>
                <TableBody>
                  {components.map((c) => (
                    <TableRow key={c.id}><TableCell>{c.code}</TableCell><TableCell>{c.name}</TableCell><TableCell>{c.type}</TableCell><TableCell>{c.isTaxable ? 'Yes' : 'No'}</TableCell><TableCell>{c.isPensionable ? 'Yes' : 'No'}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
        </CardContent>
      </Card>
    </Box>
  );
}

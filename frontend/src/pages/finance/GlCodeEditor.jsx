import { useState } from 'react';
import { Alert, Box, Button, Card, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import WarnIcon from '@mui/icons-material/ErrorOutlineRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import SaveIcon from '@mui/icons-material/SaveOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { errorText } from './_ui.jsx';
import { CountPills, ModernTable, actionButtonSx, cardSx, pageFieldSx } from './modernUi.jsx';

export default function GlCodeEditor({ gl, canEdit, missing = [], onlyMissing, setOnlyMissing, onSaved }) {
  const { toast } = useToast();
  const [edits, setEdits] = useState({});
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  const codes = (gl.data || []).map((code) => ({ ...code, ...edits[code.key] }));
  const mappings = codes.filter((code, index) => code.glCode !== gl.data[index].glCode || code.glName !== gl.data[index].glName);
  const dirty = mappings.length > 0;
  const needle = q.trim().toLowerCase();
  const needsCode = (code) => !String(code.glCode || '').trim();
  const unmappedCodes = codes.filter(needsCode).length;
  const shownCodes = codes.filter((code) => (!onlyMissing || needsCode(code) || missing.includes(code.key))
    && (!needle || [code.label, code.key, code.glCode, code.glName].join(' ').toLowerCase().includes(needle)));
  const setCode = (key, patch) => setEdits((current) => ({ ...current, [key]: { ...current[key], ...patch } }));

  const saveCodes = async () => {
    setSaving(true);
    try {
      await api.put('/finance/gl-mappings', { mappings }, { _silent: true });
      toast.success('GL codes saved');
      const saved = await gl.refresh();
      if (saved) setEdits({});
      onSaved?.();
    } catch (error) {
      toast.error(errorText(error, 'Could not save GL codes'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card sx={{ ...cardSx, p: 2.25 }}>
      {gl.error && <Alert severity="error" sx={{ mb: 2 }}>{gl.error}</Alert>}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Box sx={{ flex: 1 }}>
          <CountPills
            items={[['all', 'All postings', 'primary', codes.length], ['missing', 'Needs a code', 'warning', Math.max(unmappedCodes, missing.length)]]}
            value={onlyMissing ? 'missing' : 'all'}
            onChange={(v) => setOnlyMissing(v === 'missing')}
          />
        </Box>
        <TextField
          size="small" placeholder="Search postings or codes" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...pageFieldSx, minWidth: 230 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
        />
        {canEdit && <Button variant="contained" startIcon={<SaveIcon />} onClick={saveCodes} disabled={saving || !dirty} sx={actionButtonSx}>{saving ? 'Saving…' : 'Save GL codes'}</Button>}
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>Each kind of FleetOps posting goes to one account in your chart of accounts. Use the codes exactly as they appear in your accounting system.</Typography>
      <ModernTable
        rowKey="key"
        rows={shownCodes}
        loading={gl.loading}
        noun="postings"
        defaultPageSize={25}
        empty={onlyMissing ? 'Every posting has a GL code.' : 'No postings.'}
        columns={[
          {
            key: 'label',
            label: 'FleetOps posting',
            render: (c) => {
              const need = !String(c.glCode || '').trim() || missing.includes(c.key);
              return (
                <Stack direction="row" spacing={1} alignItems="center">
                  {need ? <WarnIcon sx={{ fontSize: 18, color: 'warning.main' }} /> : <CheckIcon sx={{ fontSize: 18, color: 'success.main' }} />}
                  <Box sx={{ minWidth: 0 }}>
                    <Typography fontSize="inherit" fontWeight={700} noWrap sx={{ maxWidth: 300 }} title={c.label}>{c.label}</Typography>
                    <Typography variant="caption" color="text.secondary">{c.key}</Typography>
                  </Box>
                </Stack>
              );
            },
          },
          { key: 'glCode', label: 'GL code', render: (c) => <TextField size="small" placeholder="Code" value={c.glCode || ''} disabled={!canEdit || saving} onChange={(e) => setCode(c.key, { glCode: e.target.value })} inputProps={{ 'aria-label': `GL code for ${c.label}` }} sx={{ ...pageFieldSx, width: 120, '& input': { fontFamily: 'ui-monospace, monospace', fontWeight: 700 } }} /> },
          { key: 'glName', label: 'Account name', render: (c) => <TextField size="small" placeholder="Account name" value={c.glName || ''} disabled={!canEdit || saving} onChange={(e) => setCode(c.key, { glName: e.target.value })} sx={{ ...pageFieldSx, minWidth: 220 }} /> },
        ]}
      />
      {dirty && canEdit && (
        <Card sx={{ ...cardSx, position: 'sticky', bottom: 16, mt: 2, p: 1.5, px: 2.25, zIndex: 5, boxShadow: '0 8px 28px rgba(16,24,40,.18)' }}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'warning.main' }} />
            <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>GL codes changed</Typography>
            <Button disabled={saving} onClick={() => setEdits({})} sx={{ textTransform: 'none', fontWeight: 700 }}>Discard</Button>
            <Button variant="contained" startIcon={<SaveIcon />} onClick={saveCodes} disabled={saving} sx={{ ...actionButtonSx, height: 36 }}>{saving ? 'Saving…' : 'Save GL codes'}</Button>
          </Stack>
        </Card>
      )}
    </Card>
  );
}

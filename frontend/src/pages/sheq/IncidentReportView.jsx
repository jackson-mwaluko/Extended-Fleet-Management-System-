/*
 * An issued SHEQ incident report, for the people it was shared with: what
 * happened and the next steps, with the PDF and Word downloads.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Divider, Stack, Typography } from '@mui/material';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { ShareIncidentReport, downloadIncidentReport } from '../../components/sheq/IncidentReportDialog.jsx';
import SendForSignature from '../../components/docCentre/SendForSignature.jsx';

const pretty = (s) => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : '—');

function Text({ text }) {
  return String(text || '').split('\n').filter((l) => l.trim()).map((line, i) => {
    const bullet = line.match(/^\s*[-•*]\s+(.*)$/);
    return bullet
      ? <Typography key={i} component="li" variant="body2" sx={{ ml: 2.5 }}>{bullet[1]}</Typography>
      : <Typography key={i} variant="body2" sx={{ mb: 1 }}>{line}</Typography>;
  });
}

export default function IncidentReportView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [ir, setIr] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get(`/sheq/incident-reports/${id}`, { _silent: true }).then((r) => setIr(r.data.data)).catch((e) => setError(e.response?.data?.message || 'This report could not be opened'));
  }, [id]);
  if (error) return <Alert severity="warning">{error}</Alert>;
  if (!ir) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  return (
    <Stack spacing={2} sx={{ maxWidth: 960 }}>
      <Box>
        <Typography variant="overline" color="text.secondary" fontWeight={800}>Incident report {ir.number} · case {ir.caseNumber}</Typography>
        <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>{ir.title}</Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
          <Chip size="small" color={['CRITICAL', 'MAJOR'].includes(ir.severity) ? 'error' : 'default'} label={pretty(ir.severity)} />
          {ir.eventAt && <Chip size="small" variant="outlined" label={new Date(ir.eventAt).toLocaleString()} />}
          {ir.location && <Chip size="small" variant="outlined" label={ir.location} />}
          <Chip size="small" variant="outlined" label={`Issued ${new Date(ir.createdAt).toLocaleDateString()}${ir.generatedBy ? ` by ${ir.generatedBy}` : ''}`} />
        </Stack>
      </Box>
      <Stack direction="row" spacing={1}>
        <Button variant="contained" disableElevation startIcon={<PictureAsPdfIcon />} onClick={() => downloadIncidentReport(ir, 'pdf', toast)} sx={{ textTransform: 'none', fontWeight: 800 }}>Download PDF</Button>
        <Button variant="outlined" startIcon={<DescriptionIcon />} onClick={() => downloadIncidentReport(ir, 'docx', toast)} sx={{ textTransform: 'none', fontWeight: 800 }}>Download Word</Button>
        <SendForSignature source="INCIDENT_REPORT" id={ir.id} />
        {ir.canShare && <Button onClick={() => navigate(`/sheq/cases/${ir.reportId}`)} sx={{ textTransform: 'none' }}>Open the case</Button>}
      </Stack>
      <Card variant="outlined"><CardContent>
        <Typography fontWeight={800} gutterBottom>What happened</Typography>
        <Text text={ir.summary || 'No summary written.'} />
        <Divider sx={{ my: 2 }} />
        <Typography fontWeight={800} gutterBottom>Next steps</Typography>
        <Text text={ir.nextSteps || 'Not set.'} />
        {ir.additionalInfo && <><Divider sx={{ my: 2 }} /><Typography fontWeight={800} gutterBottom>Additional information</Typography><Text text={ir.additionalInfo} /></>}
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2 }}>The PDF and Word files include the full details, the actions, the timeline and {ir.photoCount} photos.</Typography>
      </CardContent></Card>
      {ir.canShare && <Card variant="outlined"><CardContent><Typography fontWeight={800} gutterBottom>Share</Typography><ShareIncidentReport ir={ir} reportId={ir.reportId} onShared={setIr} /></CardContent></Card>}
    </Stack>
  );
}

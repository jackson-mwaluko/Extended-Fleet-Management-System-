/*
 * Public check of a signed document (the QR code on its certificate page).
 * Shows who signed it and when (hidden for confidential documents), and lets
 * anyone check that a PDF they hold is exactly the signed copy.
 */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Divider, Stack, Typography } from '@mui/material';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import CancelIcon from '@mui/icons-material/HighlightOff';
import { api } from '../../api/client.js';

const ACTION = { SIGN: 'Signed', STAMP: 'Stamped', SIGN_AND_STAMP: 'Signed and stamped' };
const when = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export default function VerifyDocument() {
  const { code } = useParams();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [check, setCheck] = useState(null); // { busy } | { matches } | { error }

  useEffect(() => {
    api.get(`/public/doc-verify/${encodeURIComponent(code)}`, { _silent: true })
      .then((r) => setInfo(r.data.data)).catch((e) => setError(e.response?.data?.message || 'This document could not be checked.'));
  }, [code]);

  const checkFile = async (file) => {
    if (!file) return;
    setCheck({ busy: true });
    const body = new FormData(); body.append('file', file);
    try {
      const r = await api.post(`/public/doc-verify/${encodeURIComponent(code)}/check`, body, { _silent: true, timeout: 120000 });
      setCheck({ matches: r.data.data.matches, name: file.name });
    } catch (e) { setCheck({ error: e.response?.data?.message || 'The file could not be checked.' }); }
  };

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#f4f6fb', py: { xs: 3, sm: 6 }, px: 2 }}>
      <Card sx={{ maxWidth: 640, mx: 'auto', borderRadius: 4, boxShadow: '0 8px 30px rgba(15,23,42,.08)' }}>
        <CardContent sx={{ p: { xs: 2.5, sm: 4 } }}>
          <Typography variant="overline" color="text.secondary" fontWeight={800}>FleetOps document check</Typography>
          {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
          {!info && !error && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
          {info && (
            <>
              <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 1 }}>
                <VerifiedIcon sx={{ fontSize: 40, color: info.valid ? 'success.main' : 'warning.main' }} />
                <Box>
                  <Typography sx={{ fontSize: 22, fontWeight: 900 }}>{info.valid ? 'Genuine signed document' : 'Not completed'}</Typography>
                  <Typography color="text.secondary">{info.number}{info.company ? ` · ${info.company}` : ''}</Typography>
                </Box>
              </Stack>
              {info.title && <Typography sx={{ mt: 2, fontWeight: 800, fontSize: 18 }}>{info.title}</Typography>}
              {info.confidential && <Alert severity="info" sx={{ mt: 2 }}>This document is confidential, so its title and signers are not shown here.</Alert>}
              {info.valid && <Typography sx={{ mt: 1 }} color="text.secondary">Completed {when(info.completedAt)}</Typography>}
              {info.disposedAt && <Alert severity="info" sx={{ mt: 2 }}>The company's own copy was disposed of on {when(info.disposedAt)} under its retention rules. The record of it, and the check below, remain.</Alert>}

              {Array.isArray(info.signatures) && (
                <>
                  <Divider sx={{ my: 2.5 }} />
                  <Typography fontWeight={900} gutterBottom>Signatures and stamps</Typography>
                  <Stack spacing={1.25}>
                    {info.signatures.map((s, i) => (
                      <Box key={i}>
                        <Typography fontWeight={700}>{s.name}{s.designation ? `, ${s.designation}` : ''}</Typography>
                        <Typography variant="body2" color="text.secondary">{ACTION[s.action] || 'Signed'} · {when(s.at)}</Typography>
                      </Box>
                    ))}
                  </Stack>
                </>
              )}
              {typeof info.signatures === 'number' && <Typography sx={{ mt: 2 }}>{info.signatures} signature{info.signatures === 1 ? '' : 's'} and stamps on record.</Typography>}

              {info.valid && (
                <>
                  <Divider sx={{ my: 2.5 }} />
                  <Typography fontWeight={900}>Is my copy the original?</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>Choose the PDF you received. It is compared with the signed copy; any change, even one character, shows up.</Typography>
                  <Button component="label" variant="outlined" startIcon={check?.busy ? <CircularProgress size={16} /> : <UploadIcon />} disabled={!!check?.busy} sx={{ textTransform: 'none' }}>
                    Check a PDF<input hidden type="file" accept="application/pdf,.pdf" onChange={(e) => checkFile(e.target.files?.[0])} />
                  </Button>
                  {check?.matches === true && <Alert icon={<CheckIcon />} severity="success" sx={{ mt: 2 }}>{check.name} is exactly the signed copy.</Alert>}
                  {check?.matches === false && <Alert icon={<CancelIcon />} severity="error" sx={{ mt: 2 }}>{check.name} is not the signed copy. It has been changed, or it is a different document.</Alert>}
                  {check?.error && <Alert severity="error" sx={{ mt: 2 }}>{check.error}</Alert>}
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2, wordBreak: 'break-all' }}>Fingerprint (SHA-256): {info.finalHash}</Typography>
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}

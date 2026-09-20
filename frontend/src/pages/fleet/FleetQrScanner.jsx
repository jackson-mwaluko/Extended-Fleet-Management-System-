import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Chip, Divider, Stack, TextField, Typography,
} from '@mui/material';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScannerOutlined';
import CameraAltIcon from '@mui/icons-material/CameraAltOutlined';
import StopCircleIcon from '@mui/icons-material/StopCircleOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import { pageSx, PageHero } from './_ui.jsx';

export function extractFleetQrToken(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw, window.location.origin);
    const match = url.pathname.match(/\/fleet\/qr(?:-details)?\/([^/?#]+)/i);
    if (match) return decodeURIComponent(match[1]);
  } catch { /* raw token fallback */ }
  const pathMatch = raw.match(/\/fleet\/qr(?:-details)?\/([^/?#]+)/i);
  return decodeURIComponent(pathMatch?.[1] || raw);
}

export default function FleetQrScanner() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const roadPatrolMode = searchParams.get('mode') === 'roadpatrol';
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const frameRef = useRef(null);
  const detectorRef = useRef(null);
  const [value, setValue] = useState('');
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [lastToken, setLastToken] = useState('');

  const stop = () => {
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    streamRef.current?.getTracks?.().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setScanning(false);
  };

  useEffect(() => stop, []);

  const openToken = (raw, mode = 'private') => {
    const token = extractFleetQrToken(raw);
    if (!token) { setError('Paste a QR URL or token first.'); return; }
    stop();
    setLastToken(token);
    if (roadPatrolMode) {
      navigate(`/fleet/roadpatrol?token=${encodeURIComponent(token)}`);
      return;
    }
    navigate(mode === 'public' ? `/fleet/qr/${encodeURIComponent(token)}` : `/fleet/qr-details/${encodeURIComponent(token)}`);
  };

  const scanFrame = async () => {
    if (!videoRef.current || !detectorRef.current || videoRef.current.readyState < 2) {
      frameRef.current = requestAnimationFrame(scanFrame);
      return;
    }
    try {
      const codes = await detectorRef.current.detect(videoRef.current);
      const rawValue = codes?.[0]?.rawValue;
      if (rawValue) {
        const token = extractFleetQrToken(rawValue);
        if (token && token !== lastToken) {
          setValue(rawValue);
          openToken(rawValue, 'private');
          return;
        }
      }
    } catch { /* keep scanning */ }
    frameRef.current = requestAnimationFrame(scanFrame);
  };

  const start = async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access is not supported by this browser. Paste the QR URL or token below.');
      return;
    }
    if (!('BarcodeDetector' in window)) {
      setError('This browser does not support built-in QR scanning. Use your phone camera or paste the QR URL/token below.');
      return;
    }
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats?.();
      if (formats && !formats.includes('qr_code')) throw new Error('QR format is not supported');
      detectorRef.current = new window.BarcodeDetector({ formats: ['qr_code'] });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      setScanning(true);
      frameRef.current = requestAnimationFrame(scanFrame);
    } catch (e) {
      stop();
      setError(e?.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow camera access or paste the QR URL/token.'
        : 'The camera could not start. Use your phone camera or paste the QR URL/token.');
    }
  };

  return (
    <Box sx={pageSx}>
      <PageHero title={roadPatrolMode ? 'Road Patrol QR Scanner' : 'Fleet QR Scanner'} subtitle={roadPatrolMode ? 'Scan a vehicle QR and continue directly to the roadside inspection.' : 'Scan a truck or trailer QR code, then open the authorised operational record.'} />
      <Stack spacing={2} sx={{ maxWidth: 760 }}>
        {error && <Alert severity="warning">{error}</Alert>}
        <Card>
          <CardContent>
            <Stack spacing={2}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Stack direction="row" spacing={1} alignItems="center">
                  <QrCodeScannerIcon color="primary" />
                  <Typography fontWeight={800}>Camera scanner</Typography>
                </Stack>
                <Chip size="small" color={scanning ? 'success' : 'default'} label={scanning ? 'Camera active' : 'Camera off'} />
              </Stack>
              <Box sx={{ bgcolor: '#0f172a', borderRadius: 2, overflow: 'hidden', minHeight: 280, display: 'grid', placeItems: 'center' }}>
                <video ref={videoRef} muted playsInline style={{ width: '100%', maxHeight: 440, objectFit: 'cover', display: scanning ? 'block' : 'none' }} />
                {!scanning && <Typography color="grey.400">Start the camera and point it at the Fleet QR code.</Typography>}
              </Box>
              <Stack direction="row" spacing={1}>
                {!scanning
                  ? <Button variant="contained" startIcon={<CameraAltIcon />} onClick={start}>Start camera</Button>
                  : <Button variant="outlined" color="error" startIcon={<StopCircleIcon />} onClick={stop}>Stop camera</Button>}
              </Stack>
            </Stack>
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            <Typography fontWeight={800}>Paste QR URL or token</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Useful on desktop browsers or when camera scanning is unavailable.
            </Typography>
            <TextField fullWidth label="QR URL or token" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://your-fleetops.com/fleet/qr/..." />
            <Divider sx={{ my: 2 }} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <Button variant="contained" startIcon={<OpenInNewIcon />} onClick={() => openToken(value, 'private')}>{roadPatrolMode ? 'Continue to inspection' : 'Open operational details'}</Button>
              {!roadPatrolMode && <Button variant="outlined" onClick={() => openToken(value, 'public')}>Open public verification</Button>}
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </Box>
  );
}

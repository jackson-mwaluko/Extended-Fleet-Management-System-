/*
 * The bottom of the sidebar: "FleetOps for Android" — download the app, or
 * scan the QR with a phone. Reads /api/public/app/android (version, size, when
 * it was built); hidden when no app has been built yet. Can be folded into a
 * slim row (remembered on this device). In the narrow sidebar: one icon.
 */
import { useEffect, useState } from 'react';
import { Box, Button, DialogContent, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { Dialog } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AndroidIcon from '@mui/icons-material/Android';
import DownloadIcon from '@mui/icons-material/DownloadRounded';
import QrCodeIcon from '@mui/icons-material/QrCode2Rounded';
import ExpandLessIcon from '@mui/icons-material/ExpandLessRounded';
import ExpandMoreIcon from '@mui/icons-material/ExpandMoreRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import FleetOpsMark from '../common/FleetOpsMark.jsx';
import BrandQr from '../common/BrandQr.jsx';
import { useTheme } from '@mui/material/styles';
import { api, baseURL } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { qrColours, showsAppCard, useQrAndApp } from '../../utils/qrAndApp.js';

const FOLD_KEY = 'fleetops.sidebar.appCardFolded';
const mb = (b) => (b ? `${Math.round(b / 1048576)} MB` : '');
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '');

/** The full address a phone can open (the API may sit on this site or elsewhere). Exported for the tests. */
export function apkUrl(base = baseURL, origin = typeof window !== 'undefined' ? window.location.origin : '') {
  const api = /^https?:\/\//i.test(base) ? base.replace(/\/$/, '') : `${origin}${base.startsWith('/') ? '' : '/'}${base.replace(/\/$/, '')}`;
  return `${api}/public/app/android/apk`;
}

export default function GetMobileApp({ collapsed = false }) {
  const theme = useTheme();
  const auth = useAuth();
  const settings = useQrAndApp();
  const c = qrColours(settings.appQr, theme);
  const [info, setInfo] = useState(null);
  const [folded, setFolded] = useState(() => { try { return localStorage.getItem(FOLD_KEY) === '1'; } catch { return false; } });
  const [qrOpen, setQrOpen] = useState(false);
  const url = apkUrl();

  useEffect(() => {
    let alive = true;
    api.get('/public/app/android', { _silent: true }).then((r) => { if (alive) setInfo(r.data?.data || null); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const fold = (v) => { setFolded(v); try { localStorage.setItem(FOLD_KEY, v ? '1' : '0'); } catch { /* private window */ } };
  // Off, or not for this person's role, as the admin set it in Settings.
  if (!info?.available || !showsAppCard(settings, auth?.user?.role)) return null;
  const meta = [info.version && `v${info.version}`, mb(info.sizeBytes), info.builtAt && `updated ${day(info.builtAt)}`].filter(Boolean).join(' · ');

  const qrDialog = (
    <Dialog open={qrOpen} onClose={() => setQrOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '26px', overflow: 'hidden' } }}>
      <Box sx={{ position: 'relative', overflow: 'hidden', px: 3, pt: 2.5, pb: 2.5, color: '#fff', textAlign: 'center', background: `linear-gradient(140deg, ${c.a} 0%, ${c.b} 100%)` }}>
        <Box sx={{ position: 'absolute', left: -40, top: -50, width: 150, height: 150, borderRadius: '50%', bgcolor: 'rgba(255,255,255,.08)' }} />
        <Box sx={{ position: 'absolute', right: -30, bottom: -60, width: 160, height: 160, borderRadius: '50%', bgcolor: 'rgba(255,255,255,.06)' }} />
        <IconButton aria-label="Close" onClick={() => setQrOpen(false)} sx={{ position: 'absolute', zIndex: 2, right: 10, top: 10, color: '#fff', bgcolor: 'rgba(255,255,255,.12)', '&:hover': { bgcolor: 'rgba(255,255,255,.22)' } }}><CloseIcon fontSize="small" /></IconButton>
        <Stack direction="row" spacing={1} alignItems="center" justifyContent="center" sx={{ position: 'relative' }}>
          <Box sx={{ p: '3px', borderRadius: '12px', bgcolor: '#fff', display: 'flex' }}><FleetOpsMark size={32} /></Box>
          <Typography sx={{ fontSize: 20, fontWeight: 900, letterSpacing: '-0.02em' }}>FleetOps</Typography>
        </Stack>
        <Stack direction="row" spacing={0.6} alignItems="center" justifyContent="center" sx={{ position: 'relative', mt: 0.75, opacity: 0.9 }}>
          <AndroidIcon sx={{ fontSize: 16 }} /><Typography sx={{ fontSize: 13, fontWeight: 700 }}>Mobile app for Android</Typography>
        </Stack>
      </Box>
      <DialogContent sx={{ pt: '24px !important', px: 3, pb: 3, textAlign: 'center' }}>
        {/* The QR, in a soft framed card */}
        <Box sx={{ display: 'inline-block', p: 1.5, borderRadius: '26px', position: 'relative',
          background: `linear-gradient(140deg, ${alpha(c.a, 0.16)}, ${alpha(c.b, 0.06)})` }}>
          <Box sx={{ p: 1.5, borderRadius: '20px', bgcolor: '#fff', boxShadow: (t) => `0 18px 36px -24px ${alpha(t.palette.primary.dark, 0.7)}` }}>
            <BrandQr value={url} size={220} label="QR code to download the FleetOps app" colours={c} />
          </Box>
        </Box>
        <Typography sx={{ fontSize: 15, fontWeight: 900, mt: 2 }}>Scan to download</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{meta}</Typography>
        <Stack spacing={0.9} sx={{ mt: 2, textAlign: 'left' }}>
          {['Open the camera on your Android phone and point it at the code.', 'Tap the link to download FleetOps.', 'Open the file; allow installing from this source if Android asks.'].map((t, i) => (
            <Stack key={t} direction="row" spacing={1.25} alignItems="flex-start">
              <Box sx={{ width: 22, height: 22, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 900, color: 'primary.main', bgcolor: (th) => alpha(th.palette.primary.main, 0.1) }}>{i + 1}</Box>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', lineHeight: 1.5 }}>{t}</Typography>
            </Stack>
          ))}
        </Stack>
        <Button fullWidth variant="contained" disableElevation startIcon={<DownloadIcon />} href={url}
          sx={{ mt: 2.25, borderRadius: '13px', py: 1.1, textTransform: 'none', fontWeight: 850, background: `linear-gradient(135deg, ${c.a}, ${c.b})` }}>Download on this computer</Button>
      </DialogContent>
    </Dialog>
  );

  if (collapsed) {
    return (
      <Box sx={{ flexShrink: 0, display: 'flex', justifyContent: 'center', py: 1.25, borderTop: '1px solid', borderColor: 'divider' }}>
        <Tooltip title={`Get the Android app${meta ? ` · ${meta}` : ''}`} placement="right">
          <IconButton aria-label="Get the Android app" onClick={() => setQrOpen(true)}
            sx={{ width: 42, height: 42, borderRadius: '13px', color: '#fff', background: `linear-gradient(135deg, ${c.a}, ${c.b})`, boxShadow: (t) => `0 10px 20px -12px ${t.palette.primary.main}` }}>
            <FleetOpsMark size={30} />
          </IconButton>
        </Tooltip>
        {qrDialog}
      </Box>
    );
  }

  return (
    <Box sx={{ flexShrink: 0, px: 1.25, pt: 1, pb: 1.25, borderTop: '1px solid', borderColor: 'divider' }}>
      {folded ? (
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ pl: 0.75, pr: 0.5, py: 0.6, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.18), bgcolor: (t) => alpha(t.palette.primary.main, 0.06) }}>
          <FleetOpsMark size={28} />
          <Typography sx={{ fontSize: 12.5, fontWeight: 800, flex: 1 }} noWrap>FleetOps for Android</Typography>
          <Tooltip title="Scan with your phone"><IconButton size="small" aria-label="Show the QR code" onClick={() => setQrOpen(true)} sx={{ color: 'primary.main' }}><QrCodeIcon fontSize="small" /></IconButton></Tooltip>
          <Tooltip title="Download"><IconButton size="small" component="a" href={url} aria-label="Download the Android app" sx={{ color: 'primary.main' }}><DownloadIcon fontSize="small" /></IconButton></Tooltip>
          <Tooltip title="Show"><IconButton size="small" aria-label="Show the app card" onClick={() => fold(false)}><ExpandLessIcon fontSize="small" /></IconButton></Tooltip>
        </Stack>
      ) : (
        <Box sx={{ position: 'relative', overflow: 'hidden', p: 1.75, borderRadius: '18px', color: '#fff',
          background: `linear-gradient(140deg, ${c.a} 0%, ${c.b} 100%)`, boxShadow: (t) => `0 16px 30px -20px ${t.palette.primary.main}` }}>
          {/* soft shapes and a phone outline */}
          <Box sx={{ position: 'absolute', right: -30, top: -40, width: 120, height: 120, borderRadius: '50%', bgcolor: 'rgba(255,255,255,.10)' }} />
          <Box sx={{ position: 'absolute', right: 14, bottom: -16, width: 46, height: 78, borderRadius: '10px', border: '2.5px solid rgba(255,255,255,.35)', transform: 'rotate(12deg)' }}>
            <Box sx={{ width: 14, height: 3, borderRadius: 2, bgcolor: 'rgba(255,255,255,.4)', mx: 'auto', mt: 0.75 }} />
          </Box>
          <IconButton size="small" aria-label="Fold the app card" onClick={() => fold(true)} sx={{ position: 'absolute', zIndex: 2, right: 4, top: 4, color: 'rgba(255,255,255,.8)', '&:hover': { bgcolor: 'rgba(255,255,255,.14)' } }}><ExpandMoreIcon fontSize="small" /></IconButton>
          <Stack direction="row" spacing={1.1} alignItems="center" sx={{ position: 'relative' }}>
            <Box sx={{ p: '2px', borderRadius: '12px', bgcolor: '#fff', display: 'flex' }}><FleetOpsMark size={34} /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 900, lineHeight: 1.2 }}>FleetOps mobile</Typography>
              <Typography sx={{ fontSize: 11.5, opacity: 0.85 }} noWrap>{meta || 'Android app'}</Typography>
            </Box>
          </Stack>
          <Typography sx={{ position: 'relative', fontSize: 12, opacity: 0.9, mt: 1.1, pr: 5, lineHeight: 1.4 }}>Trips, drivers, documents and requests in your pocket.</Typography>
          <Stack direction="row" spacing={0.75} sx={{ position: 'relative', mt: 1.4 }}>
            <Button size="small" component="a" href={url} startIcon={<DownloadIcon />} disableElevation
              sx={{ flex: 1, borderRadius: '10px', textTransform: 'none', fontWeight: 850, color: 'primary.main', bgcolor: '#fff', '&:hover': { bgcolor: 'rgba(255,255,255,.92)' } }}>Download APK</Button>
            <Tooltip title="Scan with your phone">
              <IconButton size="small" aria-label="Show the QR code" onClick={() => setQrOpen(true)} sx={{ borderRadius: '10px', color: '#fff', bgcolor: 'rgba(255,255,255,.16)', border: '1px solid rgba(255,255,255,.28)', '&:hover': { bgcolor: 'rgba(255,255,255,.26)' } }}><QrCodeIcon fontSize="small" /></IconButton>
            </Tooltip>
          </Stack>
        </Box>
      )}
      {qrDialog}
    </Box>
  );
}

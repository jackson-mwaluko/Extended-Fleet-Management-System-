/*
 * The permanent QR label of a truck or trailer: shown, saved as PNG, printed.
 *
 * Drawn on a canvas (so Save PNG and Print give exactly what is shown): a
 * FleetOps header (with the company's logo as a small badge), a branded QR —
 * round dots in the brand colours, rounded corner markers, the FleetOps truck
 * mark in the centre (error correction H keeps it scannable) — and the
 * registration as a plate at the bottom.
 */
import { useEffect, useRef, useState } from 'react';
import { DialogContent, Button, Box, Typography, Stack, CircularProgress, IconButton } from '@mui/material';
import { Dialog } from '../common/ModernDialog.jsx';
import { alpha, useTheme } from '@mui/material/styles';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import CloseIcon from '@mui/icons-material/CloseRounded';
import FleetOpsMark, { FLEETOPS_ICON } from '../common/FleetOpsMark.jsx';
import QrCodeIcon from '@mui/icons-material/QrCodeScannerRounded';
import VerifiedIcon from '@mui/icons-material/VerifiedRounded';
import QRCode from 'qrcode';
import { qrColours, useQrAndApp } from '../../utils/qrAndApp.js';

// The FleetOps truck mark (Material "local shipping", 24×24).
const TRUCK_PATH = 'M20 8h-3V4H3c-1.1 0-2 .9-2 2v11h2c0 1.66 1.34 3 3 3s3-1.34 3-3h6c0 1.66 1.34 3 3 3s3-1.34 3-3h2v-5l-3-4zM6 18.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm13.5-9 1.96 2.5H17V9.5h2.5zm-1.5 9c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z';

export default function FleetQrLabelDialog({ open, onClose, qr: qrProp }) {
  // Keep the last vehicle while the window fades out (the caller clears it on close).
  const last = useRef(null);
  if (qrProp) last.current = qrProp;
  const qr = qrProp || last.current || {};
  const theme = useTheme();
  const [imageUrl, setImageUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const settings = useQrAndApp();
  const colours = qrColours(settings.fleetQr, theme);
  const kind = qr?.entityType === 'TRAILER' ? 'Trailer' : 'Truck';

  useEffect(() => {
    if (!open || !qr?.publicUrl) return undefined;
    let cancelled = false;
    setBusy(true);
    buildFleetQrLabel(qr, colours)
      .then((url) => { if (!cancelled) setImageUrl(url); })
      .catch(() => { if (!cancelled) setImageUrl(''); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [open, qr, colours.a, colours.b]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = () => {
    if (!imageUrl) return;
    const a = document.createElement('a');
    a.href = imageUrl;
    a.download = `${qr.registrationNumber || 'fleet'}-qr-label.png`;
    a.click();
  };

  const print = () => {
    if (!imageUrl) return;
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`<html><head><title>Fleet QR — ${escapeHtml(qr.registrationNumber)}</title><style>
      @page{size:auto;margin:8mm}body{margin:0;display:grid;place-items:center;min-height:100vh;background:#fff}
      img{width:92mm;max-width:100%;height:auto;display:block}
    </style></head><body><img src="${imageUrl}" onload="setTimeout(()=>window.print(),250)" /></body></html>`);
    w.document.close();
  };

  const btn = { borderRadius: '12px', textTransform: 'none', fontWeight: 800 };
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
      <Box sx={{ position: 'relative', overflow: 'hidden', px: 2.75, py: 2.25, color: '#fff', background: `linear-gradient(140deg, ${colours.a}, ${colours.b})` }}>
        <Box sx={{ position: 'absolute', right: -40, top: -60, width: 170, height: 170, borderRadius: '50%', bgcolor: 'rgba(255,255,255,.08)' }} />
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', zIndex: 2, right: 10, top: 10, color: '#fff', bgcolor: 'rgba(255,255,255,.12)', '&:hover': { bgcolor: 'rgba(255,255,255,.22)' } }}><CloseIcon fontSize="small" /></IconButton>
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ position: 'relative' }}>
          <Box sx={{ p: '3px', borderRadius: '13px', bgcolor: '#fff', display: 'flex' }}><FleetOpsMark size={36} /></Box>
          <Box>
            <Typography sx={{ fontSize: 17, fontWeight: 900, lineHeight: 1.2 }}>Permanent fleet QR</Typography>
            <Typography sx={{ fontSize: 12.5, opacity: 0.88 }}>{kind} {qr?.registrationNumber}</Typography>
          </Box>
        </Stack>
      </Box>
      <DialogContent sx={{ pt: '20px !important', px: 2.5, pb: 2.5, bgcolor: (t) => (t.palette.mode === 'light' ? '#f5f6fb' : t.palette.background.default) }}>
        <Box sx={{ minHeight: 380, display: 'grid', placeItems: 'center' }}>
          {busy ? <CircularProgress /> : imageUrl
            ? <Box component="img" src={imageUrl} alt={`QR for ${qr.registrationNumber || ''}`} sx={{ width: '100%', maxWidth: 330, borderRadius: '22px', boxShadow: `0 22px 44px -24px ${alpha(colours.b, 0.65)}` }} />
            : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Could not draw the label.</Typography>}
        </Box>
        <Stack direction="row" justifyContent="center" spacing={1} sx={{ mt: 1.75 }}>
          <Stack direction="row" spacing={0.5} alignItems="center" sx={{ px: 1.1, py: 0.35, borderRadius: 99, bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>
            <QrCodeIcon sx={{ fontSize: 15, color: 'text.secondary' }} /><Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary' }}>{qr?.scanCount || 0} scans</Typography>
          </Stack>
          <Stack direction="row" spacing={0.5} alignItems="center" sx={{ px: 1.1, py: 0.35, borderRadius: 99, bgcolor: alpha('#16a34a', 0.1) }}>
            <VerifiedIcon sx={{ fontSize: 15, color: '#16a34a' }} /><Typography sx={{ fontSize: 12, fontWeight: 800, color: '#15803d' }}>Permanent code</Typography>
          </Stack>
        </Stack>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', textAlign: 'center', mt: 1.25, lineHeight: 1.5 }}>
          Anyone who scans sees safe verification details; operational details need a login.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          <Button fullWidth variant="outlined" startIcon={<OpenInNewIcon />} onClick={() => window.open(qr?.publicUrl, '_blank')} sx={btn}>Public page</Button>
          <Button fullWidth variant="outlined" startIcon={<DownloadIcon />} onClick={download} disabled={!imageUrl} sx={btn}>Save PNG</Button>
        </Stack>
        <Button fullWidth variant="contained" disableElevation startIcon={<PrintIcon />} onClick={print} disabled={!imageUrl}
          sx={{ ...btn, mt: 1, py: 1.1, background: `linear-gradient(135deg, ${colours.a}, ${colours.b})` }}>Print label</Button>
      </DialogContent>
    </Dialog>
  );
}

/** Draws the label; returns a PNG data URL. Exported for the tests. */
export async function buildFleetQrLabel(qr, { a = '#4f46e5', b = '#3730a3' } = {}) {
  const W = 820; const H = 1120;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const company = qr.company || {};
  const ink = (x0, y0, x1, y1) => { const g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, a); g.addColorStop(1, b); return g; };

  // Card
  ctx.fillStyle = '#ffffff';
  roundedRect(ctx, 0, 0, W, H, 44, true);

  // Header: FleetOps mark and name, the company badge on the right.
  ctx.fillStyle = ink(0, 0, W, 210);
  roundedRect(ctx, 0, 0, W, 210, 44, true);
  ctx.fillRect(0, 160, W, 50);
  ctx.globalAlpha = 0.09; ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(W - 70, 10, 150, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(110, 230, 110, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  const icon = await loadImage(FLEETOPS_ICON).catch(() => null);
  ctx.fillStyle = '#ffffff'; roundedRect(ctx, 44, 48, 104, 104, 28, true);
  drawMark(ctx, 48, 52, 96, a, b, icon);
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = '900 46px Inter, Arial, sans-serif';
  ctx.fillText('FleetOps', 168, 88);
  ctx.globalAlpha = 0.85; ctx.font = '700 20px Inter, Arial, sans-serif';
  ctx.fillText('SMART FLEET VERIFICATION', 170, 134);
  ctx.globalAlpha = 1;
  const badge = { x: W - 158, y: 50, w: 110, h: 100 };
  ctx.fillStyle = '#ffffff'; roundedRect(ctx, badge.x, badge.y, badge.w, badge.h, 22, true);
  await drawLogoOrInitials(ctx, company, badge, a);

  // The QR: round dots, rounded corner markers, the FleetOps mark in the middle.
  const code = QRCode.create(String(qr.publicUrl || ''), { errorCorrectionLevel: 'H' });
  const n = code.modules.size;
  const box = { x: 134, y: 268, s: 552 };
  const m = box.s / n;
  // A white margin of two dots all round (the "quiet zone" a camera needs), in a soft grey frame.
  const quiet = 2 * m;
  ctx.fillStyle = '#f0f1f8'; roundedRect(ctx, box.x - quiet - 14, box.y - quiet - 14, box.s + 2 * quiet + 28, box.s + 2 * quiet + 28, 40, true);
  ctx.fillStyle = '#ffffff'; roundedRect(ctx, box.x - quiet, box.y - quiet, box.s + 2 * quiet, box.s + 2 * quiet, 30, true);
  const hole = Math.max(5, (Math.round(n * 0.22) | 1));
  const h0 = Math.floor((n - hole) / 2);
  const finder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  ctx.fillStyle = ink(box.x, box.y, box.x + box.s, box.y + box.s);
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (!code.modules.get(r, c) || finder(r, c)) continue;
      if (r >= h0 && r < h0 + hole && c >= h0 && c < h0 + hole) continue;
      // Soft rounded squares: modern, and phone cameras read them like plain squares.
      roundedRect(ctx, box.x + c * m + m * 0.06, box.y + r * m + m * 0.06, m * 0.88, m * 0.88, m * 0.3, true);
    }
  }
  for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    const x = box.x + c * m; const y = box.y + r * m;
    ctx.strokeStyle = ink(x, y, x + 7 * m, y + 7 * m); ctx.lineWidth = m;
    roundedRect(ctx, x + m / 2, y + m / 2, 6 * m, 6 * m, 1.3 * m); ctx.stroke();
    ctx.fillStyle = ink(x, y, x + 7 * m, y + 7 * m);
    roundedRect(ctx, x + 2 * m, y + 2 * m, 3 * m, 3 * m, 0.7 * m, true);
  }
  const logo = hole * m * 0.94;
  const lx = box.x + (box.s - logo) / 2; const ly = box.y + (box.s - logo) / 2;
  ctx.shadowColor = 'rgba(15,23,42,.25)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#ffffff'; roundedRect(ctx, lx, ly, logo, logo, logo * 0.26, true);
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  drawMark(ctx, lx + logo * 0.08, ly + logo * 0.08, logo * 0.84, a, b, icon);

  // Registration plate
  const plateY = 940;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#eef0f8'; roundedRect(ctx, 60, plateY, W - 120, 120, 28, true);
  const tag = qr.entityType === 'TRAILER' ? 'TRAILER' : 'TRUCK';
  ctx.font = '800 20px Inter, Arial, sans-serif';
  const tw = ctx.measureText(tag).width + 36;
  ctx.fillStyle = ink(W / 2 - tw / 2, 0, W / 2 + tw / 2, 0); roundedRect(ctx, W / 2 - tw / 2, plateY - 20, tw, 40, 20, true);
  ctx.fillStyle = '#ffffff'; ctx.fillText(tag, W / 2, plateY);
  ctx.fillStyle = '#0f172a'; ctx.font = '900 60px Inter, Arial, sans-serif';
  ctx.fillText(String(qr.registrationNumber || '').toUpperCase(), W / 2, plateY + 62);
  ctx.fillStyle = '#64748b'; ctx.font = '600 17px Inter, Arial, sans-serif';
  ctx.fillText(clip(`${company.name ? `${company.name} · ` : ''}Scan to verify this vehicle`, 60), W / 2, H - 24);

  return canvas.toDataURL('image/png', 1);
}

/** The FleetOps icon (public/favicon.svg); if it cannot load, a brand tile with a truck. */
function drawMark(ctx, x, y, s, a, b, icon) {
  if (icon) { ctx.drawImage(icon, x, y, s, s); return; }
  const g = ctx.createLinearGradient(x, y, x + s, y + s); g.addColorStop(0, a); g.addColorStop(1, b);
  ctx.fillStyle = g;
  roundedRect(ctx, x, y, s, s, s * 0.26, true);
  if (typeof Path2D === 'undefined') return;
  ctx.save();
  const k = (s * 0.6) / 24;
  ctx.translate(x + s * 0.2, y + s * 0.2); ctx.scale(k, k);
  ctx.fillStyle = '#ffffff';
  ctx.fill(new Path2D(TRUCK_PATH));
  ctx.restore();
}

async function drawLogoOrInitials(ctx, company, box, primary) {
  if (company.logoUrl) {
    try {
      const img = await loadImage(company.logoUrl);
      const ratio = Math.min((box.w - 20) / img.width, (box.h - 20) / img.height);
      const w = img.width * ratio;
      const h = img.height * ratio;
      ctx.drawImage(img, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
      return;
    } catch { /* fall back to initials */ }
  }
  ctx.fillStyle = primary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.floor(box.h * 0.36)}px Inter, Arial, sans-serif`;
  ctx.fillText((company.shortName || company.name || 'FO').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase(), box.x + box.w / 2, box.y + box.h / 2);
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function roundedRect(ctx, x, y, w, h, r, fill = false) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (fill) ctx.fill();
}

function clip(value, max) {
  const text = String(value || '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

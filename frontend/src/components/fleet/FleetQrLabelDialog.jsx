import { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Box, Typography,
  Stack, CircularProgress, Chip,
} from '@mui/material';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import QRCode from 'qrcode';

export default function FleetQrLabelDialog({ open, onClose, qr }) {
  const [imageUrl, setImageUrl] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !qr?.publicUrl) return;
    let cancelled = false;
    setBusy(true);
    buildFleetQrLabel(qr)
      .then((url) => { if (!cancelled) setImageUrl(url); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [open, qr]);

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

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 850 }}>Permanent Fleet QR — {qr?.registrationNumber}</DialogTitle>
      <DialogContent dividers>
        <Box sx={{ minHeight: 390, display: 'grid', placeItems: 'center', bgcolor: '#eef2f7', borderRadius: 3, p: 1.5 }}>
          {busy ? <CircularProgress /> : imageUrl ? <Box component="img" src={imageUrl} alt={`QR for ${qr.registrationNumber}`} sx={{ width: '100%', maxWidth: 360, borderRadius: 2.5, boxShadow: '0 12px 32px rgba(15,23,42,.16)' }} /> : null}
        </Box>
        <Stack direction="row" justifyContent="center" spacing={1} sx={{ mt: 1.5 }}>
          <Chip size="small" label={`${qr?.scanCount || 0} scans`} />
          <Chip size="small" color="success" label="Permanent token" />
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5, textAlign: 'center' }}>
          The printed label includes the company logo and truck/trailer registration below the QR. Public scans show safe verification details; operational details require login.
        </Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2, flexWrap: 'wrap' }}>
        <Button onClick={onClose}>Close</Button>
        <Button startIcon={<OpenInNewIcon />} onClick={() => window.open(qr?.publicUrl, '_blank')}>Public page</Button>
        <Button startIcon={<DownloadIcon />} onClick={download} disabled={!imageUrl}>Save PNG</Button>
        <Button variant="contained" startIcon={<PrintIcon />} onClick={print} disabled={!imageUrl}>Print label</Button>
      </DialogActions>
    </Dialog>
  );
}

async function buildFleetQrLabel(qr) {
  const width = 820;
  const height = 1040;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const company = qr.company || {};
  const primary = company.brandPrimary || '#0f4c81';
  const secondary = company.brandSecondary || '#123b5d';
  const accent = company.brandAccent || '#f59e0b';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const gradient = ctx.createLinearGradient(0, 0, width, 190);
  gradient.addColorStop(0, primary);
  gradient.addColorStop(1, secondary);
  ctx.fillStyle = gradient;
  roundedRect(ctx, 0, 0, width, 190, 28, true);

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = '800 42px Inter, Arial, sans-serif';
  ctx.fillText(clip(company.name || 'Fleet Vehicle', 28), 42, 76);
  ctx.font = '600 22px Inter, Arial, sans-serif';
  ctx.globalAlpha = 0.88;
  ctx.fillText('SMART FLEET VERIFICATION', 42, 125);
  ctx.globalAlpha = 1;

  const logoBox = { x: width - 168, y: 28, w: 126, h: 126 };
  ctx.fillStyle = '#ffffff';
  roundedRect(ctx, logoBox.x, logoBox.y, logoBox.w, logoBox.h, 22, true);
  await drawLogoOrInitials(ctx, company, logoBox, primary);

  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, qr.publicUrl, {
    width: 640,
    margin: 2,
    errorCorrectionLevel: 'H',
    color: { dark: '#0b1728', light: '#ffffff' },
  });
  ctx.drawImage(qrCanvas, 90, 220, 640, 640);

  // White logo badge in the QR centre. High error correction keeps it scannable.
  const badge = { x: 328, y: 458, w: 164, h: 164 };
  ctx.fillStyle = '#ffffff';
  roundedRect(ctx, badge.x - 8, badge.y - 8, badge.w + 16, badge.h + 16, 22, true);
  await drawLogoOrInitials(ctx, company, badge, primary);

  ctx.fillStyle = '#f8fafc';
  roundedRect(ctx, 42, 890, width - 84, 116, 22, true);
  ctx.fillStyle = accent;
  roundedRect(ctx, 42, 890, 12, 116, 8, true);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748b';
  ctx.font = '800 20px Inter, Arial, sans-serif';
  ctx.fillText(qr.entityType === 'TRAILER' ? 'TRAILER REGISTRATION' : 'TRUCK REGISTRATION', width / 2, 925);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 52px Inter, Arial, sans-serif';
  ctx.fillText(String(qr.registrationNumber || '').toUpperCase(), width / 2, 974);

  ctx.fillStyle = '#64748b';
  ctx.font = '500 15px Inter, Arial, sans-serif';
  ctx.fillText('Scan to verify this vehicle. Login is required for protected operational information.', width / 2, 1024);

  return canvas.toDataURL('image/png', 1);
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
  roundedRect(ctx, box.x + 9, box.y + 9, box.w - 18, box.h - 18, 18, true);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.floor(box.w * 0.3)}px Inter, Arial, sans-serif`;
  ctx.fillText((company.shortName || company.name || 'MS').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase(), box.x + box.w / 2, box.y + box.h / 2);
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

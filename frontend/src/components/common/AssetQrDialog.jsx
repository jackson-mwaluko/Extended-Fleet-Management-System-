import { useEffect, useRef, useState } from 'react';
import {
  DialogContent, Button, Box, Typography, Stack, IconButton, CircularProgress,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from './ModernDialog.jsx';
import CloseIcon from '@mui/icons-material/Close';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import QRCode from 'qrcode';
import { companySvg } from '../../assets/categoryIcons.js';

/*
 * Renders a real, scannable QR code for an asset's public page, with the owning
 * company's logo in the middle and a tidy label (company name, asset name,
 * serial). Designed to be printed and stuck on the physical asset.
 *
 * The QR uses high error-correction ('H') so the centered logo doesn't stop it
 * scanning. Everything is drawn to a canvas so it can be downloaded as a PNG or
 * sent straight to the printer.
 */
export default function AssetQrDialog({ open, onClose, asset }) {
  const canvasRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [dataUrl, setDataUrl] = useState('');

  const publicUrl = asset ? `${window.location.origin}/a/${encodeURIComponent(asset.assetCode)}` : '';
  const company = asset?.company;

  useEffect(() => {
    if (!open || !asset) return;
    let cancelled = false;
    setLoading(true);

    (async () => {
      const size = 660; // px, crisp for printing
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size + 150; // room for the label strip
      const ctx = canvas.getContext('2d');

      // White background
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Draw the QR into the top square
      const qrCanvas = document.createElement('canvas');
      await QRCode.toCanvas(qrCanvas, publicUrl, {
        width: size, margin: 2, errorCorrectionLevel: 'H',
        color: { dark: '#0f1729', light: '#ffffff' },
      });
      ctx.drawImage(qrCanvas, 0, 0, size, size);

      // Center logo badge (white rounded square + logo/initials)
      const badge = size * 0.22;
      const bx = (size - badge) / 2;
      const by = (size - badge) / 2;
      ctx.fillStyle = '#ffffff';
      roundRect(ctx, bx - 6, by - 6, badge + 12, badge + 12, 14);
      ctx.fill();

      const drawInitials = () => {
        ctx.fillStyle = '#6366f1';
        roundRect(ctx, bx, by, badge, badge, 10);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${badge * 0.4}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText((company?.shortName || company?.name || 'SCG').slice(0, 3).toUpperCase(), size / 2, size / 2);
      };

      const finish = () => {
        // Label strip
        ctx.textAlign = 'center';
        ctx.fillStyle = '#0f1729';
        ctx.font = 'bold 30px Inter, sans-serif';
        ctx.fillText(clip(company?.name || 'Company asset', 34), size / 2, size + 44);
        ctx.fillStyle = '#5b6478';
        ctx.font = '24px Inter, sans-serif';
        ctx.fillText(clip(asset.name, 40), size / 2, size + 82);
        ctx.fillStyle = '#6366f1';
        ctx.font = 'bold 26px monospace';
        ctx.fillText(asset.assetCode, size / 2, size + 120);

        const url = canvas.toDataURL('image/png');
        if (!cancelled) { setDataUrl(url); setLoading(false); }
      };

      if (company?.logoUrl) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          // contain the logo inside the badge
          const r = Math.min(badge / img.width, badge / img.height);
          const w = img.width * r, h = img.height * r;
          ctx.drawImage(img, bx + (badge - w) / 2, by + (badge - h) / 2, w, h);
          finish();
        };
        img.onerror = () => { drawInitials(); finish(); };
        img.src = company.logoUrl;
      } else {
        drawInitials();
        finish();
      }
    })();

    return () => { cancelled = true; };
  }, [open, asset, publicUrl, company]);

  const download = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `qr-${asset.assetCode}.png`;
    a.click();
  };

  const print = () => {
    if (!dataUrl) return;
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`<html><head><title>QR — ${asset.assetCode}</title>
      <style>body{margin:0;display:flex;align-items:center;justify-content:center;height:100vh}img{max-width:80%;max-height:90vh}</style>
      </head><body><img src="${dataUrl}" onload="window.print();window.close()"/></body></html>`);
    w.document.close();
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        Asset QR label
        <IconButton onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Scan to open this asset's public page. Print it and stick it on the device.
        </Typography>
        <Box sx={{ display: 'grid', placeItems: 'center', minHeight: 300, bgcolor: '#fff', borderRadius: 3, border: '1px solid', borderColor: 'divider', p: 2 }}>
          {loading ? <CircularProgress /> : <Box component="img" src={dataUrl} alt="QR label" sx={{ maxWidth: '100%' }} />}
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" justifyContent="center" sx={{ mt: 1.5 }}>
          {company?.logoUrl ? (
            <Box component="img" src={company.logoUrl} alt="" sx={{ width: 18, height: 18, objectFit: 'contain' }} />
          ) : (
            <Box sx={{ width: 18, height: 18, color: 'primary.main' }} dangerouslySetInnerHTML={{ __html: companySvg() }} />
          )}
          <Typography variant="caption" color="text.secondary">
            Owned by <b>{company?.name || 'Unassigned'}</b>
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button startIcon={<DownloadIcon />} onClick={download} disabled={loading}>Download PNG</Button>
        <Button variant="contained" startIcon={<PrintIcon />} onClick={print} disabled={loading}>Print</Button>
      </DialogActions>
    </Dialog>
  );
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function clip(s, n) { return s && s.length > n ? `${s.slice(0, n - 1)}…` : (s || ''); }

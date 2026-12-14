import { useState } from 'react';
import {
  DialogContent, Button, Box, Typography, Stack, LinearProgress, ToggleButton, ToggleButtonGroup, Alert,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from './ModernDialog.jsx';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import QRCode from 'qrcode';

/*
 * Generates a printable sheet of branded QR labels for many assets at once —
 * the practical way to tag a whole batch of devices. Each label carries the
 * asset's QR (linking to its public page), the owning company's logo/initials,
 * the company name, asset name and serial.
 *
 * Rendered into a popup window as plain HTML so the browser's own print dialog
 * handles paper size, margins and page breaks.
 */

const PER_ROW = { 2: 2, 3: 3, 4: 4 };

export default function BulkQrDialog({ open, onClose, assets = [] }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [cols, setCols] = useState(3);

  const generate = async () => {
    if (!assets.length) return;
    setBusy(true);
    setProgress(0);

    const labels = [];
    for (let i = 0; i < assets.length; i += 1) {
      const a = assets[i];
      const url = `${window.location.origin}/a/${encodeURIComponent(a.assetCode)}`;
      // eslint-disable-next-line no-await-in-loop
      const qr = await QRCode.toDataURL(url, { width: 420, margin: 1, errorCorrectionLevel: 'H', color: { dark: '#0f1729', light: '#ffffff' } });
      labels.push({
        qr,
        name: a.name || '',
        serial: a.assetCode,
        realSerial: a.serialNumber || '',
        company: a.company?.name || '',
        logo: a.company?.logoUrl || '',
        initials: (a.company?.shortName || a.company?.name || 'MS').slice(0, 3).toUpperCase(),
      });
      setProgress(Math.round(((i + 1) / assets.length) * 100));
    }

    const cardW = `${100 / cols}%`;
    const html = `
<!doctype html><html><head><meta charset="utf-8"/>
<title>Asset QR labels (${labels.length})</title>
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Inter, system-ui, sans-serif; margin: 0; }
  .sheet { display: flex; flex-wrap: wrap; }
  .label {
    width: ${cardW}; padding: 6px;
    break-inside: avoid; page-break-inside: avoid;
  }
  .inner { border: 1px dashed #b9c0d4; border-radius: 10px; padding: 10px; text-align: center; }
  .qrwrap { position: relative; display: inline-block; }
  .qr { width: 100%; max-width: 190px; display: block; }
  .badge {
    position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
    width: 26%; height: 26%; background: #fff; border-radius: 6px;
    display: flex; align-items: center; justify-content: center; overflow: hidden;
  }
  .badge img { max-width: 88%; max-height: 88%; object-fit: contain; }
  .badge span { font-weight: 800; font-size: 11px; color: #4f46e5; letter-spacing: .5px; }
  .co { font-size: 10.5px; font-weight: 700; color: #0f1729; margin-top: 6px; }
  .nm { font-size: 10px; color: #4a5468; margin-top: 2px;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sn { font-family: ui-monospace, monospace; font-size: 11px; font-weight: 700; color: #4f46e5; margin-top: 3px; }
</style></head><body>
<div class="sheet">
  ${labels.map((l) => `
    <div class="label"><div class="inner">
      <div class="qrwrap">
        <img class="qr" src="${l.qr}"/>
        <div class="badge">${l.logo ? `<img src="${l.logo}"/>` : `<span>${l.initials}</span>`}</div>
      </div>
      ${l.company ? `<div class="co">${escapeHtml(l.company)}</div>` : ''}
      <div class="nm">${escapeHtml(l.name)}</div>
      <div class="sn">${escapeHtml(l.serial)}</div>
    </div></div>`).join('')}
</div>
<script>window.onload = function(){ setTimeout(function(){ window.print(); }, 350); };</script>
</body></html>`;

    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
    setBusy(false);
    onClose();
  };

  return (
    <Dialog open={open} onClose={() => !busy && onClose()} maxWidth="xs" fullWidth>
      <DialogTitle>Print QR labels</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Generates a printable sheet for the <b>{assets.length}</b> asset{assets.length === 1 ? '' : 's'} currently listed.
          Each label shows the QR, the owning company and the serial.
        </Typography>

        <Typography variant="caption" color="text.secondary" fontWeight={700}>Labels per row</Typography>
        <ToggleButtonGroup size="small" exclusive value={cols} onChange={(_e, v) => v && setCols(v)} sx={{ display: 'flex', mt: 0.5, mb: 2 }}>
          {Object.keys(PER_ROW).map((n) => <ToggleButton key={n} value={Number(n)} sx={{ flex: 1 }}>{n} per row</ToggleButton>)}
        </ToggleButtonGroup>

        {assets.length > 60 && (
          <Alert severity="info" sx={{ mb: 1 }}>
            That's a lot of labels — generating may take a few seconds.
          </Alert>
        )}
        {busy && (
          <Box sx={{ mt: 1 }}>
            <LinearProgress variant="determinate" value={progress} />
            <Typography variant="caption" color="text.secondary">Generating… {progress}%</Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" startIcon={<PrintIcon />} onClick={generate} disabled={busy || !assets.length}>
          {busy ? 'Generating…' : 'Generate sheet'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

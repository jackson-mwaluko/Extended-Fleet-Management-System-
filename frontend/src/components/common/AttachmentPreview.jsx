import { useEffect, useState } from 'react';
import {
  Box, IconButton, CircularProgress, Typography, Stack, Tooltip,
} from '@mui/material';
import { Dialog } from './ModernDialog.jsx';
import CloseIcon from '@mui/icons-material/Close';
import DownloadIcon from '@mui/icons-material/Download';
import ZoomInIcon from '@mui/icons-material/ZoomInOutlined';
import BrokenImageIcon from '@mui/icons-material/BrokenImageOutlined';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import { fetchBlobUrl, downloadFile } from '../../api/client.js';

export const isImage = (att) =>
  (att.mimeType && att.mimeType.startsWith('image/')) || /\.(png|jpe?g|gif|webp)$/i.test(att.fileName || '');

export const isPdf = (att) =>
  (att.mimeType === 'application/pdf') || /\.pdf$/i.test(att.fileName || '');

// True for anything we know how to preview in-app (image or PDF).
export const isPreviewable = (att) => isImage(att) || isPdf(att);

// Strip the leading /api so it matches the axios baseURL.
// Local files are served under /api; Supabase returns absolute https URLs.
// Leave absolute URLs untouched; strip the /api prefix for the axios client.
const apiPath = (fileUrl) => {
  const u = fileUrl || '';
  if (/^https?:\/\//i.test(u)) return u;
  return u.replace(/^\/api/, '');
};

// A square thumbnail that lazily loads the protected image and opens a lightbox on click.
export function ImageThumb({ attachment, size = 72, onOpen }) {
  const [url, setUrl] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    let made;
    fetchBlobUrl(apiPath(attachment.fileUrl))
      .then((u) => { if (active) { made = u; setUrl(u); } else { URL.revokeObjectURL(u); } })
      .catch(() => active && setError(true));
    return () => { active = false; if (made) URL.revokeObjectURL(made); };
  }, [attachment.fileUrl]);

  return (
    <Box
      onClick={() => url && onOpen?.(attachment)}
      sx={{
        width: size, height: size, borderRadius: 2, overflow: 'hidden', position: 'relative',
        bgcolor: 'action.hover', cursor: url ? 'pointer' : 'default', flexShrink: 0,
        border: (t) => `1px solid ${t.palette.divider}`,
        '&:hover .zoom': { opacity: 1 },
      }}
    >
      {error ? (
        <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', color: 'text.disabled' }}><BrokenImageIcon /></Box>
      ) : !url ? (
        <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><CircularProgress size={20} /></Box>
      ) : (
        <>
          <Box component="img" src={url} alt={attachment.fileName} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          <Box className="zoom" sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(0,0,0,0.35)', color: '#fff', display: 'grid', placeItems: 'center', opacity: 0, transition: 'opacity .15s' }}>
            <ZoomInIcon />
          </Box>
        </>
      )}
    </Box>
  );
}

// A static-icon tile for a PDF — no network fetch needed until it's opened.
export function PdfThumb({ attachment, size = 72, onOpen }) {
  return (
    <Box
      onClick={() => onOpen?.(attachment)}
      sx={{
        width: size, height: size, borderRadius: 2, position: 'relative', flexShrink: 0,
        bgcolor: 'error.main', color: '#fff', display: 'grid', placeItems: 'center', cursor: 'pointer',
        '&:hover .zoom': { opacity: 1 },
      }}
    >
      <PictureAsPdfIcon fontSize="large" />
      <Box className="zoom" sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(0,0,0,0.25)', display: 'grid', placeItems: 'center', opacity: 0, transition: 'opacity .15s' }}>
        <ZoomInIcon />
      </Box>
    </Box>
  );
}

// Picks the right thumbnail (image or PDF) for whatever attachment it's given.
export function AttachmentThumb({ attachment, size = 72, onOpen }) {
  if (isImage(attachment)) return <ImageThumb attachment={attachment} size={size} onOpen={onOpen} />;
  if (isPdf(attachment)) return <PdfThumb attachment={attachment} size={size} onOpen={onOpen} />;
  return null;
}

// Full-size lightbox that loads the protected image on demand.
export function ImageLightbox({ attachment, open, onClose }) {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (!open || !attachment) return undefined;
    let active = true; let made;
    setUrl(null);
    fetchBlobUrl(apiPath(attachment.fileUrl)).then((u) => { if (active) { made = u; setUrl(u); } else URL.revokeObjectURL(u); });
    return () => { active = false; if (made) URL.revokeObjectURL(made); };
  }, [open, attachment]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg"
      PaperProps={{ sx: { bgcolor: '#0b1120', position: 'relative' } }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1, color: '#fff' }}>
        <Typography variant="body2" noWrap sx={{ maxWidth: 360 }}>{attachment?.fileName}</Typography>
        <Stack direction="row">
          <Tooltip title="Download"><IconButton size="small" sx={{ color: '#fff' }} onClick={() => downloadFile(apiPath(attachment.fileUrl), attachment.fileName)}><DownloadIcon fontSize="small" /></IconButton></Tooltip>
          <IconButton size="small" sx={{ color: '#fff' }} onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
      </Stack>
      <Box sx={{ minWidth: 320, minHeight: 240, display: 'grid', placeItems: 'center', p: 2 }}>
        {url ? <Box component="img" src={url} alt={attachment?.fileName} sx={{ maxWidth: '85vw', maxHeight: '78vh', objectFit: 'contain', borderRadius: 1 }} />
          : <CircularProgress sx={{ color: '#fff' }} />}
      </Box>
    </Dialog>
  );
}

// Full-size in-app viewer for a PDF, rendered inline via the browser's PDF
// engine — no download or new tab required.
export function PdfLightbox({ attachment, open, onClose }) {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (!open || !attachment) return undefined;
    let active = true; let made;
    setUrl(null);
    fetchBlobUrl(apiPath(attachment.fileUrl)).then((u) => { if (active) { made = u; setUrl(u); } else URL.revokeObjectURL(u); });
    return () => { active = false; if (made) URL.revokeObjectURL(made); };
  }, [open, attachment]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth
      PaperProps={{ sx: { height: '88vh', bgcolor: '#1e1e1e' } }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1, color: '#fff', flexShrink: 0 }}>
        <Typography variant="body2" noWrap sx={{ maxWidth: 360 }}>{attachment?.fileName}</Typography>
        <Stack direction="row">
          <Tooltip title="Download"><IconButton size="small" sx={{ color: '#fff' }} onClick={() => downloadFile(apiPath(attachment.fileUrl), attachment.fileName)}><DownloadIcon fontSize="small" /></IconButton></Tooltip>
          <IconButton size="small" sx={{ color: '#fff' }} onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
      </Stack>
      <Box sx={{ flex: 1, minHeight: 0 }}>
        {url ? (
          <Box component="iframe" src={url} title={attachment?.fileName} sx={{ width: '100%', height: '100%', border: 0, display: 'block' }} />
        ) : (
          <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><CircularProgress sx={{ color: '#fff' }} /></Box>
        )}
      </Box>
    </Dialog>
  );
}

// One dialog that renders whichever preview fits the attachment's type —
// drop it once per page and pass whatever attachment the user clicked.
export function AttachmentLightbox({ attachment, open, onClose }) {
  if (attachment && isPdf(attachment)) return <PdfLightbox attachment={attachment} open={open} onClose={onClose} />;
  return <ImageLightbox attachment={attachment} open={open} onClose={onClose} />;
}

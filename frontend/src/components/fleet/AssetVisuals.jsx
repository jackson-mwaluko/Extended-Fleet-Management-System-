/*
 * Pictures for fleet dashboards: a truck or trailer image (its own photo, or
 * the standard picture), and a driver avatar (their photo, or the standard one).
 */
import { Box } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../dashboard/TruckPicture.jsx';
import { DRIVER_AVATAR } from '../compliance/TruckComplianceBoard.jsx';

/** A truck / trailer picture in a soft tile. `kind`: 'TRUCK' | 'TRAILER'. */
export function AssetPicture({ kind = 'TRUCK', photoUrl, height = 96, sx }) {
  const fallback = kind === 'TRAILER' ? TRAILER_PICTURE : TRACTOR_PICTURE;
  return (
    <Box sx={{ height, borderRadius: '14px', overflow: 'hidden', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: (t) => alpha(t.palette.primary.main, 0.05), ...sx }}>
      <Box component="img" src={photoUrl || fallback} alt="" loading="lazy"
        onError={(e) => { if (e.currentTarget.src.indexOf(fallback) === -1) e.currentTarget.src = fallback; }}
        sx={photoUrl ? { width: '100%', height: '100%', objectFit: 'cover' } : { width: '88%', maxHeight: '86%', objectFit: 'contain', filter: 'drop-shadow(0 8px 8px rgba(15,23,42,.16))' }} />
    </Box>
  );
}

/** A round driver photo with a status ring. */
export function DriverAvatar({ photoUrl, size = 44, ring = null, sx }) {
  return (
    <Box component="img" src={photoUrl || DRIVER_AVATAR} alt="" loading="lazy"
      onError={(e) => { if (e.currentTarget.src.indexOf(DRIVER_AVATAR) === -1) e.currentTarget.src = DRIVER_AVATAR; }}
      sx={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flexShrink: 0, bgcolor: 'background.paper',
        boxShadow: (t) => `0 0 0 2px ${t.palette.background.paper}, 0 0 0 4px ${ring || alpha(t.palette.primary.main, 0.35)}`, ...sx }} />
  );
}

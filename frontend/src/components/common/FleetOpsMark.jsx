/*
 * The FleetOps icon — the same image as the browser-tab icon (public/favicon.svg):
 * an indigo tile with a hub of linked nodes. Use it wherever FleetOps signs
 * something (QR codes, the app download, printed labels).
 */
import { Box } from '@mui/material';

export const FLEETOPS_ICON = '/favicon.svg';

export default function FleetOpsMark({ size = 36, sx }) {
  return <Box component="img" src={FLEETOPS_ICON} alt="FleetOps" sx={{ width: size, height: size, display: 'block', flexShrink: 0, ...sx }} />;
}

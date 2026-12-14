import {
  Box, Button, DialogContent, Stack, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';

export default function BulkImportChangeConfirmDialog({ open, rows = [], busy = false, onCancel, onConfirm }) {
  return (
    <Dialog open={open} onClose={() => !busy && onCancel()} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>Confirm import changes</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          These selected rows change existing details or assignments. Review the current and uploaded values before continuing.
        </Typography>
        <Stack spacing={1}>
          {rows.map((row) => (
            <Box key={row.row} sx={{ p: 1.25, borderRadius: 1.5, bgcolor: 'action.hover' }}>
              <Typography variant="subtitle2" fontWeight={800}>
                Row {row.row}{(row.truck || row.registrationNumber || row.truckRegistration) ? ` · ${row.truck || row.registrationNumber || row.truckRegistration}` : ''}
              </Typography>
              {(row.changeConfirmations || []).map((change, index) => (
                <Typography key={`${change.type}-${index}`} variant="body2">
                  {change.type}: <strong>{change.from}</strong> → <strong>{change.to}</strong>
                </Typography>
              ))}
            </Box>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={onConfirm} disabled={busy}>Confirm & import</Button>
      </DialogActions>
    </Dialog>
  );
}

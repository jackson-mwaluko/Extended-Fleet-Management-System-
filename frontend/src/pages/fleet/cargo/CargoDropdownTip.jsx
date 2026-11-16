import { Alert, Box } from '@mui/material';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';

export default function CargoDropdownTip({ compact = false }) {
  return (
    <Alert
      severity="info"
      icon={<SearchOutlinedIcon fontSize="small" />}
      sx={{ borderRadius: '14px', '& .MuiAlert-message': { width: '100%' } }}
    >
      <Box component="span" sx={{ typography: compact ? 'caption' : 'body2' }}>
        Allocate dropdowns are searchable — type a few letters to filter, e.g.{' '}
        <Box component="span" sx={{ fontFamily: 'monospace', fontWeight: 700, bgcolor: 'action.hover', px: 0.75, py: 0.25, borderRadius: '8px' }}>
          ins
        </Box>
        {' → '}
        pick <Box component="span" sx={{ fontWeight: 700 }}>INSIGHT FREIGHT</Box>.
        You can also create new entries inline with <Box component="span" sx={{ fontWeight: 700 }}>+ Create</Box> on Allocate.
      </Box>
    </Alert>
  );
}

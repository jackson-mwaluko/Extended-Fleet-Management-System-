import { Chip } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { cargoStatusColor, cargoStatusLabel } from './_shared.js';

export default function CargoStatusChip({ status, size = 'small' }) {
  const color = cargoStatusColor(status);
  return (
    <Chip
      size={size}
      label={cargoStatusLabel(status)}
      sx={{
        borderRadius: '8px',
        fontWeight: 700,
        bgcolor: (t) => (color !== 'default' ? alpha(t.palette[color].main, 0.15) : alpha(t.palette.text.primary, 0.08)),
        color: (t) => (color !== 'default' ? `${color}.main` : 'text.secondary'),
      }}
    />
  );
}

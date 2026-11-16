/*
 * New trip: the one way to start any trip. Pick what it is, then fill it in.
 *
 *   Cargo shipment: a client's cargo, loaded and offloaded with tonnage and a rate.
 *                   The form is right here (the allocation form).
 *   Dispatch trip:  a journey offered to a driver, with border dates, fuel and the
 *                   readiness check. Its form is the dispatch dialog (onDispatch).
 *
 * When the person may only start one kind, the choice is skipped.
 */
import { useEffect } from 'react';
import { Box, ButtonBase, Drawer, IconButton, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import CargoAllocate from '../../pages/fleet/cargo/CargoAllocate.jsx';

const KINDS = [
  { key: 'cargo', label: 'Cargo shipment', hint: 'A client\'s cargo, loaded and offloaded: tonnage, rate and revenue, step by step on the board.', icon: InventoryIcon, color: '#2563eb' },
  { key: 'dispatch', label: 'Dispatch trip', hint: 'A journey offered to a driver: loading, border and arrival dates, fuel and the readiness check.', icon: RouteIcon, color: '#7c3aed' },
];

/**
 * @param kind        null (closed) | 'choose' | 'cargo'
 * @param canCargo    may allocate cargo shipments
 * @param canDispatch may create dispatch trips
 * @param onDispatch  () → open the dispatch trip form
 * @param onCreated   (shipment) → after a cargo shipment is saved
 */
export default function NewTripDrawer({ kind, onKind, onClose, canCargo, canDispatch, onDispatch, onCreated }) {
  // Only one kind allowed: no choice to make.
  const dispatchOnly = !!kind && canDispatch && !canCargo;
  useEffect(() => { if (dispatchOnly) onDispatch?.(); }, [dispatchOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = !!kind && canCargo;
  const shown = kind === 'choose' && !canDispatch ? 'cargo' : kind;

  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 640, lg: 760 }, borderTopLeftRadius: { sm: '16px' }, borderBottomLeftRadius: { sm: '16px' } } }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 2.5, py: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><AddIcon /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" sx={{ fontSize: 18, fontWeight: 900 }}>New trip</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
            {shown === 'cargo' ? 'Cargo shipment: client, route, cargo, truck and driver, entered once. Loading and offloading are recorded on the board.' : 'What kind of trip is it?'}
          </Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>

      {canCargo && canDispatch && (
        <Box role="radiogroup" aria-label="Kind of trip" sx={{ display: 'grid', gap: 1.1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, px: 2.5, pt: 2 }}>
          {KINDS.map((k) => {
            const on = shown === k.key;
            const Icon = k.icon;
            return (
              <ButtonBase
                key={k.key} role="radio" aria-checked={on}
                onClick={() => (k.key === 'dispatch' ? onDispatch?.() : onKind?.('cargo'))}
                sx={{
                  display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-start', gap: 1.25, textAlign: 'left', p: 1.4,
                  borderRadius: '14px', border: '1.5px solid', bgcolor: alpha(k.color, on ? 0.09 : 0.03),
                  borderColor: on ? alpha(k.color, 0.6) : 'divider', '&:hover': { borderColor: alpha(k.color, 0.45) },
                }}
              >
                <Box sx={{ width: 38, height: 38, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: k.color, bgcolor: alpha(k.color, 0.14) }}><Icon sx={{ fontSize: 20 }} /></Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 14.5, fontWeight: 850 }}>{k.label}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{k.hint}</Typography>
                </Box>
              </ButtonBase>
            );
          })}
        </Box>
      )}

      <Box sx={{ p: 2.5, overflowY: 'auto' }}>
        {shown === 'cargo' && <CargoAllocate embedded onCreated={onCreated} onCancel={onClose} />}
        {shown === 'choose' && (
          <Typography sx={{ fontSize: 13, color: 'text.secondary', textAlign: 'center', py: 3 }}>Pick one above to fill in its details.</Typography>
        )}
      </Box>
    </Drawer>
  );
}

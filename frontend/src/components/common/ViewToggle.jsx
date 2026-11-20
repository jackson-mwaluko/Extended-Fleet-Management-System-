/*
 * Tiles or list: one small switch, remembered per page in this browser.
 *
 *   const [view, setView] = useViewMode('fleetRegister');
 *   <ViewToggle value={view} onChange={setView} />
 */
import { useState } from 'react';
import { ToggleButton, ToggleButtonGroup, Tooltip } from '@mui/material';
import ViewModuleIcon from '@mui/icons-material/ViewModuleOutlined';
import ViewListIcon from '@mui/icons-material/ViewListOutlined';

export function useViewMode(key, initial = 'tiles') {
  const storageKey = `fleetops.view.${key}`;
  const [view, setViewState] = useState(() => {
    try { return localStorage.getItem(storageKey) || initial; } catch { return initial; }
  });
  const setView = (v) => {
    if (!v) return;
    setViewState(v);
    try { localStorage.setItem(storageKey, v); } catch { /* private window: just not remembered */ }
  };
  return [view, setView];
}

export default function ViewToggle({ value, onChange, sx }) {
  return (
    <ToggleButtonGroup size="small" exclusive value={value} onChange={(_e, v) => v && onChange(v)} aria-label="Show as"
      sx={{ bgcolor: 'background.paper', '& .MuiToggleButton-root': { px: 1.2, borderRadius: '10px', borderColor: 'divider' }, ...sx }}>
      <ToggleButton value="tiles" aria-label="Tiles"><Tooltip title="Tiles"><ViewModuleIcon fontSize="small" /></Tooltip></ToggleButton>
      <ToggleButton value="list" aria-label="List"><Tooltip title="List"><ViewListIcon fontSize="small" /></Tooltip></ToggleButton>
    </ToggleButtonGroup>
  );
}

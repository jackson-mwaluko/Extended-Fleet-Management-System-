import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, InputBase, Paper, List, ListItemButton, ListItemIcon, ListItemText,
  Typography, Chip, CircularProgress, ClickAwayListener, Divider,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import AccountTreeIcon from '@mui/icons-material/AccountTreeOutlined';
import FolderSharedIcon from '@mui/icons-material/FolderSharedOutlined';
import GroupIcon from '@mui/icons-material/GroupOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/AltRouteOutlined';
import EngineeringIcon from '@mui/icons-material/EngineeringOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import { api } from '../../api/client.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { StatusChip } from '../common/ui.jsx';

const SECTIONS = {
  tickets: { label: 'ICT Issues', icon: ConfirmationNumberIcon, primary: (t) => t.subject, secondary: (t) => t.ticketNo, to: (t) => `/issues/legacy-ict/${t.id}` },
  assets: { label: 'ICT Assets', icon: DevicesIcon, primary: (a) => a.name, secondary: (a) => [a.assetCode, a.serialNumber, a.fleetTechnologyRole].filter(Boolean).join(' · '), to: (a) => `/assets?q=${encodeURIComponent(a.assetCode || a.serialNumber || a.name)}` },
  vehicles: { label: 'Fleet Trucks', icon: LocalShippingIcon, primary: (v) => v.registrationNumber, secondary: (v) => [v.make, v.model].filter(Boolean).join(' '), to: (v) => `/fleet/vehicles/${v.id}/360` },
  trailers: { label: 'Fleet Trailers', icon: LocalShippingIcon, primary: (t) => t.registrationNumber, secondary: (t) => [t.make, t.model].filter(Boolean).join(' '), to: () => '/fleet/trailers' },
  drivers: { label: 'Fleet Drivers', icon: PersonIcon, primary: (d) => d.operationalName || d.externalName || d.licenceNumber || 'Driver', secondary: (d) => [d.operationalPhone || d.externalPhone, d.licenceNumber].filter(Boolean).join(' · '), to: (d) => `/fleet/drivers/${d.id}/360` },
  trips: { label: 'Fleet Trips', icon: RouteIcon, primary: (t) => t.number, secondary: (t) => [t.origin, t.destination].filter(Boolean).join(' → '), to: (t) => `/fleet/trips/${t.id}` },
  workshopJobs: { label: 'Workshop Jobs', icon: EngineeringIcon, primary: (j) => j.jobNumber, secondary: (j) => j.description || j.diagnosis || 'Workshop job', to: () => '/workshop/issues' },
  sheqCases: { label: 'SHEQ Cases', icon: HealthAndSafetyIcon, primary: (r) => r.reportNumber, secondary: (r) => r.categoryLabel || r.severity, to: (r) => `/sheq/cases/${r.id}` },
  knowledge: { label: 'Knowledge Base', icon: MenuBookIcon, primary: (k) => k.title, secondary: (k) => k.category, to: (k) => `/knowledge?q=${encodeURIComponent(k.title)}` },
  projects: { label: 'Projects', icon: AccountTreeIcon, primary: (p) => p.name, secondary: (p) => p.code, to: (p) => `/projects/${p.id}` },
  documents: { label: 'ICT Documents', icon: FolderSharedIcon, primary: (d) => d.title, secondary: (d) => d.category, to: (d) => `/portal?q=${encodeURIComponent(d.title)}` },
  users: { label: 'People', icon: GroupIcon, primary: (u) => `${u.firstName} ${u.lastName}`, secondary: (u) => u.email, to: (u) => `/users?q=${encodeURIComponent(u.email)}` },
};

export default function GlobalSearch() {
  const navigate = useNavigate();
  const { lang } = useI18n();
  const inputRef = useRef(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  // Read-only until someone focuses it: browsers do not autofill a read-only
  // field, so a saved login email never lands in the search box.
  const [armed, setArmed] = useState(false);
  const debounceRef = useRef(null);

  // Ctrl/Cmd+K focuses the box from anywhere in the app.
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const runSearch = useCallback((q) => {
    clearTimeout(debounceRef.current);
    if (q.trim().length < 2) { setResults(null); setLoading(false); return; }
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const { data } = await api.get('/search', { params: { q }, _silent: true });
        setResults(data.data);
      } catch {
        setResults(null);
      } finally {
        setLoading(false);
      }
    }, 300);
  }, []);

  const onChange = (e) => {
    // Text that arrives while the box is not focused is the browser's autofill, not typing: drop it.
    if (typeof document !== 'undefined' && document.activeElement !== e.target) {
      e.target.value = query;
      return;
    }
    const v = e.target.value;
    setQuery(v);
    setOpen(true);
    setActiveIndex(-1);
    runSearch(v);
  };

  // Flatten grouped results into a single ordered list for keyboard navigation.
  const flat = useMemo(() => {
    if (!results) return [];
    const list = [];
    for (const key of Object.keys(SECTIONS)) {
      for (const item of results[key] || []) list.push({ key, item });
    }
    return list;
  }, [results]);

  const goTo = (key, item) => {
    navigate(SECTIONS[key].to(item));
    setOpen(false);
    setQuery('');
    setResults(null);
    inputRef.current?.blur();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { setOpen(false); inputRef.current?.blur(); return; }
    if (!flat.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex((i) => (i + 1) % flat.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex((i) => (i <= 0 ? flat.length - 1 : i - 1)); }
    else if (e.key === 'Enter' && activeIndex >= 0) { e.preventDefault(); const { key, item } = flat[activeIndex]; goTo(key, item); }
  };

  const hasResults = results && Object.keys(results).length > 0;
  const showDropdown = open && query.trim().length >= 2;
  let runningIndex = -1;

  return (
    <ClickAwayListener onClickAway={() => setOpen(false)}>
      <Box sx={{ position: 'relative', width: 340, maxWidth: '40vw', display: { xs: 'none', sm: 'block' } }}>
        <Box sx={{
          display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.5,
          borderRadius: 2, bgcolor: 'action.hover', border: (t) => `1px solid ${showDropdown ? t.palette.primary.main : 'transparent'}`,
        }}>
          <SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} />
          <InputBase
            inputRef={inputRef}
            placeholder={fleetDriverText(lang, 'Search trucks, drivers, trips, issues, assets and people…')}
            fullWidth
            type="search"
            name="fleet-global-search"
            // Not a login field: keep the browser from pasting a saved username in here.
            inputProps={{
              autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off', spellCheck: false, readOnly: !armed,
              'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other', 'aria-label': 'Search',
            }}
            sx={{ fontSize: 14, '& input::-webkit-search-cancel-button': { display: 'none' } }}
            value={query}
            onChange={onChange}
            onFocus={() => { setArmed(true); setOpen(true); }}
            onBlur={() => { if (!query) setArmed(false); }}
            onKeyDown={onKeyDown}
          />
          {loading ? <CircularProgress size={16} /> : (
            <Chip size="small" label="Ctrl+K" variant="outlined" sx={{ height: 20, fontSize: 10, color: 'text.disabled', display: { xs: 'none', md: 'flex' } }} />
          )}
        </Box>

        {showDropdown && (
          <Paper elevation={8} sx={{ position: 'absolute', top: '110%', left: 0, right: 0, maxHeight: 420, overflowY: 'auto', zIndex: (t) => t.zIndex.appBar + 10, borderRadius: 2 }}>
            {!loading && !hasResults && (
              <Box sx={{ p: 3, textAlign: 'center' }}>
                <Typography variant="body2" color="text.secondary">No results for "{query}"</Typography>
              </Box>
            )}
            {hasResults && Object.keys(SECTIONS).map((key) => {
              const rows = results[key];
              if (!rows?.length) return null;
              const section = SECTIONS[key];
              const Icon = section.icon;
              return (
                <Box key={key}>
                  <Typography variant="caption" sx={{ px: 2, pt: 1.5, pb: 0.5, display: 'block', color: 'text.secondary', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    {section.label}
                  </Typography>
                  <List dense disablePadding>
                    {rows.map((item) => {
                      runningIndex += 1;
                      const isActive = runningIndex === activeIndex;
                      return (
                        <ListItemButton
                          key={item.id} selected={isActive}
                          onClick={() => goTo(key, item)}
                          onMouseEnter={() => setActiveIndex(runningIndex)}
                        >
                          <ListItemIcon sx={{ minWidth: 36 }}><Icon fontSize="small" /></ListItemIcon>
                          <ListItemText
                            primary={section.primary(item)}
                            secondary={section.secondary(item)}
                            primaryTypographyProps={{ fontSize: 14, fontWeight: 600, noWrap: true }}
                            secondaryTypographyProps={{ fontSize: 12, noWrap: true }}
                          />
                          {item.status && <StatusChip value={item.status} />}
                        </ListItemButton>
                      );
                    })}
                  </List>
                  <Divider />
                </Box>
              );
            })}
          </Paper>
        )}
      </Box>
    </ClickAwayListener>
  );
}

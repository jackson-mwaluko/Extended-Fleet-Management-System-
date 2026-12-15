import { useEffect, useState } from 'react';
import { Box, Button, Menu, MenuItem, ListItemText, Avatar, Typography, Divider } from '@mui/material';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import CheckIcon from '@mui/icons-material/Check';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { api, ACTING_COMPANY_KEY } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useColorMode } from '../../context/ColorModeContext.jsx';

/*
 * "Acting company" switcher. Focuses the app on one company or all accessible
 * companies. When only one active company exists (SSN for now), it is pinned
 * automatically — no "All companies" aggregate. New companies appear here as
 * soon as they are added under Administration → Companies.
 */
export default function CompanySwitcher() {
  const { user } = useAuth();
  const { setCompanyBrand } = useColorMode();
  const [companies, setCompanies] = useState([]);
  const [ready, setReady] = useState(false);
  const [anchor, setAnchor] = useState(null);
  const [acting, setActing] = useState(() => localStorage.getItem(ACTING_COMPANY_KEY) || 'ALL');

  const canSwitch = user?.allCompanies || user?.role === 'SUPER_ADMIN' || (user?.companies?.length || 0) > 1;

  useEffect(() => {
    if (!canSwitch) return;
    api.get('/companies', { params: { view: 'switcher' }, _silent: true })
      .then(({ data }) => {
        const all = data.data || [];
        const allowedIds = user?.allCompanies || user?.role === 'SUPER_ADMIN'
          ? null
          : new Set([...(user?.companies || []).map((c) => c.id), user?.companyId].filter(Boolean));
        const list = allowedIds ? all.filter((c) => allowedIds.has(c.id)) : all;
        setCompanies(list);

        // Single company (SSN only for now): always focus it — never "All companies".
        if (list.length === 1) {
          const only = list[0].id;
          const current = localStorage.getItem(ACTING_COMPANY_KEY) || 'ALL';
          localStorage.setItem(ACTING_COMPANY_KEY, only);
          setActing(only);
          if (list[0].brandPrimary || list[0].brandSecondary) {
            setCompanyBrand({ primary: list[0].brandPrimary || undefined, secondary: list[0].brandSecondary || undefined });
          }
          if (current === 'ALL' || current !== only) {
            window.location.reload();
            return;
          }
        } else {
          const current = localStorage.getItem(ACTING_COMPANY_KEY) || 'ALL';
          if (current !== 'ALL' && !list.some((c) => c.id === current)) {
            localStorage.removeItem(ACTING_COMPANY_KEY);
            setActing('ALL');
            setCompanyBrand(null);
            window.dispatchEvent(new Event('fleetops:acting-company-changed'));
          } else {
            setActing(current);
          }
        }
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, [canSwitch, user, setCompanyBrand]);

  if (!canSwitch || !ready) return null;

  const current = acting === 'ALL' ? null : companies.find((c) => c.id === acting);
  const soleCompany = companies.length === 1 ? companies[0] : null;

  // Only SSN (or one company): show label, no switcher menu.
  if (soleCompany) {
    return (
      <Button
        size="small"
        disabled
        startIcon={
          soleCompany.logoUrl
            ? <Avatar src={soleCompany.logoUrl} variant="rounded" sx={{ width: 20, height: 20, '& img': { objectFit: 'contain' } }} />
            : <BusinessIcon fontSize="small" />
        }
        sx={{
          textTransform: 'none', maxWidth: 240, fontWeight: 700,
          color: 'primary.contrastText', bgcolor: 'primary.main', border: '1px solid', borderColor: 'primary.main',
          '&.Mui-disabled': { color: 'primary.contrastText', bgcolor: 'primary.main', opacity: 1 },
        }}
      >
        <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {soleCompany.shortName || soleCompany.name}
        </Box>
      </Button>
    );
  }

  if (!companies.length) return null;

  const choose = (id) => {
    setActing(id);
    try { localStorage.setItem(ACTING_COMPANY_KEY, id); } catch { /* ignore */ }
    const co = id === 'ALL' ? null : companies.find((c) => c.id === id);
    const hasBrand = co && (co.brandPrimary || co.brandSecondary);
    setCompanyBrand(hasBrand
      ? { primary: co.brandPrimary || undefined, secondary: co.brandSecondary || undefined }
      : null);
    try { window.dispatchEvent(new Event('fleetops:acting-company-changed')); } catch { /* ignore */ }
    setAnchor(null);
    window.location.reload();
  };

  return (
    <>
      <Button
        onClick={(e) => setAnchor(e.currentTarget)}
        size="small"
        startIcon={
          current?.logoUrl
            ? <Avatar src={current.logoUrl} variant="rounded" sx={{ width: 20, height: 20, '& img': { objectFit: 'contain' } }} />
            : <BusinessIcon fontSize="small" />
        }
        endIcon={<ExpandMoreIcon fontSize="small" />}
        sx={{
          textTransform: 'none', maxWidth: 240, fontWeight: 700,
          color: current ? 'primary.contrastText' : 'text.primary',
          bgcolor: current ? 'primary.main' : 'action.hover',
          border: '1px solid',
          borderColor: current ? 'primary.main' : 'divider',
          '&:hover': { bgcolor: current ? 'primary.dark' : 'action.selected' },
        }}
      >
        <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {current ? (current.shortName || current.name) : 'All companies'}
        </Box>
      </Button>

      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{ paper: { sx: { minWidth: 260 } } }}>
        <Typography variant="caption" color="text.secondary" sx={{ px: 2, py: 1, display: 'block', fontWeight: 700 }}>
          FOCUS ON
        </Typography>
        <MenuItem onClick={() => choose('ALL')} selected={acting === 'ALL'}>
          <BusinessIcon fontSize="small" sx={{ mr: 1.5, color: 'text.secondary' }} />
          <ListItemText primary="All companies" secondary="Everything you can access" />
          {acting === 'ALL' && <CheckIcon fontSize="small" color="primary" />}
        </MenuItem>
        <Divider />
        {companies.map((c) => (
          <MenuItem key={c.id} onClick={() => choose(c.id)} selected={acting === c.id}>
            {c.logoUrl
              ? <Avatar src={c.logoUrl} variant="rounded" sx={{ width: 22, height: 22, mr: 1.5, '& img': { objectFit: 'contain' } }} />
              : <Avatar variant="rounded" sx={{ width: 22, height: 22, mr: 1.5, fontSize: 10, bgcolor: 'primary.main' }}>{(c.shortName || c.name).slice(0, 2).toUpperCase()}</Avatar>}
            <ListItemText primary={c.name} secondary={c.shortName || undefined} />
            {acting === c.id && <CheckIcon fontSize="small" color="primary" />}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
